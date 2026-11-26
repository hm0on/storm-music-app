//! Parsing Yandex Music API responses into the shared model.
use std::collections::HashSet;

use serde_json::Value;

use crate::error::{CoreError, CoreResult};
use crate::model::{Account, Album, AlbumPage, Artist, ArtistPage, Fade, Playlist, SearchResult, StreamInfo, Track, TrackParams, WaveBatch, WaveGroup, WaveOption, WaveSettings};

const COVER_SIZE: &str = "400x400";

fn bad(what: &str) -> CoreError {
    CoreError::Api(format!("unexpected response: {what}"))
}

fn result(v: &Value) -> CoreResult<&Value> {
    v.get("result").ok_or_else(|| bad("no result"))
}

/// Ids come as strings or numbers depending on the endpoint.
fn id_of(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

pub fn cover_url(uri: &str) -> String {
    format!("https://{}", uri.replace("%%", COVER_SIZE))
}

/// One track object. Unavailable tracks (region locks, removed releases) are dropped.
pub fn track_from(v: &Value, liked: &HashSet<String>) -> Option<Track> {
    if v.get("available").and_then(Value::as_bool) == Some(false) {
        return None;
    }
    let id = id_of(v.get("id")?)?;
    let mut title = v.get("title")?.as_str()?.to_string();
    if let Some(version) = v.get("version").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        title = format!("{title} ({version})");
    }
    let (artists, artist_ids): (Vec<String>, Vec<String>) = v.get("artists").and_then(Value::as_array).map(|a| {
        a.iter().filter_map(|x| Some((x.get("name")?.as_str()?.to_string(), id_of(x.get("id")?)?))).unzip()
    }).unwrap_or_default();
    let album_id = v.get("albums").and_then(Value::as_array).and_then(|a| a.first()).and_then(|a| a.get("id")).and_then(id_of);
    Some(Track {
        liked: liked.contains(&id),
        id,
        album_id,
        title,
        artists,
        artist_ids,
        duration_ms: v.get("durationMs").and_then(Value::as_u64).unwrap_or(0),
        cover_url: v.get("coverUri").and_then(Value::as_str).map(cover_url),
        accent_color: v.pointer("/derivedColors/accent").and_then(Value::as_str).map(str::to_string),
        params: None,
        loudness_lufs: v.pointer("/r128/i").and_then(Value::as_f64),
        fade: v.get("fade").and_then(|f| Some(Fade {
            in_start: f.get("inStart")?.as_f64()?,
            in_stop: f.get("inStop")?.as_f64()?,
            out_start: f.get("outStart")?.as_f64()?,
            out_stop: f.get("outStop")?.as_f64()?,
        })),
    })
}

fn params_from(v: &Value) -> Option<TrackParams> {
    Some(TrackParams {
        bpm: v.get("bpm")?.as_f64()?,
        energy: v.get("energy")?.as_f64()?,
        hue: v.get("hue")?.as_f64()?,
    })
}

/// `rotor/session/new` and `rotor/session/{id}/tracks` (the latter has no session id).
pub fn parse_wave_batch(v: &Value, liked: &HashSet<String>) -> CoreResult<WaveBatch> {
    let r = result(v)?;
    let tracks = r.get("sequence").and_then(Value::as_array).ok_or_else(|| bad("no sequence"))?
        .iter()
        .filter_map(|item| {
            let mut t = track_from(item.get("track")?, liked)?;
            t.params = item.get("trackParameters").and_then(params_from);
            t.liked = t.liked || item.get("liked").and_then(Value::as_bool).unwrap_or(false);
            Some(t)
        })
        .collect();
    Ok(WaveBatch {
        session_id: r.get("radioSessionId").and_then(Value::as_str).unwrap_or_default().to_string(),
        batch_id: r.get("batchId").and_then(Value::as_str).unwrap_or_default().to_string(),
        tracks,
    })
}

/// `POST /tracks`.
pub fn parse_tracks(v: &Value, liked: &HashSet<String>) -> CoreResult<Vec<Track>> {
    Ok(result(v)?.as_array().ok_or_else(|| bad("tracks is not a list"))?.iter().filter_map(|t| track_from(t, liked)).collect())
}

