//! Tauri commands for SoundCloud (typed on the TS side in `src/api.ts`, `sc*`).
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::AppState;
use crate::error::{CoreError, CoreResult};
use crate::model::{AlbumPage, ArtistPage, Playlist, SearchResult, Track};
use crate::soundcloud::client::ScAccount;
use crate::soundcloud::{token_from_cookies, ScTokenStore};

const LOGIN_WINDOW: &str = "sc-login";
const LOGIN_URL: &str = "https://soundcloud.com/signin";
const LOGIN_TIMEOUT_S: u64 = 600;

/// A login that is no longer valid is forgotten, so the UI shows SoundCloud as disconnected.
fn guard<T>(state: &AppState, r: CoreResult<T>) -> CoreResult<T> {
    if matches!(r, Err(CoreError::ScUnauthorized)) {
        ScTokenStore::clear();
        state.sc.set_token(None);
    }
    r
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
    if let Some(w) = app.get_webview_window(LOGIN_WINDOW) {
        let _ = w.set_focus();
        return Ok(());
    }
    let url = LOGIN_URL.parse().map_err(|_| CoreError::Api("login url".into()))?;
    tauri::WebviewWindowBuilder::new(&app, LOGIN_WINDOW, tauri::WebviewUrl::External(url))
        .title("SoundCloud")
        .inner_size(480.0, 720.0)
        .incognito(true) // its own cookies: signing out of Storm really signs out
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
                let _ = w.close();
                let _ = app.emit("sc-login", true);
                return;
            }
            sc.set_token(None);
        }
        if let Some(w) = app.get_webview_window(LOGIN_WINDOW) {
            let _ = w.close();
        }
        let _ = app.emit("sc-login", false);
    });
    Ok(())
}

type Url = tauri::Url;

#[tauri::command]
pub fn sc_login_cancel(app: AppHandle) {
    if let Some(w) = app.get_webview_window(LOGIN_WINDOW) {
        let _ = w.close();
    }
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
