use std::sync::Arc;

use axum::{http::StatusCode, routing::any, Router};
use storm_lib::error::CoreError;
use storm_lib::yandex::auth::{parse_token_response, AuthPoll};
use storm_lib::yandex::client::YandexClient;
use storm_lib::yandex::models::{parse_file_info, parse_likes_ids, parse_search, parse_tracks, parse_wave_batch};

fn fixture(name: &str) -> serde_json::Value {
    let path = format!("{}/tests/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn wave_session_has_playable_tracks() {
    let batch = parse_wave_batch(&fixture("rotor_session_new"), &Default::default()).unwrap();
    assert!(!batch.session_id.is_empty());
    assert!(!batch.batch_id.is_empty());
    assert!(!batch.tracks.is_empty());
    for t in &batch.tracks {
        assert!(t.duration_ms > 0, "{}", t.id);
        assert!(t.cover_url.as_deref().unwrap_or("https://").starts_with("https://"));
        assert!(!t.artists.is_empty());
    }
}

#[test]
fn wave_keeps_placeholder_params_for_the_ui_to_judge() {
    let batch = parse_wave_batch(&fixture("rotor_session_new"), &Default::default()).unwrap();
    assert!(batch.tracks.iter().all(|t| t.params.is_some()));
}

#[test]
fn wave_tracks_response_parses_without_session_id() {
    let batch = parse_wave_batch(&fixture("rotor_session_tracks"), &Default::default()).unwrap();
    assert!(!batch.tracks.is_empty());
}

#[test]
fn tracks_carry_loudness_and_album() {
    let tracks = parse_tracks(&fixture("tracks"), &Default::default()).unwrap();
    assert_eq!(tracks.len(), 5);
    assert!(tracks.iter().all(|t| t.album_id.is_some()));
    assert!(tracks.iter().any(|t| t.loudness_lufs.is_some()));
}

#[test]
fn likes_ids_include_album() {
    let ids = parse_likes_ids(&fixture("likes_tracks")).unwrap();
    assert_eq!(ids.len(), 5);
    assert!(ids.iter().all(|id| id.contains(':')));
}

#[test]
fn search_has_tracks_and_artists() {
    let r = parse_search(&fixture("search"), &Default::default()).unwrap();
    assert!(!r.tracks.is_empty());
    assert_eq!(r.artists[0].name, "Lovi");
    assert!(r.artists[0].cover_url.as_deref().unwrap().starts_with("https://"));
}

#[test]
fn file_info_has_codec_and_key() {
    let info = parse_file_info(&fixture("get_file_info")).unwrap();
    assert_eq!(info.codec, "flac-mp4");
    assert_eq!(info.key.as_deref(), Some("000102030405060708090a0b0c0d0e0f"));
    assert_eq!(info.url, "https://example.invalid/track");
}

#[test]
fn device_token_pending_and_done() {
    let pending = serde_json::json!({ "error": "authorization_pending", "error_description": "User has not yet authorized" });
    assert!(matches!(parse_token_response(&pending), Ok(AuthPoll::Pending)));
    let expired = serde_json::json!({ "error": "expired_token" });
    assert!(matches!(parse_token_response(&expired), Ok(AuthPoll::Expired)));
    // what oauth.yandex.ru actually answers once the 5-minute code is gone
    let yandex_expired = serde_json::json!({ "error": "invalid_grant", "error_description": "Code has expired" });
    assert!(matches!(parse_token_response(&yandex_expired), Ok(AuthPoll::Expired)));
    let done = serde_json::json!({ "access_token": "abc", "expires_in": 31536000, "token_type": "bearer" });
    match parse_token_response(&done) {
        Ok(AuthPoll::Done(token)) => assert_eq!(token, "abc"),
        other => panic!("unexpected {other:?}"),
    }
}

#[tokio::test]
async fn http_401_becomes_unauthorized() {
    let app = Router::new().fallback(any(|| async { (StatusCode::UNAUTHORIZED, "{\"error\":{\"name\":\"session-expired\"}}") }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    let client = Arc::new(YandexClient::with_base(format!("http://{addr}"), Some("token".into())));
    let err = client.account().await.unwrap_err();
    assert!(matches!(err, CoreError::Unauthorized), "{err:?}");
}

#[test]
fn pending_code_is_reused_until_close_to_expiry() {
    use std::time::{Duration, Instant};
    use storm_lib::yandex::auth::{DeviceCode, PendingCode};
    let code = DeviceCode { device_code: "d".into(), user_code: "u".into(), verification_url: "v".into(), expires_in: 300, interval: 5 };
    let now = Instant::now();
    let pending = PendingCode { code, issued: now };
    assert!(pending.reusable(now + Duration::from_secs(10)));
    assert!(!pending.reusable(now + Duration::from_secs(290)));
}

#[test]
fn artist_page_has_header_popular_albums_and_similar() {
    use storm_lib::yandex::models::parse_artist_page;
    let page = parse_artist_page(&fixture("artist_brief_info"), &Default::default()).unwrap();
    assert_eq!(page.artist.name, "Lovi");
    assert!(page.artist.cover_url.as_deref().unwrap().starts_with("https://"));
    assert_eq!(page.listeners, Some(240618));
    assert_eq!(page.likes, Some(151));
    assert_eq!(page.genres, vec!["pop", "dance", "african"]);
    assert_eq!(page.popular.len(), 10);
    assert!(page.popular.iter().all(|t| !t.artist_ids.is_empty()));
    assert_eq!(page.albums.len(), 9);
    let a = &page.albums[0];
    assert_eq!(a.title, "will we be okay? (Slowed)");
    assert_eq!(a.year, Some(2026));
    assert!(a.cover_url.as_deref().unwrap().starts_with("https://"));
    assert_eq!(page.similar.len(), 10);
}

#[test]
fn album_tracks_flatten_volumes() {
    use storm_lib::yandex::models::parse_album_tracks;
    let tracks = parse_album_tracks(&fixture("album_with_tracks"), &Default::default()).unwrap();
    assert_eq!(tracks.len(), 2);
    assert!(tracks.iter().all(|t| t.album_id.is_some() && t.duration_ms > 0));
}

#[test]
fn tracks_carry_artist_ids() {
    let tracks = parse_tracks(&fixture("tracks"), &Default::default()).unwrap();
    assert!(tracks.iter().all(|t| t.artist_ids.len() == t.artists.len() && !t.artist_ids.is_empty()));
}

#[test]
fn wave_settings_list_activities_and_option_groups() {
    use storm_lib::yandex::models::parse_wave_settings;
    let s = parse_wave_settings(&fixture("wave_settings")).unwrap();
    assert_eq!(s.activities.len(), 5);
    assert_eq!(s.activities[0].seed, "activity:wake-up");
    assert_eq!(s.activities[0].name, "Просыпаюсь");
    let keys: Vec<_> = s.groups.iter().map(|g| g.key.as_str()).collect();
    assert_eq!(keys, vec!["diversity", "moodEnergy", "language"]);
    let mood = &s.groups[1];
    assert_eq!(mood.name, "Под настроение");
    assert!(mood.options.iter().any(|o| o.seed == "settingMoodEnergy:calm" && o.name == "Спокойное"));
    // "any" is what no choice already means, so it is not offered as an option
    assert!(s.groups.iter().all(|g| g.options.iter().all(|o| !o.seed.ends_with(":all") && !o.seed.ends_with(":any") && !o.seed.ends_with(":default"))));
}

#[test]
fn lyrics_response_points_at_the_lrc_file() {
    use storm_lib::yandex::models::parse_lyrics_url;
    assert_eq!(parse_lyrics_url(&fixture("track_lyrics")).unwrap(), "https://example.invalid/lyrics.lrc");
}

#[test]
fn playlists_list_with_covers() {
    use storm_lib::yandex::models::parse_playlists;
    let lists = parse_playlists(&fixture("playlists_list")).unwrap();
    assert_eq!(lists.len(), 3);
    assert_eq!(lists[0].title, "Дорога");
    assert_eq!(lists[0].kind, "1007");
    assert_eq!(lists[0].track_count, Some(25));
    assert!(lists[0].cover_url.as_deref().unwrap().starts_with("https://"));
}

#[test]
fn playlist_tracks_unwrap_items() {
    use storm_lib::yandex::models::parse_playlist_tracks;
    let tracks = parse_playlist_tracks(&fixture("playlist"), &Default::default()).unwrap();
    assert_eq!(tracks.len(), 4);
    assert!(tracks.iter().all(|t| !t.title.is_empty()));
}

#[test]
fn album_page_has_header_and_tracks() {
    use storm_lib::yandex::models::parse_album_page;
    let page = parse_album_page(&fixture("album_with_tracks"), &Default::default()).unwrap();
    assert_eq!(page.album.title, "will we be okay? (Slowed)");
    assert_eq!(page.artists, vec!["Lovi"]);
    assert_eq!(page.tracks.len(), 2);
}

#[test]
fn tracks_carry_their_mix_points() {
    let batch = parse_wave_batch(&fixture("rotor_session_new"), &Default::default()).unwrap();
    let with_fade: Vec<_> = batch.tracks.iter().filter_map(|t| t.fade.clone()).collect();
    assert!(!with_fade.is_empty());
    let f = &with_fade[0];
    assert!(f.out_start > f.in_stop && f.out_stop >= f.out_start);
}
