//! The app's own Android side (Kotlin, in gen/android: StormPlugin, PlaybackService, ScBridge):
//! the player notification with its buttons and background playback, and SoundCloud's writes
//! made by a real web page.
use std::sync::mpsc;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Emitter, Manager, Runtime, Wry};

use crate::commands::AppState;
use crate::media::{MediaAction, NowPlaying};
use crate::soundcloud::client::WebSender;

pub struct Native(Arc<PluginHandle<Wry>>);

/// What the player shows in the notification; `stop` takes it away.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Update {
    title: String,
    artist: String,
    cover_url: Option<String>,
    duration_ms: u64,
    position_ms: u64,
    playing: bool,
    stop: bool,
}

#[derive(Serialize)]
struct Listen {
    handler: Channel,
}

#[derive(Deserialize)]
struct Press {
    action: String,
    position: Option<f64>,
}

/// The notification's and the headset's buttons, as the media keys are on the desktop.
fn action(p: Press) -> Option<MediaAction> {
    let action = match p.action.as_str() {
        "play" => "play",
        "pause" => "pause",
        "toggle" => "toggle",
        "next" => "next",
        "previous" => "previous",
        "seek" => "seek",
        _ => return None,
    };
    Some(MediaAction { action, position: if action == "seek" { p.position } else { None } })
}

pub fn plugin() -> TauriPlugin<Wry> {
    Builder::new("storm")
        .setup(|app, api| {
            let handle = api.register_android_plugin("dev.storm.player", "StormPlugin")?;
            let events = app.clone();
            let handler = Channel::new(move |body| {
                if let InvokeResponseBody::Json(json) = body {
                    if let Some(a) = serde_json::from_str::<Press>(&json).ok().and_then(action) {
                        let _ = events.emit("media-control", a);
                    }
                }
                Ok(())
            });
            let native = Arc::new(Native(Arc::new(handle)));
            // a call into the Android side waits for its answer, which comes on the main thread:
            // never from the main thread itself (setup runs there)
            let listen = native.clone();
            std::thread::spawn(move || {
                let _ = listen.0.run_mobile_plugin::<()>("listen", Listen { handler });
            });
            app.manage(Updates::start(native.clone()));
            app.state::<AppState>().sc.set_web_sender(native);
            Ok(())
        })
        .build()
}

/// Updates go out one by one, in order, off the thread that sent them (a call into the Android
/// side waits for its answer, and the UI's commands must not).
pub struct Updates(std::sync::Mutex<mpsc::Sender<Option<NowPlaying>>>);

impl Updates {
    fn start(native: Arc<Native>) -> Self {
        let (tx, rx) = mpsc::channel::<Option<NowPlaying>>();
        std::thread::Builder::new()
            .name("storm-media".into())
            .spawn(move || {
                while let Ok(now) = rx.recv() {
                    let u = match now {
                        Some(n) => Update {
                            title: n.title,
                            artist: n.artist,
                            cover_url: n.cover_url,
                            duration_ms: n.duration_ms,
                            position_ms: n.position_ms,
                            playing: n.playing,
                            stop: false,
                        },
                        None => Update { title: String::new(), artist: String::new(), cover_url: None, duration_ms: 0, position_ms: 0, playing: false, stop: true },
                    };
                    let _ = native.0.run_mobile_plugin::<()>("update", u);
                }
            })
            .expect("media thread");
        Self(std::sync::Mutex::new(tx))
    }

    pub fn send(&self, now: Option<NowPlaying>) {
        let _ = self.0.lock().unwrap().send(now);
    }
}

#[derive(Serialize)]
struct Fetch<'a> {
    method: &'a str,
    url: &'a str,
    auth: Option<String>,
    body: Option<String>,
}

#[derive(Deserialize)]
struct Answer {
    status: u16,
    body: String,
}

#[async_trait::async_trait]
impl WebSender for Native {
    async fn send(&self, method: &str, url: &str, auth: Option<String>, body: Option<String>) -> Result<(u16, String), String> {
        let handle = self.0.clone();
        let (method, url) = (method.to_string(), url.to_string());
        // the page answers when the call is done, a captcha included: wait for it off the runtime
        tauri::async_runtime::spawn_blocking(move || {
            handle
                .run_mobile_plugin::<Answer>("scFetch", Fetch { method: &method, url: &url, auth, body })
                .map(|a| (a.status, a.body))
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

/// The notification follows the player (see media.rs).
pub fn update<R: Runtime>(app: &tauri::AppHandle<R>, now: Option<NowPlaying>) {
    if let Some(u) = app.try_state::<Updates>() {
        u.send(now);
    }
}
