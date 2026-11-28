//! SoundCloud through its web client's API (`api-v2`), the way the website itself talks to it.
//! The web client id is read from soundcloud.com's scripts and re-read when it stops working;
//! a signed-in user adds their OAuth token (taken from the login window's cookie).
use std::collections::HashSet;
use std::sync::RwLock;

use reqwest::{Method, RequestBuilder, StatusCode};
use serde_json::{json, Value};

use super::models::{self, raw_id};
use crate::error::{CoreError, CoreResult};
use crate::model::{Album, AlbumPage, ArtistPage, Playlist, SearchResult, StreamInfo, Track};

pub const API_BASE: &str = "https://api-v2.soundcloud.com";
pub const SITE: &str = "https://soundcloud.com";
const UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const IDS_PER_CALL: usize = 50;
/// A refused client id is read again from soundcloud.com at most this often: refusals that are
/// not about the id (a bad login, a block) would otherwise fetch the whole site on every call,
/// and SoundCloud answers a burst like that by suspending the account for a while.
const RESCRAPE_EVERY: std::time::Duration = std::time::Duration::from_secs(20);
/// Before deciding a login is gone, the client id is read afresh at most this often.
const CONFIRM_EVERY: std::time::Duration = std::time::Duration::from_secs(10);

/// The signed-in user.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScAccount {
    pub uid: u64,
    pub login: String,
    pub avatar_url: Option<String>,
}

pub struct SoundCloud {
    http: reqwest::Client,
    api: String,
    site: String,
    client_id: tokio::sync::Mutex<Option<String>>,
    /// When a refused client id was last read again.
    rescraped: std::sync::Mutex<Option<std::time::Instant>>,
    /// When a refused login was last checked against a fresh client id.
    confirmed: std::sync::Mutex<Option<std::time::Instant>>,
    token: RwLock<Option<String>>,
    me: RwLock<Option<ScAccount>>,
    liked: RwLock<HashSet<String>>,
}

impl SoundCloud {
    pub fn new(token: Option<String>) -> Self {
        Self::with_base(API_BASE.into(), SITE.into(), token)
    }

