//! Tauri commands: the UI's whole API (typed on the TS side in `src/api.ts`).
use std::sync::Arc;

use serde::Serialize;
use tauri::State;
use tokio::sync::Mutex;

use crate::error::{CoreError, CoreResult};
use crate::model::{Account, AlbumPage, ArtistPage, Playlist, SearchResult, Track, WaveBatch, WaveEvent, WaveSettings};
use crate::source::{Source, YandexSource};
use crate::yandex::auth::{self, AuthPoll, DeviceCode, PendingCode, TokenStore, OAUTH_BASE};
use crate::yandex::client::YandexClient;

pub struct AppState {
    pub client: Arc<YandexClient>,
    pub source: Arc<YandexSource>,
    pub device_code: Mutex<Option<PendingCode>>,
    pub sc: Arc<crate::soundcloud::client::SoundCloud>,
    /// `http://127.0.0.1:{port}/stream/{secret}` — tracks are `{base}/{id}`.
    pub stream_base: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase", tag = "status")]
pub enum AuthPollResult {
    Pending,
    Expired,
    Done,
}

/// Wraps a source call: an expired token is dropped so the next start asks to sign in again.
async fn guard<T>(state: &AppState, r: CoreResult<T>) -> CoreResult<T> {
    if let Err(e) = &r {
        eprintln!("[yandex] {e}"); // in the dev log, to tell which service failed and why
    }
    if matches!(r, Err(CoreError::Unauthorized)) {
        TokenStore::clear();
        state.client.set_token(None);
        state.source.forget().await;
    }
    r
}

#[tauri::command]
pub fn auth_status(state: State<'_, AppState>) -> bool {
    state.client.has_token()
}

#[tauri::command]
pub async fn account(state: State<'_, AppState>) -> CoreResult<Account> {
    guard(&state, state.source.account().await).await
}

#[tauri::command]
pub async fn auth_start(state: State<'_, AppState>) -> CoreResult<DeviceCode> {
    let mut pending = state.device_code.lock().await;
    if let Some(p) = pending.as_ref().filter(|p| p.reusable(std::time::Instant::now())) {
        let mut code = p.code.clone();
        code.expires_in = code.expires_in.saturating_sub(p.issued.elapsed().as_secs());
        return Ok(code);
    }
    let code = auth::request_device_code(state.client.http(), OAUTH_BASE).await?;
    *pending = Some(PendingCode { code: code.clone(), issued: std::time::Instant::now() });
    Ok(code)
}

#[tauri::command]
pub async fn auth_poll(state: State<'_, AppState>) -> CoreResult<AuthPollResult> {
    let Some(code) = state.device_code.lock().await.as_ref().map(|p| p.code.device_code.clone()) else {
        return Ok(AuthPollResult::Expired);
    };
    match auth::poll_token(state.client.http(), OAUTH_BASE, &code).await? {
        AuthPoll::Pending => Ok(AuthPollResult::Pending),
        AuthPoll::Expired => {
            *state.device_code.lock().await = None;
            Ok(AuthPollResult::Expired)
        }
        AuthPoll::Done(token) => {
            TokenStore::save(&token)?;
            state.client.set_token(Some(token));
            state.source.forget().await;
            *state.device_code.lock().await = None;
            Ok(AuthPollResult::Done)
        }
    }
}

#[tauri::command]
pub async fn logout(state: State<'_, AppState>) -> CoreResult<()> {
    TokenStore::clear();
    state.client.set_token(None);
    state.source.forget().await;
    Ok(())
}

#[tauri::command]
pub async fn wave_new(state: State<'_, AppState>, seeds: Option<Vec<String>>) -> CoreResult<WaveBatch> {
    guard(&state, state.source.wave_new(seeds).await).await
}

#[tauri::command]
pub async fn wave_tracks(state: State<'_, AppState>, session: String, queue: Vec<String>) -> CoreResult<WaveBatch> {
    guard(&state, state.source.wave_tracks(&session, &queue).await).await
}

#[tauri::command]
pub async fn wave_feedback(state: State<'_, AppState>, event: WaveEvent) -> CoreResult<()> {
    guard(&state, state.source.feedback(event).await).await
}

#[tauri::command]
pub async fn likes(state: State<'_, AppState>) -> CoreResult<Vec<Track>> {
    guard(&state, state.source.likes().await).await
}

#[tauri::command]
pub async fn set_liked(state: State<'_, AppState>, id: String, on: bool) -> CoreResult<()> {
    guard(&state, state.source.set_liked(&id, on).await).await
}

#[tauri::command]
pub async fn search(state: State<'_, AppState>, q: String) -> CoreResult<SearchResult> {
    guard(&state, state.source.search(&q).await).await
}

#[tauri::command]
pub async fn artist(state: State<'_, AppState>, id: String) -> CoreResult<ArtistPage> {
    guard(&state, state.source.artist(&id).await).await
}

#[tauri::command]
pub async fn dislike(state: State<'_, AppState>, id: String) -> CoreResult<()> {
    guard(&state, state.source.dislike(&id).await).await
}

#[tauri::command]
pub async fn playlists(state: State<'_, AppState>) -> CoreResult<Vec<Playlist>> {
    guard(&state, state.source.playlists().await).await
}

#[tauri::command]
pub async fn playlist_tracks(state: State<'_, AppState>, kind: String) -> CoreResult<Vec<Track>> {
    guard(&state, state.source.playlist_tracks(&kind).await).await
}

#[tauri::command]
pub async fn create_playlist(state: State<'_, AppState>, title: String) -> CoreResult<Playlist> {
    guard(&state, state.source.create_playlist(&title).await).await
}

#[tauri::command]
pub async fn delete_playlist(state: State<'_, AppState>, kind: String) -> CoreResult<()> {
    guard(&state, state.source.delete_playlist(&kind).await).await
}

#[tauri::command]
pub async fn add_to_playlist(state: State<'_, AppState>, kind: String, track_id: String, album_id: String) -> CoreResult<()> {
    guard(&state, state.source.add_to_playlist(&kind, &track_id, &album_id).await).await
}

#[tauri::command]
pub async fn album(state: State<'_, AppState>, id: String) -> CoreResult<AlbumPage> {
    guard(&state, state.source.album(&id).await).await
}

#[tauri::command]
pub async fn lyrics(state: State<'_, AppState>, id: String) -> CoreResult<Option<String>> {
    guard(&state, state.source.lyrics(&id).await).await
}

#[tauri::command]
pub async fn wave_settings(state: State<'_, AppState>) -> CoreResult<WaveSettings> {
    guard(&state, state.source.wave_settings().await).await
}

#[tauri::command]
pub async fn album_tracks(state: State<'_, AppState>, id: String) -> CoreResult<Vec<Track>> {
    guard(&state, state.source.album_tracks(&id).await).await
}

#[tauri::command]
pub fn stream_base(state: State<'_, AppState>) -> String {
    state.stream_base.clone()
}
