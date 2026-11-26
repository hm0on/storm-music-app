//! An MCP server (Model Context Protocol, "Streamable HTTP" transport) so AI agents can search
//! and control the player: `POST http://127.0.0.1:{port}/mcp/{token}` with JSON-RPC.
//!
//! The tools are defined and run by the UI (which owns the player); this server only speaks the
//! protocol and passes each call to the UI, waiting for its answer. Safety: it listens on the
//! loopback only, the path carries a secret token, the Host must be this loopback port, and
//! requests from web pages (any Origin header) are refused. It is off until enabled in Settings.
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use serde_json::{json, Value};
use tokio::sync::{oneshot, Mutex};

pub const PORTS: std::ops::RangeInclusive<u16> = 9180..=9189;
const PROTOCOL: &str = "2025-06-18";
const CALL_TIMEOUT: Duration = Duration::from_secs(30);
const KEYRING_SERVICE: &str = "storm-player";
const KEYRING_USER: &str = "mcp";

/// Runs a tool call somewhere (the UI in the app; a stand-in in tests).
#[async_trait::async_trait]
pub trait ToolRunner: Send + Sync {
    async fn call(&self, name: String, args: Value) -> Result<Value, String>;
}

#[derive(Clone)]
pub struct McpServer {
    inner: Arc<Inner>,
}

struct Inner {
    token: String,
    port: AtomicU64,
    enabled: AtomicBool,
    tools: RwLock<Value>,
    runner: Arc<dyn ToolRunner>,
}

impl McpServer {
    pub fn new(token: String, runner: Arc<dyn ToolRunner>) -> Self {
        Self {
            inner: Arc::new(Inner { token, port: AtomicU64::new(0), enabled: AtomicBool::new(false), tools: RwLock::new(json!([])), runner }),
        }
    }

    pub fn set(&self, enabled: bool, tools: Value) {
        *self.inner.tools.write().unwrap() = tools;
        self.inner.enabled.store(enabled, Ordering::SeqCst);
    }

    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}/mcp/{}", self.inner.port.load(Ordering::SeqCst), self.inner.token)
    }

    pub fn router(&self, port: u16) -> Router {
        self.inner.port.store(port as u64, Ordering::SeqCst);
        Router::new().route("/mcp/{token}", post(rpc).get(no_stream).delete(end_session)).with_state(self.clone())
    }

    /// Binds the first free port of PORTS and serves in the background.
    pub async fn start(&self) -> Result<(), String> {
        for port in PORTS {
            if let Ok(listener) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
                let app = self.router(port);
                tokio::spawn(async move {
                    let _ = axum::serve(listener, app).await;
                });
                return Ok(());
            }
        }
        Err("no free port for the MCP server".into())
    }
}

/// The secret part of the URL, kept in the keychain so the agent's config keeps working.
pub fn token() -> String {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok();
    if let Some(t) = entry.as_ref().and_then(|e| e.get_password().ok()).filter(|t| t.len() >= 16) {
        return t;
    }
    use rand::RngExt;
    let t: String = (0..24).map(|_| rand::rng().sample(rand::distr::Alphanumeric) as char).collect();
    if let Some(e) = entry {
        let _ = e.set_password(&t);
    }
    t
}

fn refuse(code: StatusCode) -> Response {
    code.into_response()
}

/// Loopback Host only (no DNS rebinding), no web page (Origin), the right token, and switched on.
fn check(st: &McpServer, token: &str, headers: &HeaderMap) -> Option<Response> {
    let port = st.inner.port.load(Ordering::SeqCst);
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    if host != format!("127.0.0.1:{port}") && host != format!("localhost:{port}") {
        return Some(refuse(StatusCode::FORBIDDEN));
    }
    if headers.contains_key(header::ORIGIN) {
        return Some(refuse(StatusCode::FORBIDDEN));
    }
    if token != st.inner.token {
        return Some(refuse(StatusCode::NOT_FOUND));
    }
    if !st.inner.enabled.load(Ordering::SeqCst) {
        return Some(refuse(StatusCode::SERVICE_UNAVAILABLE));
    }
    None
}

