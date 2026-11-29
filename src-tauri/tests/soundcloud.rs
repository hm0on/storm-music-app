use std::collections::HashSet;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use axum::{extract::Path, http::StatusCode, response::IntoResponse, routing::get, Router};
use serde_json::json;
use storm_lib::error::CoreError;
use storm_lib::soundcloud::client::SoundCloud;
use storm_lib::soundcloud::models::{artwork, find_client_id, hls_parts, parse_likes, parse_tracks, script_urls, track_from};
use storm_lib::soundcloud::token_from_cookies;

fn track(id: u64, policy: &str, presets: &[(&str, bool)]) -> serde_json::Value {
    json!({
        "kind": "track", "id": id, "title": format!("Song {id}"), "duration": 200000, "policy": policy,
        "artwork_url": "https://i1.sndcdn.com/artworks-x-large.jpg",
        "user": { "id": 7, "username": "Maker", "avatar_url": "https://i1.sndcdn.com/avatars-y-large.jpg" },
        "track_authorization": "auth",
        "media": { "transcodings": presets.iter().map(|(p, snipped)| json!({
            "url": format!("TRANSCODING/{p}"), "preset": p, "snipped": snipped,
            "format": { "protocol": "hls", "mime_type": "audio/mp4; codecs=\"mp4a.40.2\"" }
        })).collect::<Vec<_>>() }
    })
}

#[test]
fn only_full_aac_tracks_count_and_ids_carry_the_source() {
    let liked: HashSet<String> = ["sc:2".to_string()].into();
    let ok = track_from(&track(1, "ALLOW", &[("aac_160k", false)]), &liked).unwrap();
    assert_eq!(ok.id, "sc:1");
    assert_eq!(ok.artists, vec!["Maker"]);
    assert_eq!(ok.artist_ids, vec!["sc:7"]);
    assert_eq!(ok.cover_url.as_deref(), Some("https://i1.sndcdn.com/artworks-x-t500x500.jpg"));
    assert!(!ok.liked);
    assert!(track_from(&track(2, "ALLOW", &[("aac_96k", false)]), &liked).unwrap().liked);
    // previews (Go+), blocked tracks and stubs are left out
    assert!(track_from(&track(3, "SNIP", &[("aac_160k", true)]), &liked).is_none());
    assert!(track_from(&track(4, "ALLOW", &[("aac_160k", true)]), &liked).is_none());
    assert!(track_from(&track(5, "BLOCK", &[("aac_160k", false)]), &liked).is_none());
    assert!(track_from(&json!({ "kind": "track", "id": 6 }), &liked).is_none());
    assert_eq!(parse_tracks(&json!({ "collection": [track(8, "ALLOW", &[("aac_160k", false)]), { "kind": "playlist" }] }), &liked).len(), 1);
    assert_eq!(artwork("a-large.jpg"), "a-t500x500.jpg");
}

#[test]
fn likes_give_tracks_and_their_ids() {
    let v = json!({ "collection": [{ "track": track(9, "ALLOW", &[("aac_160k", false)]) }, { "track": track(10, "SNIP", &[("aac_160k", true)]) }] });
    let (tracks, ids) = parse_likes(&v);
    assert_eq!(tracks.len(), 1);
    assert!(tracks[0].liked);
    assert!(ids.contains("sc:9") && ids.contains("sc:10"));
}

#[test]
fn an_hls_playlist_becomes_its_pieces() {
    let m3u8 = "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MAP:URI=\"https://cdn/init.mp4?sig=1\"\n#EXTINF:10.0,\nhttps://cdn/data000.m4s?sig=1\n#EXTINF:10.0,\nhttps://cdn/data001.m4s?sig=1\n#EXT-X-ENDLIST\n";
    assert_eq!(hls_parts(m3u8).unwrap(), vec!["https://cdn/init.mp4?sig=1", "https://cdn/data000.m4s?sig=1", "https://cdn/data001.m4s?sig=1"]);
    assert!(hls_parts("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"k\"\nhttps://cdn/a.ts\nhttps://cdn/b.ts\n").is_err());
    assert!(hls_parts("<html>").is_err());
}

