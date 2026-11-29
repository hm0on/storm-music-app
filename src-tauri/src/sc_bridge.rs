//! SoundCloud's writes (a like, a new playlist, adding to one) sent from a real browser.
//!
//! SoundCloud's bot guard (DataDome) checks more than cookies: how the connection itself looks.
//! Requests from Rust never look like a browser, so it stops them; reads it lets through. This
//! keeps a hidden window open on soundcloud.com (the app's own web view, with the login window's
//! face) and has the page itself make each write with `fetch`, exactly as the website does. The
//! answer comes back through the page's address (`#storm-<id>=<json>`), which the app can read.
//!
//! Some calls (making or changing a playlist) the guard may only let through after a captcha, as
//! on the website. Then the window shows itself with the guard's captcha; once it is solved the
//! guard's new cookie is set and the call is made again.
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::soundcloud::client::WebSender;

const LABEL: &str = "sc-bridge";
const HOME: &str = "https://soundcloud.com/";
const READY_WAIT: Duration = Duration::from_secs(25);
const ANSWER_WAIT: Duration = Duration::from_secs(20);
const POLL: Duration = Duration::from_millis(80);
const CAPTCHA_WAIT: Duration = Duration::from_secs(180);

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
                // the page and the guard's own script (it signs the calls to the paths it guards)
                let waited = start.elapsed() > Duration::from_secs(10);
                let _ = w.eval(&format!(
                    "if (document.readyState === 'complete' && ({waited} || performance.getEntriesByType('resource').some((e) => /\\/tags\\.js/.test(e.name)))) setTimeout(() => {{ if (!location.hash.startsWith('#storm-')) location.hash = 'storm-ready'; }}, 400);"
                ));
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

impl ScBridge {
    /// One call made by the page; its answer.
    async fn fetch(&self, w: &WebviewWindow, method: &str, url: &str, auth: Option<&str>, body: Option<&str>) -> Result<(u16, String), String> {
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
            auth = auth.map(js).unwrap_or_else(|| "null".into()),
            body = body.map(js).unwrap_or_else(|| "null".into()),
            url = js(url),
            method = js(method),
        );
        w.eval(&script).map_err(|e| format!("bridge: {e}"))?;
        let prefix = format!("storm-{id}=");
        let start = Instant::now();
        while start.elapsed() < ANSWER_WAIT {
            tokio::time::sleep(POLL).await;
            let Some(f) = Self::fragment(w) else { continue };
            let Some(raw) = f.strip_prefix(&prefix) else { continue };
            let text = percent_encoding::percent_decode_str(raw).decode_utf8_lossy().into_owned();
            let v: serde_json::Value = serde_json::from_str(&text).map_err(|e| format!("bridge answer: {e}"))?;
            let status = v.get("s").and_then(serde_json::Value::as_u64).unwrap_or(0) as u16;
            let body = v.get("t").and_then(serde_json::Value::as_str).unwrap_or("").to_string();
            #[cfg(debug_assertions)]
            eprintln!("[bridge] {method} {} -> {status} {}", url.split('?').next().unwrap_or(url), body.split("&t=").nth(1).map(|t| format!("guard t={}", t.split('&').next().unwrap_or(""))).unwrap_or_else(|| body.chars().take(120).collect()));
            return Ok((status, body));
        }
        // a page that stopped answering is opened afresh next time
        let _ = w.close();
        Err("SoundCloud did not answer in time".into())
    }

    /// The guard wants a captcha: its own script shows it on the page (as on the website), so the
    /// window comes forward and waits for the script to say it was passed. Should the script not
    /// show it, the page shows the captcha itself and keeps the cookie it hands over.
    async fn captcha(&self, w: &WebviewWindow, captcha_url: &str) -> Result<(), String> {
        let script = format!(
            r#"(() => {{
  const done = () => {{ location.hash = 'storm-solved'; }};
  for (const ev of ['dd_response_passed', 'dd_captcha_passed']) window.addEventListener(ev, done, {{ once: true }});
  setTimeout(() => {{
    if (document.querySelector('iframe[src*="captcha-delivery"]')) return; // the guard shows it
    const wrap = document.createElement('div');
    wrap.id = 'storm-captcha';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#0b0b0b';
    const frame = document.createElement('iframe');
    frame.src = {url};
    frame.style.cssText = 'width:100%;height:100%;border:0';
    wrap.appendChild(frame);
    document.documentElement.appendChild(wrap);
    const onMessage = (e) => {{
      // only the captcha frame we opened, served over https from the guard's own domain
      if (e.source !== frame.contentWindow) return;
      try {{
        const u = new URL(e.origin);
        if (u.protocol !== 'https:' || !(u.hostname === 'captcha-delivery.com' || u.hostname.endsWith('.captcha-delivery.com'))) return;
      }} catch (_) {{ return; }}
      let d = e.data;
      try {{ if (typeof d === 'string') d = JSON.parse(d); }} catch (_) {{}}
      // and only the guard's own cookie
      if (!d || typeof d.cookie !== 'string' || !/^datadome=[^;]+/.test(d.cookie)) return;
      document.cookie = d.cookie;
      window.removeEventListener('message', onMessage);
      wrap.remove();
      done();
    }};
    window.addEventListener('message', onMessage);
  }}, 2500);
}})();"#,
            url = js(captcha_url),
        );
        let _ = w.set_title("SoundCloud — подтвердите, что вы не робот");
        let _ = w.set_size(tauri::LogicalSize::new(480.0, 640.0));
        let _ = w.center();
        let _ = w.show();
        let _ = w.set_focus();
        w.eval(&script).map_err(|e| format!("bridge: {e}"))?;
        let start = Instant::now();
        let solved = loop {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if Self::fragment(w).is_some_and(|f| f == "storm-solved") {
                break true;
            }
            // closed by the person, or too long
            if w.url().is_err() || !w.is_visible().unwrap_or(false) || start.elapsed() > CAPTCHA_WAIT {
                break false;
            }
        };
        let _ = w.hide();
        if solved { Ok(()) } else { Err("captcha not solved".into()) }
    }
}