async fn no_stream() -> Response {
    refuse(StatusCode::METHOD_NOT_ALLOWED) // no server-initiated stream: every answer comes with its request
}

async fn end_session() -> Response {
    refuse(StatusCode::OK)
}

fn reply(id: Value, result: Value) -> Response {
    Json(json!({ "jsonrpc": "2.0", "id": id, "result": result })).into_response()
}

fn error(id: Value, code: i64, message: &str) -> Response {
    Json(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })).into_response()
}

async fn rpc(State(st): State<McpServer>, Path(token): Path<String>, headers: HeaderMap, body: Json<Value>) -> Response {
    if let Some(r) = check(&st, &token, &headers) {
        return r;
    }
    let msg = body.0;
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let Some(id) = msg.get("id").cloned() else {
        return refuse(StatusCode::ACCEPTED); // a notification (e.g. notifications/initialized)
    };
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    match method {
        "initialize" => reply(id, json!({
            "protocolVersion": params.get("protocolVersion").and_then(Value::as_str).unwrap_or(PROTOCOL),
            "capabilities": { "tools": { "listChanged": false } },
            "serverInfo": { "name": "storm", "version": env!("CARGO_PKG_VERSION") },
            "instructions": "Storm is the user's music player (Yandex Music and SoundCloud). Search first to get track ids, then play or queue them; build_queue makes a whole queue from \"Artist - Title\" requests.",
        })),
        "ping" => reply(id, json!({})),
        "tools/list" => reply(id, json!({ "tools": st.inner.tools.read().unwrap().clone() })),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("").to_string();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            match st.inner.runner.call(name, args).await {
                Ok(v) => reply(id, json!({
                    "content": [{ "type": "text", "text": serde_json::to_string_pretty(&v).unwrap_or_default() }],
                    "isError": false,
                })),
                Err(e) => reply(id, json!({ "content": [{ "type": "text", "text": e }], "isError": true })),
            }
        }
        _ => error(id, -32601, "method not found"),
    }
}

/// Runs tools in the UI: emits `mcp-call` { id, name, args } and waits for `mcp_reply`.
pub struct UiRunner {
    app: tauri::AppHandle,
    seq: AtomicU64,
    pending: Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>,
}

impl UiRunner {
    pub fn new(app: tauri::AppHandle) -> Self {
        Self { app, seq: AtomicU64::new(1), pending: Default::default() }
    }

    pub async fn answer(&self, id: u64, result: Result<Value, String>) {
        if let Some(tx) = self.pending.lock().await.remove(&id) {
            let _ = tx.send(result);
        }
    }
}

#[async_trait::async_trait]
impl ToolRunner for UiRunner {
    async fn call(&self, name: String, args: Value) -> Result<Value, String> {
        use tauri::Emitter;
        let id = self.seq.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);
        if self.app.emit("mcp-call", json!({ "id": id, "name": name, "args": args })).is_err() {
            self.pending.lock().await.remove(&id);
            return Err("the player window is not there".into());
        }
        match tokio::time::timeout(CALL_TIMEOUT, rx).await {
            Ok(Ok(r)) => r,
            _ => {
                self.pending.lock().await.remove(&id);
                Err("the player did not answer in time".into())
            }
        }
    }
}

/// The app's MCP server and the runner it talks to (kept in Tauri state).
pub struct McpState {
    pub server: McpServer,
    pub runner: Arc<UiRunner>,
    pub started: Mutex<bool>,
}

/// Switch the server on or off with the UI's tool list; returns the URL to give an agent.
#[tauri::command]
pub async fn mcp_set(state: tauri::State<'_, McpState>, enabled: bool, tools: Value) -> Result<String, String> {
    if enabled {
        let mut started = state.started.lock().await;
        if !*started {
            state.server.start().await?;
            *started = true;
        }
    }
    state.server.set(enabled, tools);
    Ok(state.server.url())
}

#[tauri::command]
pub async fn mcp_reply(state: tauri::State<'_, McpState>, id: u64, ok: bool, value: Value) -> Result<(), String> {
    let result = if ok { Ok(value) } else { Err(value.as_str().unwrap_or("tool failed").to_string()) };
    state.runner.answer(id, result).await;
    Ok(())
}
