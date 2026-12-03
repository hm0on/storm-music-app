//! Thin HTTP client for the (unofficial) Yandex Music API.
use std::collections::HashSet;
use std::sync::RwLock;

use reqwest::{Method, RequestBuilder, StatusCode};
use serde_json::{json, Value};

use super::models;
use super::sign::{file_info_sign, lyrics_sign, ANDROID_CLIENT, DESKTOP_CLIENT};
use crate::error::{CoreError, CoreResult};
use crate::model::{Account, AlbumPage, ArtistPage, Playlist, SearchResult, StreamInfo, Track, WaveBatch, WaveEvent, WaveSettings};

pub const API_BASE: &str = "https://api.music.yandex.net";
/// Where wave feedback says it comes from (the same tag other clients of the session API send).
const WAVE_FROM: &str = "web-home-rup_main-radio-default";

pub struct YandexClient {
    http: reqwest::Client,
    base: String,
    token: RwLock<Option<String>>,
}

impl YandexClient {
    pub fn new(token: Option<String>) -> Self {
        Self::with_base(API_BASE.to_string(), token)
    }

    pub fn with_base(base: String, token: Option<String>) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("Storm/0.1")
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .expect("http client");
        Self { http, base, token: RwLock::new(token) }
    }

    pub fn set_token(&self, token: Option<String>) {
        *self.token.write().unwrap() = token;
    }

    pub fn has_token(&self) -> bool {
        self.token.read().unwrap().is_some()
    }

    pub fn http(&self) -> &reqwest::Client {
        &self.http
    }

    fn request(&self, method: Method, path: &str) -> RequestBuilder {
        let req = self.http.request(method, format!("{}{}", self.base, path));
        match self.token.read().unwrap().as_deref() {
            Some(t) => req.header("Authorization", format!("OAuth {t}")),
            None => req,
        }
    }

    async fn send(&self, req: RequestBuilder) -> CoreResult<Value> {
        let res = req.send().await?;
        let status = res.status();
        if status == StatusCode::UNAUTHORIZED {
            return Err(CoreError::Unauthorized);
        }
        let body = res.text().await?;
        if !status.is_success() {
            return Err(CoreError::Api(format!("{status}: {}", body.chars().take(200).collect::<String>())));
        }
        serde_json::from_str(&body).map_err(|e| CoreError::Api(e.to_string()))
    }

    pub async fn account(&self) -> CoreResult<Account> {
        models::parse_account(&self.send(self.request(Method::GET, "/account/status")).await?)
    }

    pub async fn likes_ids(&self, uid: u64) -> CoreResult<Vec<String>> {
        models::parse_likes_ids(&self.send(self.request(Method::GET, &format!("/users/{uid}/likes/tracks"))).await?)
    }

    pub async fn tracks(&self, ids: &[String], liked: &HashSet<String>) -> CoreResult<Vec<Track>> {
        let mut out = Vec::with_capacity(ids.len());
        for chunk in ids.chunks(100) {
            let v = self.send(self.request(Method::POST, "/tracks").form(&[("track-ids", chunk.join(","))])).await?;
            out.extend(models::parse_tracks(&v, liked)?);
        }
        Ok(out)
    }

    pub async fn search(&self, text: &str, liked: &HashSet<String>) -> CoreResult<SearchResult> {
        let req = self.request(Method::GET, "/search").query(&[("text", text), ("type", "all"), ("page", "0")]);
        models::parse_search(&self.send(req).await?, liked)
    }

    pub async fn artist_page(&self, id: &str, liked: &HashSet<String>) -> CoreResult<ArtistPage> {
        models::parse_artist_page(&self.send(self.request(Method::GET, &format!("/artists/{id}/brief-info"))).await?, liked)
    }

    pub async fn album_tracks(&self, id: &str, liked: &HashSet<String>) -> CoreResult<Vec<Track>> {
        models::parse_album_tracks(&self.send(self.request(Method::GET, &format!("/albums/{id}/with-tracks"))).await?, liked)
    }

    /// Synced lyrics (LRC) of a track, or None when Yandex has none.
    pub async fn lyrics(&self, track_id: &str) -> CoreResult<Option<String>> {
        let ts = chrono::Utc::now().timestamp();
        let req = self.request(Method::GET, &format!("/tracks/{track_id}/lyrics"))
            .header("X-Yandex-Music-Client", ANDROID_CLIENT)
            .query(&[("format", "LRC".to_string()), ("timeStamp", ts.to_string()), ("sign", lyrics_sign(track_id, ts))]);
        let res = req.send().await?;
        match res.status() {
            StatusCode::NOT_FOUND => return Ok(None),
            StatusCode::UNAUTHORIZED => return Err(CoreError::Unauthorized),
            s if !s.is_success() => return Err(CoreError::Api(format!("lyrics: {s}"))),
            _ => {}
        }
        let v: Value = res.json().await?;
        let url = models::parse_lyrics_url(&v)?;
        Ok(Some(self.http.get(url).send().await?.error_for_status()?.text().await?))
    }

    pub async fn playlists(&self, uid: u64) -> CoreResult<Vec<Playlist>> {
        models::parse_playlists(&self.send(self.request(Method::GET, &format!("/users/{uid}/playlists/list"))).await?)
    }

    pub async fn playlist_tracks(&self, uid: u64, kind: &str, liked: &HashSet<String>) -> CoreResult<Vec<Track>> {
        models::parse_playlist_tracks(&self.send(self.request(Method::GET, &format!("/users/{uid}/playlists/{kind}"))).await?, liked)
    }

    pub async fn album_page(&self, id: &str, liked: &HashSet<String>) -> CoreResult<AlbumPage> {
        models::parse_album_page(&self.send(self.request(Method::GET, &format!("/albums/{id}/with-tracks"))).await?, liked)
    }

    pub async fn dislike(&self, uid: u64, track_id: &str) -> CoreResult<()> {
        self.send(self.request(Method::POST, &format!("/users/{uid}/dislikes/tracks/add-multiple")).form(&[("track-ids", track_id)])).await?;
        Ok(())
    }

    pub async fn create_playlist(&self, uid: u64, title: &str) -> CoreResult<Playlist> {
        let req = self.request(Method::POST, &format!("/users/{uid}/playlists/create")).form(&[("title", title), ("visibility", "private")]);
        models::parse_playlist(&self.send(req).await?)
    }

    pub async fn delete_playlist(&self, uid: u64, kind: &str) -> CoreResult<()> {
        self.send(self.request(Method::POST, &format!("/users/{uid}/playlists/{kind}/delete"))).await?;
        Ok(())
    }

    /// Appends a track. Changes name the revision they apply to, so read it first.
    pub async fn add_to_playlist(&self, uid: u64, kind: &str, track_id: &str, album_id: &str) -> CoreResult<()> {
        let (revision, count) = models::parse_playlist_revision(&self.send(self.request(Method::GET, &format!("/users/{uid}/playlists/{kind}"))).await?)?;
        let diff = json!([{ "op": "insert", "at": count, "tracks": [{ "id": track_id, "albumId": album_id }] }]).to_string();
        let req = self.request(Method::POST, &format!("/users/{uid}/playlists/{kind}/change-relative"))
            .form(&[("diff", diff), ("revision", revision.to_string())]);
        self.send(req).await?;
        Ok(())
    }

    pub async fn wave_settings(&self) -> CoreResult<WaveSettings> {
        let req = self.request(Method::GET, "/rotor/wave/settings").query(&[("seeds", "user:onyourwave")]);
        models::parse_wave_settings(&self.send(req).await?)
    }

    pub async fn set_liked(&self, uid: u64, track_id: &str, on: bool) -> CoreResult<()> {
        let action = if on { "add-multiple" } else { "remove" };
        self.send(self.request(Method::POST, &format!("/users/{uid}/likes/tracks/{action}")).form(&[("track-ids", track_id)])).await?;
        Ok(())
    }

    pub async fn wave_new(&self, seeds: &[String], liked: &HashSet<String>) -> CoreResult<WaveBatch> {
        // interactive: the session listens to feedback (skips, likes) and picks the next tracks by it
        let body = json!({ "seeds": seeds, "includeTracksInResponse": true, "includeWaveModel": false, "interactive": true });
        models::parse_wave_batch(&self.send(self.request(Method::POST, "/rotor/session/new").json(&body)).await?, liked)
    }

    pub async fn wave_tracks(&self, session: &str, queue: &[String], liked: &HashSet<String>) -> CoreResult<WaveBatch> {
        let v = self.send(self.request(Method::POST, &format!("/rotor/session/{session}/tracks")).json(&json!({ "queue": queue }))).await?;
        let mut batch = models::parse_wave_batch(&v, liked)?;
        if batch.session_id.is_empty() {
            batch.session_id = session.to_string();
        }
        Ok(batch)
    }

    /// `trackId` is `id:albumId`, as the wave names its tracks (the app sends it so).
    pub async fn wave_feedback(&self, e: &WaveEvent) -> CoreResult<()> {
        let mut event = json!({ "type": e.kind, "timestamp": chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true) });
        if let Some(id) = &e.track_id {
            event["trackId"] = json!(id);
        }
        if let Some(s) = e.played_sec {
            event["totalPlayedSeconds"] = json!(s);
        }
        if e.kind == "radioStarted" {
            event["from"] = json!(WAVE_FROM);
        }
        let body = json!({ "event": event, "batchId": e.batch_id, "from": WAVE_FROM });
        self.send(self.request(Method::POST, &format!("/rotor/session/{}/feedback", e.session_id)).json(&body)).await?;
        Ok(())
    }

    pub async fn file_info(&self, track_id: &str, quality: &str, codecs: &[&str]) -> CoreResult<StreamInfo> {
        let ts = chrono::Utc::now().timestamp();
        let sign = file_info_sign(ts, track_id, quality, codecs, "encraw");
        let req = self.request(Method::GET, "/get-file-info")
            .header("X-Yandex-Music-Client", DESKTOP_CLIENT)
            .query(&[
                ("ts", ts.to_string()),
                ("trackId", track_id.to_string()),
                ("quality", quality.to_string()),
                ("codecs", codecs.join(",")),
                ("transports", "encraw".to_string()),
                ("sign", sign),
            ]);
        models::parse_file_info(&self.send(req).await?)
    }
}
