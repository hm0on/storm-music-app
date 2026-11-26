//! A music source. Everything outside `yandex/` talks to music through this trait, so other
//! services can be added later without touching the stream server or the commands.
use std::collections::HashSet;
use std::sync::{Arc, RwLock};

use async_trait::async_trait;

use crate::error::CoreResult;
use crate::model::{Account, AlbumPage, ArtistPage, Playlist, SearchResult, StreamInfo, Track, WaveBatch, WaveEvent, WaveSettings};
use crate::yandex::client::YandexClient;

pub const DEFAULT_WAVE: &str = "user:onyourwave";

#[async_trait]
pub trait Source: Send + Sync {
    async fn account(&self) -> CoreResult<Account>;
    async fn wave_new(&self, seeds: Option<Vec<String>>) -> CoreResult<WaveBatch>;
    async fn wave_tracks(&self, session: &str, queue: &[String]) -> CoreResult<WaveBatch>;
    async fn feedback(&self, e: WaveEvent) -> CoreResult<()>;
    async fn likes(&self) -> CoreResult<Vec<Track>>;
    async fn set_liked(&self, id: &str, on: bool) -> CoreResult<()>;
    async fn search(&self, q: &str) -> CoreResult<SearchResult>;
    async fn artist(&self, id: &str) -> CoreResult<ArtistPage>;
    async fn dislike(&self, id: &str) -> CoreResult<()>;
    async fn playlists(&self) -> CoreResult<Vec<Playlist>>;
    async fn playlist_tracks(&self, kind: &str) -> CoreResult<Vec<Track>>;
    async fn create_playlist(&self, title: &str) -> CoreResult<Playlist>;
    async fn delete_playlist(&self, kind: &str) -> CoreResult<()>;
    async fn add_to_playlist(&self, kind: &str, track_id: &str, album_id: &str) -> CoreResult<()>;
    async fn album(&self, id: &str) -> CoreResult<AlbumPage>;
    async fn lyrics(&self, id: &str) -> CoreResult<Option<String>>;
    async fn wave_settings(&self) -> CoreResult<WaveSettings>;
    async fn album_tracks(&self, id: &str) -> CoreResult<Vec<Track>>;
    async fn stream_info(&self, id: &str, quality: &str, codecs: &[String]) -> CoreResult<StreamInfo>;
}

pub struct YandexSource {
    client: Arc<YandexClient>,
    account: tokio::sync::Mutex<Option<Account>>,
    /// Plain track ids the user has liked, so search and wave results can show the heart.
    liked: RwLock<HashSet<String>>,
}

impl YandexSource {
    pub fn new(client: Arc<YandexClient>) -> Self {
        Self { client, account: Default::default(), liked: Default::default() }
    }

    pub async fn forget(&self) {
        *self.account.lock().await = None;
        self.liked.write().unwrap().clear();
    }

    async fn uid(&self) -> CoreResult<u64> {
        Ok(self.account().await?.uid)
    }

    fn liked(&self) -> HashSet<String> {
        self.liked.read().unwrap().clone()
    }
}

#[async_trait]
impl Source for YandexSource {
    async fn account(&self) -> CoreResult<Account> {
        let mut cached = self.account.lock().await;
        if let Some(a) = cached.as_ref() {
            return Ok(a.clone());
        }
        let a = self.client.account().await?;
        *cached = Some(a.clone());
        Ok(a)
    }

    async fn wave_new(&self, seeds: Option<Vec<String>>) -> CoreResult<WaveBatch> {
        let seeds = seeds.filter(|s| !s.is_empty()).unwrap_or_else(|| vec![DEFAULT_WAVE.to_string()]);
        self.client.wave_new(&seeds, &self.liked()).await
    }

    async fn wave_tracks(&self, session: &str, queue: &[String]) -> CoreResult<WaveBatch> {
        self.client.wave_tracks(session, queue, &self.liked()).await
    }

    async fn feedback(&self, e: WaveEvent) -> CoreResult<()> {
        self.client.wave_feedback(&e).await
    }

    async fn likes(&self) -> CoreResult<Vec<Track>> {
        let ids = self.client.likes_ids(self.uid().await?).await?;
        let plain: HashSet<String> = ids.iter().map(|id| id.split(':').next().unwrap_or(id).to_string()).collect();
        *self.liked.write().unwrap() = plain.clone();
        self.client.tracks(&ids, &plain).await
    }

    async fn set_liked(&self, id: &str, on: bool) -> CoreResult<()> {
        self.client.set_liked(self.uid().await?, id, on).await?;
        let mut liked = self.liked.write().unwrap();
        if on {
            liked.insert(id.to_string());
        } else {
            liked.remove(id);
        }
        Ok(())
    }

    async fn search(&self, q: &str) -> CoreResult<SearchResult> {
        self.client.search(q, &self.liked()).await
    }

    async fn artist(&self, id: &str) -> CoreResult<ArtistPage> {
        self.client.artist_page(id, &self.liked()).await
    }

    async fn dislike(&self, id: &str) -> CoreResult<()> {
        self.client.dislike(self.uid().await?, id).await
    }

    async fn wave_settings(&self) -> CoreResult<WaveSettings> {
        self.client.wave_settings().await
    }

    async fn lyrics(&self, id: &str) -> CoreResult<Option<String>> {
        self.client.lyrics(id).await
    }

    async fn playlists(&self) -> CoreResult<Vec<Playlist>> {
        self.client.playlists(self.uid().await?).await
    }

    async fn playlist_tracks(&self, kind: &str) -> CoreResult<Vec<Track>> {
        self.client.playlist_tracks(self.uid().await?, kind, &self.liked()).await
    }

    async fn create_playlist(&self, title: &str) -> CoreResult<Playlist> {
        self.client.create_playlist(self.uid().await?, title).await
    }

    async fn delete_playlist(&self, kind: &str) -> CoreResult<()> {
        self.client.delete_playlist(self.uid().await?, kind).await
    }

    async fn add_to_playlist(&self, kind: &str, track_id: &str, album_id: &str) -> CoreResult<()> {
        self.client.add_to_playlist(self.uid().await?, kind, track_id, album_id).await
    }

    async fn album(&self, id: &str) -> CoreResult<AlbumPage> {
        self.client.album_page(id, &self.liked()).await
    }

    async fn album_tracks(&self, id: &str) -> CoreResult<Vec<Track>> {
        self.client.album_tracks(id, &self.liked()).await
    }

    async fn stream_info(&self, id: &str, quality: &str, codecs: &[String]) -> CoreResult<StreamInfo> {
        let codecs: Vec<&str> = codecs.iter().map(String::as_str).collect();
        self.client.file_info(id, quality, &codecs).await
    }
}
