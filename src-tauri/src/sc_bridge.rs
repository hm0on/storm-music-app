//! SoundCloud's writes (a like, a new playlist, adding to one) sent from a real browser.
//!
//! SoundCloud's bot guard (DataDome) checks more than cookies: how the connection itself looks.
//! Requests from Rust never look like a browser, so it stops them; reads it lets through. This
//! keeps a hidden window open on soundcloud.com (the app's own web view, with the login window's
//! face) and has the page itself make each write with `fetch`, exactly as the website does. The
//! answer comes back through the page's address (`#storm-<id>=<json>`), which the app can read.
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::soundcloud::client::WebSender;

const LABEL: &str = "sc-bridge";
const HOME: &str = "https://soundcloud.com/";
const READY_WAIT: Duration = Duration::from_secs(25);
const ANSWER_WAIT: Duration = Duration::from_secs(20);
const POLL: Duration = Duration::from_millis(80);

pub struct ScBridge {
    app: AppHandle,
    seq: AtomicU64,
    /// One request at a time: the answer travels in the one address the page has.
    busy: tokio::sync::Mutex<()>,
}

impl ScBridge {
    pub fn new(app: AppHandle) -> Self {
        Self { app, seq: AtomicU64::new(1), busy: Default::default() }
    }

    fn window(&self) -> Result<WebviewWindow, String> {
        if let Some(w) = self.app.get_webview_window(LABEL) {
            return Ok(w);
        }
        let builder = WebviewWindowBuilder::new(&self.app, LABEL, WebviewUrl::External(HOME.parse().expect("url")))
            .title("SoundCloud")
            .visible(false)
            .focused(false)
            .skip_taskbar(true)
            .inner_size(420.0, 320.0);
        // the same face as the login window: the guard knows this browser
        #[cfg(target_os = "macos")]
        let builder = builder.user_agent(crate::soundcloud::client::SAFARI_UA);
        builder.build().map_err(|e| format!("bridge window: {e}"))
    }

    fn fragment(w: &WebviewWindow) -> Option<String> {
        w.url().ok().and_then(|u| u.fragment().map(str::to_string))
    }

    /// The page is up on soundcloud.com and runs our scripts.
    async fn ready(&self, w: &WebviewWindow) -> Result<(), String> {
        let start = Instant::now();
        while start.elapsed() < READY_WAIT {
            let on_site = w.url().ok().is_some_and(|u| u.host_str().is_some_and(|h| h.ends_with("soundcloud.com")));
            if on_site {
                if Self::fragment(w).is_some_and(|f| f.starts_with("storm-")) {
                    return Ok(());
                }
                let _ = w.eval("if (document.readyState !== 'loading') location.hash = 'storm-ready';");
            }
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
        Err("soundcloud.com did not open".into())
    }
}

/// A JavaScript string literal.
fn js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into())
}

#[async_trait::async_trait]
impl WebSender for ScBridge {
    async fn send(&self, method: &str, url: &str, auth: Option<String>, body: Option<String>) -> Result<(u16, String), String> {
        let _turn = self.busy.lock().await;
        let w = self.window()?;
        self.ready(&w).await?;
        let id = self.seq.fetch_add(1, Ordering::SeqCst);
        let script = format!(
            r#"(async () => {{
  const put = (o) => {{ location.hash = 'storm-{id}=' + encodeURIComponent(JSON.stringify(o)); }};
  try {{
    const headers = {{ 'Accept': 'application/json, text/javascript, */*; q=0.01' }};
    const auth = {auth};
    const body = {body};
    if (auth) headers['Authorization'] = 'OAuth ' + auth;
    if (body !== null) headers['Content-Type'] = 'application/json';
    const r = await fetch({url}, {{ method: {method}, headers, body, credentials: 'include', mode: 'cors' }});
    const t = await r.text();
    put({{ s: r.status, t: t.slice(0, 200000) }});
  }} catch (e) {{ put({{ s: 0, t: String(e) }}); }}
}})();"#,
            auth = auth.as_deref().map(js).unwrap_or_else(|| "null".into()),
            body = body.as_deref().map(js).unwrap_or_else(|| "null".into()),
            url = js(url),
            method = js(method),
        );
        w.eval(&script).map_err(|e| format!("bridge: {e}"))?;
        let prefix = format!("storm-{id}=");
        let start = Instant::now();
        while start.elapsed() < ANSWER_WAIT {
            tokio::time::sleep(POLL).await;
            let Some(f) = Self::fragment(&w) else { continue };
            let Some(raw) = f.strip_prefix(&prefix) else { continue };
            let text = percent_encoding::percent_decode_str(raw).decode_utf8_lossy().into_owned();
            let v: serde_json::Value = serde_json::from_str(&text).map_err(|e| format!("bridge answer: {e}"))?;
            let status = v.get("s").and_then(serde_json::Value::as_u64).unwrap_or(0) as u16;
            let body = v.get("t").and_then(serde_json::Value::as_str).unwrap_or("").to_string();
            return Ok((status, body));
        }
        // a page that stopped answering is opened afresh next time
        let _ = w.close();
        Err("SoundCloud did not answer in time".into())
    }
}