/// The captcha page the guard's block points to: https, on the guard's own domain only.
fn captcha_url(body: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let url = tauri::Url::parse(v.get("url")?.as_str()?).ok()?;
    let host = url.host_str()?;
    let guard = host == "captcha-delivery.com" || host.ends_with(".captcha-delivery.com");
    (url.scheme() == "https" && guard).then(|| url.to_string())
}

#[async_trait::async_trait]
impl WebSender for ScBridge {
    async fn send(&self, method: &str, url: &str, auth: Option<String>, body: Option<String>) -> Result<(u16, String), String> {
        let _turn = self.busy.lock().await;
        let w = self.window()?;
        self.ready(&w).await?;
        let first = self.fetch(&w, method, url, auth.as_deref(), body.as_deref()).await?;
        // the guard asks for a captcha: solved once, the call goes through
        let Some(captcha) = (first.0 == 403).then(|| captcha_url(&first.1)).flatten() else { return Ok(first) };
        if self.captcha(&w, &captcha).await.is_err() {
            return Ok(first);
        }
        self.ready(&w).await?;
        self.fetch(&w, method, url, auth.as_deref(), body.as_deref()).await
    }
}

#[cfg(test)]
mod tests {
    use super::captcha_url;

    #[test]
    fn the_guards_block_points_to_its_captcha() {
        let body = r#"{"url":"https://geo.captcha-delivery.com/captcha/?initialCid=AH&cid=x&t=fe&s=47670"}"#;
        assert_eq!(captcha_url(body).as_deref(), Some("https://geo.captcha-delivery.com/captcha/?initialCid=AH&cid=x&t=fe&s=47670"));
        assert_eq!(captcha_url(r#"{"url":"https://example.com"}"#), None);
        // not fooled by look-alikes
        assert_eq!(captcha_url(r#"{"url":"https://evil.example/?captcha-delivery.com"}"#), None);
        assert_eq!(captcha_url(r#"{"url":"https://evilcaptcha-delivery.com/captcha"}"#), None);
        assert_eq!(captcha_url(r#"{"url":"http://geo.captcha-delivery.com/captcha"}"#), None);
        assert_eq!(captcha_url("not json"), None);
    }
}
