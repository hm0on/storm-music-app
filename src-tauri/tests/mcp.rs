use std::sync::Arc;

use serde_json::{json, Value};
use storm_lib::mcp::{McpServer, ToolRunner};

struct Echo;

#[async_trait::async_trait]
impl ToolRunner for Echo {
    async fn call(&self, name: String, args: Value) -> Result<Value, String> {
        if name == "boom" {
            return Err("it broke".into());
        }
        Ok(json!({ "tool": name, "args": args }))
    }
}

async fn serve(enabled: bool) -> (String, u16) {
    let server = McpServer::new("tok123".into(), Arc::new(Echo));
    server.set(enabled, json!([{ "name": "search", "description": "find", "inputSchema": { "type": "object", "properties": {} } }]));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let app = server.router(port);
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://127.0.0.1:{port}/mcp/tok123"), port)
}

async fn rpc(url: &str, body: Value) -> reqwest::Response {
    reqwest::Client::new().post(url).json(&body).send().await.unwrap()
}

#[tokio::test]
async fn an_agent_can_initialize_list_and_call_tools() {
    let (url, _) = serve(true).await;
    let init: Value = rpc(&url, json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18" } })).await.json().await.unwrap();
    assert_eq!(init["result"]["serverInfo"]["name"], "storm");
    assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
    assert!(init["result"]["capabilities"]["tools"].is_object());

    let note = rpc(&url, json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await;
    assert_eq!(note.status(), 202);

    let list: Value = rpc(&url, json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).await.json().await.unwrap();
    assert_eq!(list["result"]["tools"][0]["name"], "search");

    let call: Value = rpc(&url, json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "search", "arguments": { "query": "daft punk" } } })).await.json().await.unwrap();
    assert_eq!(call["id"], 3);
    assert_eq!(call["result"]["isError"], false);
    let text: Value = serde_json::from_str(call["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(text["args"]["query"], "daft punk");

    let failed: Value = rpc(&url, json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": { "name": "boom", "arguments": {} } })).await.json().await.unwrap();
    assert_eq!(failed["result"]["isError"], true);
    assert_eq!(failed["result"]["content"][0]["text"], "it broke");

    let unknown: Value = rpc(&url, json!({ "jsonrpc": "2.0", "id": 5, "method": "resources/list" })).await.json().await.unwrap();
    assert_eq!(unknown["error"]["code"], -32601);
}

#[tokio::test]
async fn strangers_are_turned_away() {
    let (url, port) = serve(true).await;
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
    // wrong token
    let r = rpc(&url.replace("tok123", "nope"), body.clone()).await;
    assert_eq!(r.status(), 404);
    // a web page (browsers always send Origin)
    let r = reqwest::Client::new().post(&url).header("Origin", "https://evil.example").json(&body).send().await.unwrap();
    assert_eq!(r.status(), 403);
    // DNS rebinding: a foreign Host
    let r = reqwest::Client::new().post(&url).header("Host", format!("evil.example:{port}")).json(&body).send().await.unwrap();
    assert_eq!(r.status(), 403);
}

#[tokio::test]
async fn switched_off_it_answers_nothing() {
    let (url, _) = serve(false).await;
    let r = rpc(&url, json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" })).await;
    assert_eq!(r.status(), 503);
}
