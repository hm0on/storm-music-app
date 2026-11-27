//! Tauri commands for SoundCloud (typed on the TS side in `src/api.ts`, `sc*`).
#[cfg(desktop)]
use std::time::Duration;

#[cfg(desktop)]
use tauri::{Emitter, Manager};
use tauri::{AppHandle, State};

use crate::commands::AppState;
use crate::error::{CoreError, CoreResult};
use crate::model::{AlbumPage, ArtistPage, Playlist, SearchResult, Track};
use crate::soundcloud::client::ScAccount;
use crate::soundcloud::ScTokenStore;
#[cfg(desktop)]
use crate::soundcloud::token_from_cookies;

#[cfg(desktop)]
const LOGIN_WINDOW: &str = "sc-login";
#[cfg(desktop)]
const LOGIN_URL: &str = "https://soundcloud.com/signin";
#[cfg(desktop)]
const LOGIN_TIMEOUT_S: u64 = 600;
/// "Continue with Apple / Google" open a pop-up: these windows carry this prefix.
#[cfg(desktop)]
const POPUP_PREFIX: &str = "sc-login-popup-";
/// Sign-in pages (Apple, Google) can refuse embedded browsers: present the login as Safari.
#[cfg(desktop)]
const SAFARI_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
#[cfg(desktop)]
static POPUPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// The login window and its sign-in pop-ups.
#[cfg(desktop)]
fn close_login_windows(app: &AppHandle) {
    for (label, w) in app.webview_windows() {
        if label == LOGIN_WINDOW || label.starts_with(POPUP_PREFIX) {
            let _ = w.close();
        }
    }
}

/// A login that is no longer valid is forgotten, so the UI shows SoundCloud as disconnected.
fn guard<T>(state: &AppState, r: CoreResult<T>) -> CoreResult<T> {
    if let Err(e) = &r {
        eprintln!("[soundcloud] {e}"); // in the dev log, to tell which service failed and why
    }
    if matches!(r, Err(CoreError::ScUnauthorized)) {
        ScTokenStore::clear();
        state.sc.set_token(None);
    }
    // a network error says it was SoundCloud, so the UI does not blame Yandex
    r.map_err(|e| match e {
        CoreError::Network(m) if !m.starts_with("soundcloud") => CoreError::Network(format!("soundcloud: {m}")),
        e => e,
    })
}

#[tauri::command]
pub fn sc_status(state: State<'_, AppState>) -> bool {
    state.sc.has_token()
}

#[tauri::command]
pub async fn sc_account(state: State<'_, AppState>) -> CoreResult<ScAccount> {
    guard(&state, state.sc.account().await)
}

/// Opens SoundCloud's sign-in page in its own private window and waits for the login cookie.
/// Emits `sc-login` with true once signed in, false if the window was closed or timed out.
#[tauri::command]
pub async fn sc_login(app: AppHandle, state: State<'_, AppState>) -> CoreResult<()> {
    #[cfg(mobile)]
    {
        let _ = (app, state);
        return Err(CoreError::Api("SoundCloud sign-in is not available on the phone yet".into()));
    }
    #[cfg(desktop)]
    desktop_login(app, state).await
}

