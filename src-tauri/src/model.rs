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
    pub duration_ms: u64,
    pub cover_url: Option<String>,
    pub accent_color: Option<String>,
    pub params: Option<TrackParams>,
    pub loudness_lufs: Option<f64>,
    pub liked: bool,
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
}