/// `users/{uid}/likes/tracks` → `id:albumId` strings, newest first.
pub fn parse_likes_ids(v: &Value) -> CoreResult<Vec<String>> {
    let list = result(v)?.pointer("/library/tracks").and_then(Value::as_array).ok_or_else(|| bad("no library"))?;
    Ok(list.iter().filter_map(|t| {
        let id = id_of(t.get("id")?)?;
        Some(match t.get("albumId").and_then(id_of) {
            Some(album) => format!("{id}:{album}"),
            None => id,
        })
    }).collect())
}

pub fn parse_search(v: &Value, liked: &HashSet<String>) -> CoreResult<SearchResult> {
    let r = result(v)?;
    let tracks = r.pointer("/tracks/results").and_then(Value::as_array).map(|a| a.iter().filter_map(|t| track_from(t, liked)).collect()).unwrap_or_default();
    let artists = r.pointer("/artists/results").and_then(Value::as_array).map(|a| a.iter().filter_map(artist_from).collect()).unwrap_or_default();
    Ok(SearchResult { tracks, artists })
}

fn artist_from(x: &Value) -> Option<Artist> {
    Some(Artist {
        id: id_of(x.get("id")?)?,
        name: x.get("name")?.as_str()?.to_string(),
        cover_url: x.pointer("/cover/uri").and_then(Value::as_str).map(cover_url),
    })
}

fn album_from(x: &Value) -> Option<Album> {
    if x.get("available").and_then(Value::as_bool) == Some(false) {
        return None;
    }
    Some(Album {
        id: id_of(x.get("id")?)?,
        title: x.get("title")?.as_str()?.to_string(),
        year: x.get("year").and_then(Value::as_u64).map(|y| y as u32),
        cover_url: x.get("coverUri").and_then(Value::as_str).map(cover_url),
        track_count: x.get("trackCount").and_then(Value::as_u64).map(|n| n as u32),
        kind: x.get("type").and_then(Value::as_str).map(str::to_string),
    })
}

/// `artists/{id}/brief-info`: header, popular tracks, own albums, similar artists.
pub fn parse_artist_page(v: &Value, liked: &HashSet<String>) -> CoreResult<ArtistPage> {
    let r = result(v)?;
    let list = |key: &str| r.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(ArtistPage {
        artist: artist_from(r.get("artist").ok_or_else(|| bad("no artist"))?).ok_or_else(|| bad("artist"))?,
        genres: r.pointer("/artist/genres").and_then(Value::as_array)
            .map(|g| g.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default(),
        listeners: r.pointer("/stats/lastMonthListeners").and_then(Value::as_u64),
        likes: r.pointer("/artist/likesCount").and_then(Value::as_u64),
        popular: list("popularTracks").iter().filter_map(|t| track_from(t, liked)).collect(),
        albums: list("albums").iter().filter_map(album_from).collect(),
        similar: list("similarArtists").iter().filter_map(artist_from).collect(),
    })
}

/// `albums/{id}/with-tracks`: every volume (disc), in order.
pub fn parse_album_tracks(v: &Value, liked: &HashSet<String>) -> CoreResult<Vec<Track>> {
    let volumes = result(v)?.get("volumes").and_then(Value::as_array).ok_or_else(|| bad("no volumes"))?;
    Ok(volumes.iter().filter_map(Value::as_array).flatten().filter_map(|t| track_from(t, liked)).collect())
}

/// `rotor/wave/settings`: activities ("Работаю", …) and option groups (character, mood, language).
pub fn parse_wave_settings(v: &Value) -> CoreResult<WaveSettings> {
    let r = result(v)?;
    let activities = r.get("blocks").and_then(Value::as_array).into_iter().flatten()
        .filter(|b| b.get("type").and_then(Value::as_str) == Some("contexts"))
        .filter_map(|b| b.get("items").and_then(Value::as_array)).flatten()
        .filter_map(|it| Some(WaveOption {
            seed: format!("{}:{}", it.pointer("/id/type")?.as_str()?, it.pointer("/id/tag")?.as_str()?),
            name: it.get("name")?.as_str()?.to_string(),
        }))
        .collect();
    // keep Yandex's order: character, mood, language
    let restrictions = r.get("settingRestrictions").and_then(Value::as_object).ok_or_else(|| bad("no settingRestrictions"))?;
    let groups = ["diversity", "moodEnergy", "language"].iter().filter_map(|key| {
        let g = restrictions.get(*key)?;
        Some(WaveGroup {
            key: key.to_string(),
            name: g.get("name")?.as_str()?.to_string(),
            // the "any" value is what no choice already means: leave it out
            options: g.get("possibleValues")?.as_array()?.iter()
                .filter(|o| !o.get("unspecified").and_then(Value::as_bool).unwrap_or(false))
                .filter_map(|o| Some(WaveOption {
                seed: o.get("serializedSeed")?.as_str()?.to_string(),
                name: o.get("name")?.as_str()?.to_string(),
            })).collect(),
        })
    }).collect();
    Ok(WaveSettings { activities, groups })
}

/// `tracks/{id}/lyrics`: where the LRC text can be downloaded.
pub fn parse_lyrics_url(v: &Value) -> CoreResult<String> {
    result(v)?.get("downloadUrl").and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad("no downloadUrl"))
}