#[cfg(desktop)]
async fn desktop_login(app: AppHandle, state: State<'_, AppState>) -> CoreResult<()> {
    if let Some(w) = app.get_webview_window(LOGIN_WINDOW) {
        let _ = w.set_focus();
        return Ok(());
    }
    let url = LOGIN_URL.parse().map_err(|_| CoreError::Api("login url".into()))?;
    let opener = app.clone();
    tauri::WebviewWindowBuilder::new(&app, LOGIN_WINDOW, tauri::WebviewUrl::External(url))
        .title("SoundCloud")
        .inner_size(480.0, 720.0)
        .user_agent(SAFARI_UA)
        .incognito(true) // its own cookies: signing out of Storm really signs out
        // "Continue with Apple / Google" open a pop-up that reports back to this page: it must
        // be a real window sharing this one's web configuration, or the sign-in never returns
        .on_new_window(move |url, features| {
            let label = format!("{POPUP_PREFIX}{}", POPUPS.fetch_add(1, std::sync::atomic::Ordering::SeqCst));
            match tauri::WebviewWindowBuilder::new(&opener, label, tauri::WebviewUrl::External(url))
                .window_features(features)
                .title("SoundCloud")
                .user_agent(SAFARI_UA)
                .build()
            {
                Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                Err(_) => tauri::webview::NewWindowResponse::Deny,
            }
        })
        .build()
        .map_err(|e| CoreError::Api(format!("login window: {e}")))?;
    let sc = state.sc.clone();
    tauri::async_runtime::spawn(async move {
        let site = "https://soundcloud.com".parse().expect("url");
        for _ in 0..LOGIN_TIMEOUT_S {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let Some(w) = app.get_webview_window(LOGIN_WINDOW) else {
                let _ = app.emit("sc-login", false);
                return;
            };
            let cookies = w.cookies_for_url(Url::clone(&site)).unwrap_or_default();
            let Some(token) = token_from_cookies(cookies.iter().map(|c| (c.name(), c.value()))) else { continue };
            sc.set_token(Some(token.clone()));
            if sc.account().await.is_ok() {
                let _ = ScTokenStore::save(&token);
                close_login_windows(&app);
                let _ = app.emit("sc-login", true);
                return;
            }
            sc.set_token(None);
        }
        close_login_windows(&app);
        let _ = app.emit("sc-login", false);
    });
    Ok(())
}

#[cfg(desktop)]
type Url = tauri::Url;

#[tauri::command]
pub fn sc_login_cancel(app: AppHandle) {
    #[cfg(desktop)]
    close_login_windows(&app);
    #[cfg(mobile)]
    let _ = app;
}

#[tauri::command]
pub async fn sc_logout(state: State<'_, AppState>) -> CoreResult<()> {
    ScTokenStore::clear();
    state.sc.set_token(None);
    Ok(())
}

#[tauri::command]
pub async fn sc_search(state: State<'_, AppState>, q: String) -> CoreResult<SearchResult> {
    guard(&state, state.sc.search(&q).await)
}

#[tauri::command]
pub async fn sc_likes(state: State<'_, AppState>) -> CoreResult<Vec<Track>> {
    guard(&state, state.sc.likes().await)
}

#[tauri::command]
pub async fn sc_set_liked(state: State<'_, AppState>, id: String, on: bool) -> CoreResult<()> {
    guard(&state, state.sc.set_liked(&id, on).await)
}

#[tauri::command]
pub async fn sc_related(state: State<'_, AppState>, id: String) -> CoreResult<Vec<Track>> {
    guard(&state, state.sc.related(&id).await)
}

#[tauri::command]
pub async fn sc_artist(state: State<'_, AppState>, id: String) -> CoreResult<ArtistPage> {
    guard(&state, state.sc.artist(&id).await)
}

#[tauri::command]
pub async fn sc_playlists(state: State<'_, AppState>) -> CoreResult<Vec<Playlist>> {
    guard(&state, state.sc.playlists().await)
}

#[tauri::command]
pub async fn sc_playlist_tracks(state: State<'_, AppState>, id: String) -> CoreResult<Vec<Track>> {
    guard(&state, state.sc.playlist_tracks(&id).await)
}

#[tauri::command]
pub async fn sc_create_playlist(state: State<'_, AppState>, title: String) -> CoreResult<Playlist> {
    guard(&state, state.sc.create_playlist(&title).await)
}

#[tauri::command]
pub async fn sc_delete_playlist(state: State<'_, AppState>, id: String) -> CoreResult<()> {
    guard(&state, state.sc.delete_playlist(&id).await)
}

#[tauri::command]
pub async fn sc_add_to_playlist(state: State<'_, AppState>, id: String, track_id: String) -> CoreResult<()> {
    guard(&state, state.sc.add_to_playlist(&id, &track_id).await)
}

#[tauri::command]
pub async fn sc_album(state: State<'_, AppState>, id: String) -> CoreResult<AlbumPage> {
    guard(&state, state.sc.album(&id).await)
}
