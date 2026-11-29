//! SoundCloud (`api-v2.soundcloud.com`) JSON → the app's own types. Ids are prefixed with
//! `sc:` so they never clash with Yandex ids and the rest of the app can tell the source.
use std::collections::HashSet;

use serde_json::Value;

use crate::error::{CoreError, CoreResult};
use crate::model::{Album, Artist, ArtistPage, Playlist, Track};

pub const PREFIX: &str = "sc:";

pub fn sc_id(raw: &Value) -> Option<String> {
    match raw {
        Value::Number(n) => Some(format!("{PREFIX}{n}")),
        Value::String(s) if !s.is_empty() => Some(format!("{PREFIX}{s}")),
        _ => None,
    }
}

/// The SoundCloud id behind an app id (`sc:123` → `123`).
pub fn raw_id(id: &str) -> &str {
    id.strip_prefix(PREFIX).unwrap_or(id)
}

fn bad(what: &str) -> CoreError {
    CoreError::Api(format!("soundcloud: {what}"))
}

/// Artwork in a size fit for the big cover (SoundCloud hands out `-large` = 100 px).
pub fn artwork(url: &str) -> String {
    url.replace("-large.", "-t500x500.")
}

/// The stream we play: AAC in HLS, best first. Snippets (30 s previews) do not count.
pub fn pick_transcoding(track: &Value) -> Option<&Value> {
    let all = track.pointer("/media/transcodings")?.as_array()?;
    let usable = |preset: &str| {
        all.iter().find(|t| {
            t.get("preset").and_then(Value::as_str) == Some(preset)
                && t.pointer("/format/protocol").and_then(Value::as_str) == Some("hls")
                && t.get("snipped").and_then(Value::as_bool) != Some(true)
        })
    };
    usable("aac_160k").or_else(|| usable("aac_96k"))
}

/// One track object; None for stubs (only an id), region locks, previews and anything we cannot play.
pub fn track_from(v: &Value, liked: &HashSet<String>) -> Option<Track> {
    if v.get("kind").and_then(Value::as_str) != Some("track") {
        return None;
    }
    let policy = v.get("policy").and_then(Value::as_str).unwrap_or("ALLOW");
    if !matches!(policy, "ALLOW" | "MONETIZE") || v.get("streamable").and_then(Value::as_bool) == Some(false) {
        return None;
    }
    pick_transcoding(v)?;
    let id = sc_id(v.get("id")?)?;
    let user = v.get("user");
    let name = user.and_then(|u| u.get("username")).and_then(Value::as_str).unwrap_or("").to_string();
    let cover = v
        .get("artwork_url")
        .and_then(Value::as_str)
        .or_else(|| user.and_then(|u| u.get("avatar_url")).and_then(Value::as_str))
        .map(artwork);
    Some(Track {
        liked: liked.contains(&id),
        id,
        album_id: None,
        title: v.get("title")?.as_str()?.to_string(),
        artists: vec![name],
        artist_ids: user.and_then(|u| u.get("id")).and_then(sc_id).into_iter().collect(),
        duration_ms: v.get("duration").and_then(Value::as_u64).unwrap_or(0),
        cover_url: cover,
        accent_color: None,
        params: None,
        loudness_lufs: None,
        fade: None,
    })
}

/// `{ collection: [track…] }` (search, related, top tracks) or a bare `[track…]` (`/tracks?ids=`).
pub fn parse_tracks(v: &Value, liked: &HashSet<String>) -> Vec<Track> {
    let items = v.get("collection").and_then(Value::as_array).or_else(|| v.as_array());
    items.into_iter().flatten().filter_map(|t| track_from(t.get("track").unwrap_or(t), liked)).collect()
}

/// `users/{id}/track_likes`: liked tracks, newest first, plus their ids for the like flags.
pub fn parse_likes(v: &Value) -> (Vec<Track>, HashSet<String>) {
    let ids: HashSet<String> = v
        .get("collection")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|it| it.pointer("/track/id").and_then(sc_id))
        .collect();
    (parse_tracks(v, &ids), ids)
}

pub fn artist_from(u: &Value) -> Option<Artist> {
    Some(Artist {
        id: sc_id(u.get("id")?)?,
        name: u.get("username")?.as_str()?.to_string(),
        cover_url: u.get("avatar_url").and_then(Value::as_str).map(artwork),
    })
}

pub fn parse_artists(v: &Value) -> Vec<Artist> {
    v.get("collection").and_then(Value::as_array).into_iter().flatten().filter_map(artist_from).collect()
}

