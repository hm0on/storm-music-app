//! System media controls: media keys, the macOS "Now Playing" widget, Windows SMTC, MPRIS.
//! OS events become `media-control` events for the UI; the UI reports what is playing back.
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig};
use tauri::{AppHandle, Emitter, State};
#[cfg(windows)]
use tauri::Manager;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MediaAction {
    pub action: &'static str,
    /// Seconds, for "seek".
    pub position: Option<f64>,
}

/// What the player should do for an OS media event (None: ignore it).
pub fn action_for(event: &MediaControlEvent) -> Option<MediaAction> {
    let simple = |action| Some(MediaAction { action, position: None });
    match event {
        MediaControlEvent::Play => simple("play"),
        MediaControlEvent::Pause => simple("pause"),
        MediaControlEvent::Toggle => simple("toggle"),
        MediaControlEvent::Next => simple("next"),
        MediaControlEvent::Previous => simple("previous"),
        MediaControlEvent::Stop => simple("pause"),
        MediaControlEvent::SetPosition(MediaPosition(d)) => Some(MediaAction { action: "seek", position: Some(d.as_secs_f64()) }),
        _ => None,
    }
}

pub struct MediaState(pub Mutex<Option<MediaControls>>);

/// Create the controls on the main thread (Windows needs the window handle).
pub fn init(app: &AppHandle) -> Option<MediaControls> {
    #[cfg(windows)]
    let hwnd = app.get_webview_window("main").and_then(|w| w.hwnd().ok()).map(|h| h.0 as *mut std::ffi::c_void);
    #[cfg(not(windows))]
    let hwnd = None;
    let config = PlatformConfig { display_name: "Storm", dbus_name: "storm_player", hwnd };
    let mut controls = MediaControls::new(config).ok()?;
    let handle = app.clone();
    controls
        .attach(move |event| {
            if let Some(a) = action_for(&event) {
                let _ = handle.emit("media-control", a);
            }
        })
        .ok()?;
    Some(controls)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlaying {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub cover_url: Option<String>,
    pub duration_ms: u64,
    pub position_ms: u64,
    pub playing: bool,
}

#[tauri::command]
pub fn media_update(state: State<'_, MediaState>, now: Option<NowPlaying>) {
    let mut guard = state.0.lock().unwrap();
    let Some(controls) = guard.as_mut() else { return };
    let Some(n) = now else {
        let _ = controls.set_playback(MediaPlayback::Stopped);
        return;
    };
    let _ = controls.set_metadata(MediaMetadata {
        title: Some(&n.title),
        artist: Some(&n.artist),
        album: n.album.as_deref(),
        cover_url: n.cover_url.as_deref(),
        duration: Some(Duration::from_millis(n.duration_ms)),
    });
    let progress = Some(MediaPosition(Duration::from_millis(n.position_ms)));
    let _ = controls.set_playback(if n.playing { MediaPlayback::Playing { progress } } else { MediaPlayback::Paused { progress } });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_keys_map_to_player_actions() {
        assert_eq!(action_for(&MediaControlEvent::Toggle).unwrap().action, "toggle");
        assert_eq!(action_for(&MediaControlEvent::Next).unwrap().action, "next");
        assert_eq!(action_for(&MediaControlEvent::Previous).unwrap().action, "previous");
        let seek = action_for(&MediaControlEvent::SetPosition(MediaPosition(Duration::from_millis(61_500)))).unwrap();
        assert_eq!((seek.action, seek.position), ("seek", Some(61.5)));
        assert!(action_for(&MediaControlEvent::Raise).is_none());
    }
}