    pub fn with_base(api: String, site: String, token: Option<String>) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(UA)
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .expect("http client");
        Self {
            http,
            api,
            site,
            client_id: Default::default(),
            rescraped: Default::default(),
            confirmed: Default::default(),
            token: RwLock::new(token),
            me: Default::default(),
            liked: Default::default(),
        }
    }

    pub fn http(&self) -> &reqwest::Client {
        &self.http
    }

    pub fn has_token(&self) -> bool {
        self.token.read().unwrap().is_some()
    }

    pub fn set_token(&self, token: Option<String>) {
        *self.token.write().unwrap() = token;
        *self.me.write().unwrap() = None;
        self.liked.write().unwrap().clear();
    }

    /// soundcloud.com → its scripts → the `client_id` the website uses.
    async fn scrape_client_id(&self) -> CoreResult<String> {
        let html = self.http.get(&self.site).send().await?.text().await?;
        for url in models::script_urls(&html) {
            let Ok(res) = self.http.get(&url).send().await else { continue };
            let Ok(js) = res.text().await else { continue };
            if let Some(id) = models::find_client_id(&js) {
                return Ok(id);
            }
        }
        Err(CoreError::Api("soundcloud: no client id".into()))
    }

    async fn client_id(&self, fresh: bool) -> CoreResult<String> {
        let mut id = self.client_id.lock().await;
        let fresh = fresh && {
            let mut last = self.rescraped.lock().unwrap();
            let due = last.is_none_or(|t| t.elapsed() >= RESCRAPE_EVERY);
            if due {
                *last = Some(std::time::Instant::now());
            }
            due
        };
        if fresh || id.is_none() {
            *id = Some(self.scrape_client_id().await?);
        }
        Ok(id.clone().unwrap())
    }

    fn request(&self, method: Method, url: &str, client_id: &str) -> RequestBuilder {
        let mut req = self.http.request(method, url).query(&[("client_id", client_id)]);
        if let Some(t) = self.token.read().unwrap().as_ref() {
            req = req.header("Authorization", format!("OAuth {t}"));
        }
        req
    }

    /// Is the login itself what SoundCloud refuses? Only its own profile (`/me`) answering 401,
    /// with a freshly read client id, says so. A like, a playlist or a stream can be refused for
    /// other reasons (a rule of that track, a short block, a client id that just changed), and
    /// signing out for those dropped working logins every few minutes.
    async fn login_rejected(&self) -> bool {
        let due = {
            let mut last = self.confirmed.lock().unwrap();
            let due = last.is_none_or(|t| t.elapsed() >= CONFIRM_EVERY);
            if due {
                *last = Some(std::time::Instant::now());
            }
            due
        };
        let cid = if due {
            match self.scrape_client_id().await {
                Ok(id) => {
                    *self.client_id.lock().await = Some(id.clone());
                    id
                }
                Err(_) => return false, // cannot tell: keep the login
            }
        } else {
            match self.client_id.lock().await.clone() {
                Some(id) => id,
                None => return false,
            }
        };
        let url = format!("{}/me", self.api);
        matches!(self.request(Method::GET, &url, &cid).send().await, Ok(res) if res.status() == StatusCode::UNAUTHORIZED)
    }

    /// A call to the API. A refused client id is re-read once; the login counts as gone
    /// (ScUnauthorized) only when SoundCloud refuses the login itself (see login_rejected).
    async fn call(&self, method: Method, path: &str, query: &[(&str, String)], body: Option<Value>) -> CoreResult<Value> {
        let url = if path.starts_with("http") { path.to_string() } else { format!("{}{path}", self.api) };
        for attempt in 0..2 {
            let cid = self.client_id(attempt > 0).await?;
            let mut req = self.request(method.clone(), &url, &cid).query(query);
            if let Some(b) = &body {
                req = req.json(b);
            }
            let res = req.send().await?;
            let status = res.status();
            if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
                if attempt == 0 {
                    continue; // perhaps the client id changed: read it again and retry
                }
                if self.has_token() && self.login_rejected().await {
                    return Err(CoreError::ScUnauthorized);
                }
                return Err(CoreError::Api(format!("soundcloud {status}: {method} {}", path.split('?').next().unwrap_or(path))));
            }
            let text = res.text().await?;
            if !status.is_success() {
                return Err(CoreError::Api(format!("soundcloud {status}: {}", text.chars().take(160).collect::<String>())));
            }
            if text.trim().is_empty() {
                return Ok(Value::Null);
            }
            return serde_json::from_str(&text).map_err(|e| CoreError::Api(format!("soundcloud: {e}")));
        }
        unreachable!()
    }

    async fn get(&self, path: &str, query: &[(&str, String)]) -> CoreResult<Value> {
        self.call(Method::GET, path, query, None).await
    }

    fn liked(&self) -> HashSet<String> {
        self.liked.read().unwrap().clone()
    }

    pub async fn account(&self) -> CoreResult<ScAccount> {
        if let Some(me) = self.me.read().unwrap().clone() {
            return Ok(me);
        }
        if !self.has_token() {
            return Err(CoreError::ScUnauthorized);
        }
        let v = self.get("/me", &[]).await?;
        let me = ScAccount {
            uid: v.get("id").and_then(Value::as_u64).ok_or_else(|| CoreError::Api("soundcloud: me".into()))?,
            login: v.get("username").and_then(Value::as_str).unwrap_or("").to_string(),
            avatar_url: v.get("avatar_url").and_then(Value::as_str).map(models::artwork),
        };
        *self.me.write().unwrap() = Some(me.clone());
        Ok(me)
    }

    pub async fn search(&self, q: &str) -> CoreResult<SearchResult> {
        let track_q = [("q", q.to_string()), ("limit", "20".to_string())];
        let user_q = [("q", q.to_string()), ("limit", "4".to_string())];
        let (tracks, users) = tokio::join!(self.get("/search/tracks", &track_q), self.get("/search/users", &user_q));
        Ok(SearchResult { tracks: models::parse_tracks(&tracks?, &self.liked()), artists: users.map(|u| models::parse_artists(&u)).unwrap_or_default() })
    }

    pub async fn likes(&self) -> CoreResult<Vec<Track>> {
        let me = self.account().await?;
        let v = self.get(&format!("/users/{}/track_likes", me.uid), &[("limit", "200".to_string())]).await?;
        let (tracks, ids) = models::parse_likes(&v);
        *self.liked.write().unwrap() = ids;
        Ok(tracks)
    }

    pub async fn set_liked(&self, id: &str, on: bool) -> CoreResult<()> {
        let me = self.account().await?;
        let path = format!("/users/{}/track_likes/{}", me.uid, raw_id(id));
        self.call(if on { Method::PUT } else { Method::DELETE }, &path, &[], None).await?;
        let mut liked = self.liked.write().unwrap();
        if on {
            liked.insert(id.to_string());
        } else {
            liked.remove(id);
        }
        Ok(())
    }

    /// Tracks like this one: the next stretch of a SoundCloud wave.
    pub async fn related(&self, id: &str) -> CoreResult<Vec<Track>> {
        let v = self.get(&format!("/tracks/{}/related", raw_id(id)), &[("limit", "25".to_string())]).await?;
        Ok(models::parse_tracks(&v, &self.liked()))
    }

    pub async fn tracks(&self, ids: &[String]) -> CoreResult<Vec<Track>> {
        let liked = self.liked();
        let mut out = Vec::new();
        for chunk in ids.chunks(IDS_PER_CALL) {
            let list = chunk.iter().map(|i| raw_id(i)).collect::<Vec<_>>().join(",");
            let v = self.get("/tracks", &[("ids", list)]).await?;
            let mut got = models::parse_tracks(&v, &liked);
            // the API answers in any order: keep the playlist's
            got.sort_by_key(|t| chunk.iter().position(|i| *i == t.id));
            out.extend(got);
        }
        Ok(out)
    }

    pub async fn artist(&self, id: &str) -> CoreResult<ArtistPage> {
        let uid = raw_id(id);
        let (user_path, top_path, albums_path) = (format!("/users/{uid}"), format!("/users/{uid}/toptracks"), format!("/users/{uid}/albums"));
        let limit = [("limit", "20".to_string())];
        let (user, top, albums) = tokio::join!(self.get(&user_path, &[]), self.get(&top_path, &limit), self.get(&albums_path, &limit));
        models::artist_page(&user?, &top?, &albums.unwrap_or(Value::Null), &self.liked())
    }

    pub async fn playlists(&self) -> CoreResult<Vec<Playlist>> {
        let me = self.account().await?;
        let v = self.get(&format!("/users/{}/playlists_without_albums", me.uid), &[("limit", "50".to_string())]).await?;
        Ok(models::parse_playlists(&v))
    }

    /// A playlist's or album's tracks, in order.
    pub async fn playlist_tracks(&self, id: &str) -> CoreResult<Vec<Track>> {
        let p = self.get(&format!("/playlists/{}", raw_id(id)), &[]).await?;
        self.tracks(&models::playlist_track_ids(&p)).await
    }

    /// An album or playlist page: its header and its tracks in order.
    pub async fn album(&self, id: &str) -> CoreResult<AlbumPage> {
        let p = self.get(&format!("/playlists/{}", raw_id(id)), &[]).await?;
        let tracks = self.tracks(&models::playlist_track_ids(&p)).await?;
        let user = p.get("user");
        Ok(AlbumPage {
            album: Album {
                id: id.to_string(),
                title: p.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
                year: p.get("release_date").or_else(|| p.get("display_date")).and_then(Value::as_str).and_then(|d| d.get(..4)).and_then(|y| y.parse().ok()),
                cover_url: p.get("artwork_url").and_then(Value::as_str).map(models::artwork).or_else(|| tracks.first().and_then(|t| t.cover_url.clone())),
                track_count: Some(tracks.len() as u32),
                kind: p.get("is_album").and_then(Value::as_bool).map(|a| if a { "album" } else { "playlist" }.to_string()),
            },
            artists: user.and_then(|u| u.get("username")).and_then(Value::as_str).map(str::to_string).into_iter().collect(),
            artist_ids: user.and_then(|u| u.get("id")).and_then(models::sc_id).into_iter().collect(),
            tracks,
        })
    }

    pub async fn create_playlist(&self, title: &str) -> CoreResult<Playlist> {
        let body = json!({ "playlist": { "title": title, "sharing": "private", "tracks": [] } });
        let v = self.call(Method::POST, "/playlists", &[], Some(body)).await?;
        models::playlist_from(&v).ok_or_else(|| CoreError::Api("soundcloud: playlist".into()))
    }

    pub async fn delete_playlist(&self, id: &str) -> CoreResult<()> {
        self.call(Method::DELETE, &format!("/playlists/{}", raw_id(id)), &[], None).await?;
        Ok(())
    }

    /// Appends a track: the API replaces the whole list, so read it first.
    pub async fn add_to_playlist(&self, id: &str, track_id: &str) -> CoreResult<()> {
        let path = format!("/playlists/{}", raw_id(id));
        let p = self.get(&path, &[]).await?;
        let mut ids: Vec<u64> = models::playlist_track_ids(&p).iter().filter_map(|i| raw_id(i).parse().ok()).collect();
        ids.push(raw_id(track_id).parse().map_err(|_| CoreError::Api("soundcloud: track id".into()))?);
        self.call(Method::PUT, &path, &[], Some(json!({ "playlist": { "tracks": ids } }))).await?;
        Ok(())
    }

    /// Where the sound is: the track's AAC HLS playlist, resolved into its pieces.
    pub async fn stream_info(&self, id: &str) -> CoreResult<StreamInfo> {
        let t = self.get(&format!("/tracks/{}", raw_id(id)), &[]).await?;
        let tc = models::pick_transcoding(&t).ok_or_else(|| CoreError::Api("soundcloud: no playable stream".into()))?;
        let url = tc.get("url").and_then(Value::as_str).ok_or_else(|| CoreError::Api("soundcloud: stream url".into()))?;
        let auth = t.get("track_authorization").and_then(Value::as_str).unwrap_or("").to_string();
        let resolved = self.get(url, &[("track_authorization", auth)]).await?;
        let m3u8_url = resolved.get("url").and_then(Value::as_str).ok_or_else(|| CoreError::Api("soundcloud: playlist url".into()))?;
        let m3u8 = self.http.get(m3u8_url).send().await?.text().await?;
        let parts = models::hls_parts(&m3u8)?;
        let bitrate = if tc.get("preset").and_then(Value::as_str) == Some("aac_160k") { 160 } else { 96 };
        Ok(StreamInfo { url: m3u8_url.to_string(), key: None, codec: "aac-mp4".into(), bitrate, parts: Some(parts) })
    }
}
