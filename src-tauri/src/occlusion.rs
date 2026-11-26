//! Tells the UI whether the window can be seen at all. On macOS a window fully covered by
//! another (a full-screen app, a window on top) or minimised still runs its page timers, so
//! the UI asks to be told and stops drawing. Elsewhere the page's own visibility is enough.
#[cfg(target_os = "macos")]
pub fn watch(app: &tauri::AppHandle) {
    use std::time::Duration;
    use tauri::{Emitter, Manager};

    let app = app.clone();
    std::thread::spawn(move || {
        let mut last: Option<bool> = None;
        loop {
            std::thread::sleep(Duration::from_millis(400));
            let Some(window) = app.get_webview_window("main") else { continue };
            // AppKit may only be asked on the main thread
            let (tx, rx) = std::sync::mpsc::channel();
            let w = window.clone();
            if window.run_on_main_thread(move || { let _ = tx.send(visible(&w)); }).is_err() {
                break;
            }
            let Ok(v) = rx.recv_timeout(Duration::from_secs(2)) else { continue };
            if last != Some(v) {
                last = Some(v);
                let _ = app.emit("window-visible", v);
            }
        }
    });
}

/// Some part of the window is on screen and it is not minimised.
#[cfg(target_os = "macos")]
fn visible(window: &tauri::WebviewWindow) -> bool {
    use objc2_app_kit::{NSWindow, NSWindowOcclusionState};
    let Ok(ptr) = window.ns_window() else { return true };
    // SAFETY: Tauri hands out the live NSWindow of this webview window; we are on the main thread
    let ns: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
    ns.occlusionState().contains(NSWindowOcclusionState::Visible) && !ns.isMiniaturized()
}

#[cfg(not(target_os = "macos"))]
pub fn watch(_: &tauri::AppHandle) {}
