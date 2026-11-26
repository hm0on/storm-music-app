//! Source-independent data shared with the UI (mirrors `src/player/types.ts`).
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrackParams {
    pub bpm: f64,
    pub energy: f64,
    pub hue: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub album_id: Option<String>,
    pub title: String,
    pub artists: Vec<String>,
    pub artist_ids: Vec<String>,
    pub duration_ms: u64,
    pub cover_url: Option<String>,
    pub accent_color: Option<String>,
    pub params: Option<TrackParams>,
    pub loudness_lufs: Option<f64>,
    pub liked: bool,
    /// Where the sound really starts and where it fades out, for DJ-style mixing.
    pub fade: Option<Fade>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Fade {
    pub in_start: f64,
    pub in_stop: f64,
    pub out_start: f64,
    pub out_stop: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Artist {
    pub id: String,
    pub name: String,
    pub cover_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WaveBatch {
    pub session_id: String,
    pub batch_id: String,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub tracks: Vec<Track>,
    pub artists: Vec<Artist>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WaveEvent {
    pub kind: String,
    pub session_id: String,
    pub batch_id: String,
    pub track_id: Option<String>,
    pub played_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub uid: u64,
    pub login: String,
    pub has_plus: bool,
}

/// Where to fetch a track's audio from; `key` is set for encrypted (`encraw`) files.
#[derive(Debug, Clone)]
pub struct StreamInfo {
    pub url: String,
    pub key: Option<String>,
    pub codec: String,
    pub bitrate: u32,
    /// A track delivered in pieces (HLS: the init segment, then the media segments): the
    /// stream server joins them into one file. `url` is then only informative.
    pub parts: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Album {
    pub id: String,
    pub title: String,
    pub year: Option<u32>,
    pub cover_url: Option<String>,
    pub track_count: Option<u32>,
    /// "single", "compilation", … — None for a regular album.
    pub kind: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistPage {
    pub artist: Artist,
    pub genres: Vec<String>,
    /// Listeners over the last month.
    pub listeners: Option<u64>,
    pub likes: Option<u64>,
    pub popular: Vec<Track>,
    pub albums: Vec<Album>,
    pub similar: Vec<Artist>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WaveOption {
    /// Seed passed to `rotor/session/new`, e.g. `settingMoodEnergy:calm` or `activity:workout`.
    pub seed: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WaveGroup {
    pub key: String,
    pub name: String,
    pub options: Vec<WaveOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WaveSettings {
    pub activities: Vec<WaveOption>,
    pub groups: Vec<WaveGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub kind: String,
    pub title: String,
    pub track_count: Option<u32>,
    pub cover_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumPage {
    pub album: Album,
    pub artists: Vec<String>,
    pub artist_ids: Vec<String>,
    pub tracks: Vec<Track>,
}