#[test]
fn the_web_client_id_and_login_cookie_are_found() {
    let id = "a".repeat(16) + &"B1".repeat(8);
    assert_eq!(find_client_id(&format!("x={{client_id:\"{id}\",env:1}}")), Some(id.clone()));
    assert_eq!(find_client_id("client_id:\"short\""), None);
    let html = r#"<script src="https://a-v2.sndcdn.com/assets/0-a.js"></script><script src="https://other/x.js"></script><script src="https://a-v2.sndcdn.com/assets/50-b.js"></script>"#;
    assert_eq!(script_urls(html), vec!["https://a-v2.sndcdn.com/assets/50-b.js", "https://a-v2.sndcdn.com/assets/0-a.js"]);
    assert_eq!(token_from_cookies([("sc_anonymous_id", "x"), ("oauth_token", "2-123-456-abcdef")]).as_deref(), Some("2-123-456-abcdef"));
    assert_eq!(token_from_cookies([("oauth_token", "")]), None);
}

/// A stand-in for soundcloud.com and its API: the client id rotates once (the first one is refused).
async fn fake_soundcloud() -> (String, Arc<AtomicUsize>) {
    let scrapes = Arc::new(AtomicUsize::new(0));
    let s = scrapes.clone();
    let app = Router::new()
        .route("/", get(|| async { r#"<script src="ASSETS/app.js"></script>"# }))
        .route("/assets/app.js", get(move || {
            let n = s.fetch_add(1, Ordering::SeqCst);
            async move { format!("{{client_id:\"{}\"}}", if n == 0 { "o".repeat(32) } else { "n".repeat(32) }) }
        }))
        .route("/tracks/{id}", get(|Path(id): Path<String>, q: axum::extract::RawQuery| async move {
            if !q.0.unwrap_or_default().contains(&"n".repeat(32)) {
                return (StatusCode::UNAUTHORIZED, "{}").into_response();
            }
            axum::Json(track(id.parse().unwrap(), "ALLOW", &[("aac_160k", false)])).into_response()
        }))
        .route("/me", get(|| async { (StatusCode::UNAUTHORIZED, "{}") }))
        .route("/media/aac_160k", get(|| async { axum::Json(json!({ "url": "BASE/playlist.m3u8" })) }))
        .route("/playlist.m3u8", get(|| async { "#EXTM3U\n#EXT-X-MAP:URI=\"BASE/init.mp4\"\n#EXTINF:10,\nBASE/d0.m4s\n#EXTINF:10,\nBASE/d1.m4s\n" }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    // the fake answers carry its own address in place of the placeholders
    let b = base.clone();
    let app = app.layer(axum::middleware::map_response(move |res: axum::response::Response| {
        let b = b.clone();
        async move {
            let (parts, body) = res.into_parts();
            let bytes = axum::body::to_bytes(body, usize::MAX).await.unwrap();
            let text = String::from_utf8_lossy(&bytes)
                .replace("ASSETS", &format!("{b}/assets"))
                .replace("TRANSCODING", &format!("{b}/media"))
                .replace("BASE", &b);
            let mut res = axum::response::Response::from_parts(parts, axum::body::Body::from(text));
            res.headers_mut().remove(axum::http::header::CONTENT_LENGTH);
            res
        }
    }));
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    (base, scrapes)
}

#[tokio::test]
async fn a_track_resolves_to_its_pieces_and_a_stale_client_id_is_renewed() {
    let (base, scrapes) = fake_soundcloud().await;
    let sc = SoundCloud::with_base(base.clone(), base.clone(), None);
    let info = sc.stream_info("sc:42").await.unwrap();
    assert_eq!(scrapes.load(Ordering::SeqCst), 2, "the refused id was read again");
    assert_eq!(info.codec, "aac-mp4");
    assert_eq!(info.parts.unwrap(), vec![format!("{base}/init.mp4"), format!("{base}/d0.m4s"), format!("{base}/d1.m4s")]);
}

#[tokio::test]
async fn without_a_login_account_calls_say_so() {
    let (base, _) = fake_soundcloud().await;
    let sc = SoundCloud::with_base(base.clone(), base, None);
    assert!(matches!(sc.account().await, Err(CoreError::ScUnauthorized)));
}

#[tokio::test]
async fn a_refused_login_does_not_fetch_the_site_on_every_call() {
    let (base, scrapes) = fake_soundcloud().await;
    let sc = SoundCloud::with_base(base.clone(), base, Some("2-123-456-abcdef".into()));
    for _ in 0..5 {
        assert!(matches!(sc.account().await, Err(CoreError::ScUnauthorized)));
    }
    // the first id, one fresh read after the first refusal, one to confirm the login is gone: not one per call
    assert_eq!(scrapes.load(Ordering::SeqCst), 3);
}

/// A signed-in SoundCloud that refuses a like (403) and a new playlist (401) but knows the login.
async fn picky_soundcloud() -> String {
    let id = "c".repeat(32);
    let app = Router::new()
        .route("/", get(|| async { r#"<script src="ASSETS/app.js"></script>"# }))
        .route("/assets/app.js", get(move || { let id = id.clone(); async move { format!("{{client_id:\"{id}\"}}") } }))
        .route("/me", get(|| async { axum::Json(json!({ "id": 7, "username": "spiky" })) }))
        .route("/users/7/track_likes/42", axum::routing::put(|| async { (StatusCode::FORBIDDEN, "{}") }))
        .route("/playlists", axum::routing::post(|| async { (StatusCode::UNAUTHORIZED, "{}") }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    let b = base.clone();
    let app = app.layer(axum::middleware::map_response(move |res: axum::response::Response| {
        let b = b.clone();
        async move {
            let (parts, body) = res.into_parts();
            let bytes = axum::body::to_bytes(body, usize::MAX).await.unwrap();
            let text = String::from_utf8_lossy(&bytes).replace("ASSETS", &format!("{b}/assets"));
            let mut res = axum::response::Response::from_parts(parts, axum::body::Body::from(text));
            res.headers_mut().remove(axum::http::header::CONTENT_LENGTH);
            res
        }
    }));
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    base
}

#[tokio::test]
async fn a_refused_like_or_playlist_does_not_sign_out() {
    let base = picky_soundcloud().await;
    let sc = SoundCloud::with_base(base.clone(), base, Some("2-123-456-abcdef".into()));
    let like = sc.set_liked("sc:42", true).await;
    assert!(matches!(like, Err(CoreError::Api(_))), "a refused like is an error, not a lost login: {like:?}");
    let pl = sc.create_playlist("road").await;
    assert!(matches!(pl, Err(CoreError::Api(_))), "a refused playlist is an error, not a lost login: {pl:?}");
    assert!(sc.has_token());
    assert_eq!(sc.account().await.unwrap().login, "spiky");
}

/// SoundCloud behind its bot guard: reads pass; a like passes only with the guard's cookie (and
/// renews it); a new playlist needs its JSON body intact.
async fn guarded_soundcloud(seen: Arc<std::sync::Mutex<Vec<String>>>) -> String {
    let id = "g".repeat(32);
    let seen2 = seen.clone();
    let app = Router::new()
        .route("/", get(|| async { r#"<script>window.__sc_version="1795781941"</script><script src="ASSETS/app.js"></script>"# }))
        .route("/assets/app.js", get(move || { let id = id.clone(); async move { format!("{{client_id:\"{id}\"}}") } }))
        .route("/me", get(|| async { axum::Json(json!({ "id": 7, "username": "spiky" })) }))
        .route("/users/7/track_likes/42", axum::routing::put(move |headers: axum::http::HeaderMap, q: axum::extract::RawQuery| {
            let seen = seen2.clone();
            async move {
                let cookie = headers.get("cookie").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
                seen.lock().unwrap().push(format!("{cookie}|{}", q.0.unwrap_or_default()));
                if !cookie.contains("datadome=") {
                    return (StatusCode::FORBIDDEN, r#"{"url":"https://geo.captcha-delivery.com/captcha/?initialCid=x"}"#).into_response();
                }
                ([(axum::http::header::SET_COOKIE, "datadome=renewed; Max-Age=31536000; Path=/")], "").into_response()
            }
        }))
        .route("/playlists", axum::routing::post(|body: axum::Json<serde_json::Value>| async move {
            axum::Json(json!({ "id": 99, "title": body.0["playlist"]["title"], "track_count": 0, "tracks": [], "user": { "id": 7, "username": "spiky" } }))
        }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    let b = base.clone();
    let app = app.layer(axum::middleware::map_response(move |res: axum::response::Response| {
        let b = b.clone();
        async move {
            let (parts, body) = res.into_parts();
            let bytes = axum::body::to_bytes(body, usize::MAX).await.unwrap();
            let text = String::from_utf8_lossy(&bytes).replace("ASSETS", &format!("{b}/assets"));
            let mut res = axum::response::Response::from_parts(parts, axum::body::Body::from(text));
            res.headers_mut().remove(axum::http::header::CONTENT_LENGTH);
            res
        }
    }));
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    base
}

#[tokio::test]
async fn writes_carry_the_bot_guards_cookie_and_its_block_is_named() {
    let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
    let base = guarded_soundcloud(seen.clone()).await;
    let sc = SoundCloud::with_base(base.clone(), base, Some("2-123-456-abcdef".into()));
    // without the guard's cookie the like is blocked, said as such, and the login stays
    let blocked = sc.set_liked("sc:42", true).await;
    assert!(matches!(&blocked, Err(CoreError::Api(m)) if m.starts_with("soundcloud-blocked")), "{blocked:?}");
    assert!(sc.has_token());
    // with the cookie from the login window it goes through, like the site's own call
    sc.set_datadome(Some("from-login".into()));
    sc.set_liked("sc:42", true).await.unwrap();
    let last = seen.lock().unwrap().last().cloned().unwrap();
    assert!(last.contains("datadome=from-login"), "{last}");
    assert!(last.contains("app_version=1795781941"), "{last}");
    // the guard renewed its cookie: the client carries the new one
    assert_eq!(sc.datadome().as_deref(), Some("renewed"));
    // a write with a body keeps it
    let pl = sc.create_playlist("road").await.unwrap();
    assert_eq!(pl.title, "road");
}

/// A stand-in for the app's hidden soundcloud.com window.
struct FakeBrowser(std::sync::Mutex<Vec<(String, String, Option<String>, Option<String>)>>);

#[async_trait::async_trait]
impl storm_lib::soundcloud::client::WebSender for FakeBrowser {
    async fn send(&self, method: &str, url: &str, auth: Option<String>, body: Option<String>) -> Result<(u16, String), String> {
        self.0.lock().unwrap().push((method.into(), url.into(), auth, body.clone()));
        if method == "POST" {
            return Ok((201, json!({ "id": 5, "title": "road", "track_count": 0, "tracks": [], "user": { "id": 7, "username": "spiky" } }).to_string()));
        }
        Ok((200, String::new()))
    }
}

#[tokio::test]
async fn writes_go_through_the_browser_and_reads_do_not() {
    let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
    let base = guarded_soundcloud(seen.clone()).await;
    let sc = SoundCloud::with_base(base.clone(), base, Some("2-123-456-abcdef".into()));
    let browser = Arc::new(FakeBrowser(Default::default()));
    sc.set_web_sender(browser.clone());
    // the like passes although the direct call would be blocked (no guard cookie here)
    sc.set_liked("sc:42", true).await.unwrap();
    assert_eq!(sc.create_playlist("road").await.unwrap().title, "road");
    let sent = browser.0.lock().unwrap().clone();
    assert_eq!(sent.len(), 2, "only the two writes went through the browser: {sent:?}");
    let (method, url, auth, body) = &sent[0];
    assert_eq!(method, "PUT");
    assert!(url.contains("/users/7/track_likes/42") && url.contains("client_id=") && url.contains("app_version=1795781941"), "{url}");
    assert_eq!(auth.as_deref(), Some("2-123-456-abcdef"));
    assert!(body.is_none());
    assert!(sent[1].3.as_deref().unwrap_or("").contains("\"title\":\"road\""));
    // the profile was read directly
    assert!(seen.lock().unwrap().is_empty(), "the blocked direct like was not tried");
}