/// `users/{uid}/playlists/list`.
pub fn parse_playlists(v: &Value) -> CoreResult<Vec<Playlist>> {
    Ok(result(v)?.as_array().ok_or_else(|| bad("playlists"))?.iter().filter_map(playlist_from).collect())
}

fn playlist_from(p: &Value) -> Option<Playlist> {
    Some(Playlist {
        kind: id_of(p.get("kind")?)?,
        title: p.get("title")?.as_str()?.to_string(),
        track_count: p.get("trackCount").and_then(Value::as_u64).map(|n| n as u32),
        cover_url: p.pointer("/cover/uri").or_else(|| p.pointer("/cover/itemsUri/0")).and_then(Value::as_str).map(cover_url),
    })
}

/// One playlist object, e.g. the answer to `playlists/create`.
pub fn parse_playlist(v: &Value) -> CoreResult<Playlist> {
    playlist_from(result(v)?).ok_or_else(|| bad("playlist"))
}

/// A playlist's revision (every change must name the one it applies to) and its length.
pub fn parse_playlist_revision(v: &Value) -> CoreResult<(u64, u64)> {
    let r = result(v)?;
    let revision = r.get("revision").and_then(Value::as_u64).ok_or_else(|| bad("no revision"))?;
    Ok((revision, r.get("trackCount").and_then(Value::as_u64).unwrap_or(0)))
}

/// `users/{uid}/playlists/{kind}`: tracks are wrapped as `{ id, track }` items.
pub fn parse_playlist_tracks(v: &Value, liked: &HashSet<String>) -> CoreResult<Vec<Track>> {
    let items = result(v)?.get("tracks").and_then(Value::as_array).ok_or_else(|| bad("no tracks"))?;
    Ok(items.iter().filter_map(|it| track_from(it.get("track")?, liked)).collect())
}

/// `albums/{id}/with-tracks`: header and tracks.
pub fn parse_album_page(v: &Value, liked: &HashSet<String>) -> CoreResult<AlbumPage> {
    let r = result(v)?;
    let (artists, artist_ids) = r.get("artists").and_then(Value::as_array).map(|a| {
        a.iter().filter_map(|x| Some((x.get("name")?.as_str()?.to_string(), id_of(x.get("id")?)?))).unzip()
    }).unwrap_or_default();
    Ok(AlbumPage {
        album: album_from(r).ok_or_else(|| bad("album"))?,
        artists,
        artist_ids,
        tracks: parse_album_tracks(v, liked)?,
    })
}

pub fn parse_file_info(v: &Value) -> CoreResult<StreamInfo> {
    let d = result(v)?.get("downloadInfo").ok_or_else(|| bad("no downloadInfo"))?;
    Ok(StreamInfo {
        url: d.get("url").and_then(Value::as_str).ok_or_else(|| bad("no url"))?.to_string(),
        key: d.get("key").and_then(Value::as_str).filter(|k| !k.is_empty()).map(str::to_string),
        codec: d.get("codec").and_then(Value::as_str).unwrap_or("mp3").to_string(),
        bitrate: d.get("bitrate").and_then(Value::as_u64).unwrap_or(0) as u32,
        parts: None,
    })
}

pub fn parse_account(v: &Value) -> CoreResult<Account> {
    let r = result(v)?;
    Ok(Account {
        uid: r.pointer("/account/uid").and_then(Value::as_u64).ok_or_else(|| bad("no uid"))?,
        login: r.pointer("/account/login").and_then(Value::as_str).unwrap_or_default().to_string(),
        has_plus: r.pointer("/plus/hasPlus").and_then(Value::as_bool).unwrap_or(false),
    })
}