/// A playlist or album ("set"): its id is `sc:<id>`.
pub fn playlist_from(p: &Value) -> Option<Playlist> {
    let cover = p
        .get("artwork_url")
        .and_then(Value::as_str)
        .or_else(|| p.pointer("/tracks/0/artwork_url").and_then(Value::as_str))
        .map(artwork);
    Some(Playlist {
        kind: sc_id(p.get("id")?)?,
        title: p.get("title")?.as_str()?.to_string(),
        track_count: p.get("track_count").and_then(Value::as_u64).map(|n| n as u32),
        cover_url: cover,
    })
}

pub fn parse_playlists(v: &Value) -> Vec<Playlist> {
    v.get("collection").and_then(Value::as_array).into_iter().flatten().filter_map(playlist_from).collect()
}

/// The tracks of a playlist: full objects for the first few, bare ids for the rest.
pub fn playlist_track_ids(p: &Value) -> Vec<String> {
    p.get("tracks").and_then(Value::as_array).into_iter().flatten().filter_map(|t| t.get("id").and_then(sc_id)).collect()
}

/// The artist page: the user, their most played tracks, and their albums.
pub fn artist_page(user: &Value, top: &Value, albums: &Value, liked: &HashSet<String>) -> CoreResult<ArtistPage> {
    let artist = artist_from(user).ok_or_else(|| bad("user"))?;
    let albums = albums
        .get("collection")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|a| {
            Some(Album {
                id: sc_id(a.get("id")?)?,
                title: a.get("title")?.as_str()?.to_string(),
                year: a
                    .get("release_date")
                    .or_else(|| a.get("display_date"))
                    .and_then(Value::as_str)
                    .and_then(|d| d.get(..4))
                    .and_then(|y| y.parse().ok()),
                cover_url: a.get("artwork_url").and_then(Value::as_str).map(artwork),
                track_count: a.get("track_count").and_then(Value::as_u64).map(|n| n as u32),
                kind: Some("album".into()),
            })
        })
        .collect();
    Ok(ArtistPage {
        artist,
        genres: Vec::new(),
        listeners: user.get("followers_count").and_then(Value::as_u64),
        likes: None,
        popular: parse_tracks(top, liked),
        albums,
        similar: Vec::new(),
    })
}

/// An HLS media playlist → the init segment (if any) followed by the media segments.
pub fn hls_parts(m3u8: &str) -> CoreResult<Vec<String>> {
    if !m3u8.starts_with("#EXTM3U") {
        return Err(bad("not a playlist"));
    }
    if m3u8.contains("#EXT-X-KEY") && !m3u8.contains("METHOD=NONE") {
        return Err(bad("encrypted stream"));
    }
    let mut parts = Vec::new();
    for line in m3u8.lines().map(str::trim) {
        if let Some(rest) = line.strip_prefix("#EXT-X-MAP:") {
            let uri = rest.split("URI=\"").nth(1).and_then(|r| r.split('"').next()).ok_or_else(|| bad("map"))?;
            parts.push(uri.to_string());
        } else if !line.is_empty() && !line.starts_with('#') {
            parts.push(line.to_string());
        }
    }
    if parts.len() < 2 {
        return Err(bad("empty playlist"));
    }
    Ok(parts)
}

/// The web client's id, found in one of soundcloud.com's scripts.
pub fn find_client_id(script: &str) -> Option<String> {
    let at = script.find("client_id:\"").map(|i| i + 11).or_else(|| script.find("client_id=\"").map(|i| i + 11))?;
    let id: String = script[at..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
    (id.len() == 32).then_some(id)
}

/// The website's build number (`window.__sc_version = "…"`), which its API calls carry.
pub fn find_app_version(html: &str) -> Option<String> {
    let at = html.find("__sc_version")?;
    let rest = &html[at..];
    let start = rest.find('"')? + 1;
    let v: String = rest[start..].chars().take_while(|c| c.is_ascii_digit()).collect();
    (!v.is_empty()).then_some(v)
}

/// An answer from SoundCloud's bot guard (DataDome) rather than from SoundCloud.
pub fn is_guard_block(body: &str) -> bool {
    body.contains("captcha-delivery.com") || body.contains("\"dd\":")
}

/// The script URLs of soundcloud.com, last first (the id lives in one of the later bundles).
pub fn script_urls(html: &str) -> Vec<String> {
    let mut urls: Vec<String> = html
        .split("src=\"")
        .skip(1)
        .filter_map(|s| s.split('"').next())
        .filter(|u| u.contains("/assets/") && u.ends_with(".js"))
        .map(str::to_string)
        .collect();
    urls.reverse();
    urls
}
