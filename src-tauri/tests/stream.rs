use std::sync::Arc;

use futures_util::StreamExt;

use async_trait::async_trait;
use axum::{
    body::Body,
    http::{header, HeaderMap, Response, StatusCode},
    routing::get,
    Router,
};
use storm_lib::error::CoreResult;
use storm_lib::model::{Account, AlbumPage, ArtistPage, Playlist, SearchResult, StreamInfo, Track, WaveBatch, WaveEvent, WaveSettings};
use storm_lib::source::Source;
use storm_lib::stream;

const SECRET: &str = "s3cr3t";
const KEY: &str = "000102030405060708090a0b0c0d0e0f";
const CT: &str = "c6a03934838a5d8567468b69adc5d6766357018681d5a2095162a7f879e9331569f7a570bdbe80abcba050434cac9eb2899c191d005ff40f68640c65a08ac269";

struct FakeSource {
    url: String,
}

#[async_trait]
impl Source for FakeSource {
    async fn account(&self) -> CoreResult<Account> { unimplemented!() }
    async fn wave_new(&self, _: Option<Vec<String>>) -> CoreResult<WaveBatch> { unimplemented!() }
    async fn wave_tracks(&self, _: &str, _: &[String]) -> CoreResult<WaveBatch> { unimplemented!() }
    async fn feedback(&self, _: WaveEvent) -> CoreResult<()> { unimplemented!() }
    async fn likes(&self) -> CoreResult<Vec<Track>> { unimplemented!() }
    async fn set_liked(&self, _: &str, _: bool) -> CoreResult<()> { unimplemented!() }
    async fn search(&self, _: &str) -> CoreResult<SearchResult> { unimplemented!() }
    async fn artist(&self, _: &str) -> CoreResult<ArtistPage> { unimplemented!() }
    async fn album_tracks(&self, _: &str) -> CoreResult<Vec<Track>> { unimplemented!() }
    async fn dislike(&self, _: &str) -> CoreResult<()> { unimplemented!() }
    async fn lyrics(&self, _: &str) -> CoreResult<Option<String>> { unimplemented!() }
    async fn playlists(&self) -> CoreResult<Vec<Playlist>> { unimplemented!() }
    async fn playlist_tracks(&self, _: &str) -> CoreResult<Vec<Track>> { unimplemented!() }
    async fn create_playlist(&self, _: &str) -> CoreResult<Playlist> { unimplemented!() }
    async fn delete_playlist(&self, _: &str) -> CoreResult<()> { unimplemented!() }
    async fn add_to_playlist(&self, _: &str, _: &str, _: &str) -> CoreResult<()> { unimplemented!() }
    async fn album(&self, _: &str) -> CoreResult<AlbumPage> { unimplemented!() }
    async fn wave_settings(&self) -> CoreResult<WaveSettings> { unimplemented!() }
    async fn stream_info(&self, id: &str, _: &str, _: &[String]) -> CoreResult<StreamInfo> {
        if id == "pieces" {
            let parts = (0..3).map(|n| format!("{}/p/{n}", self.url)).collect();
            return Ok(StreamInfo { url: String::new(), key: None, codec: "aac-mp4".into(), bitrate: 160, parts: Some(parts) });
        }
        Ok(StreamInfo { url: format!("{}/{id}", self.url), key: Some(KEY.into()), codec: "aac-mp4".into(), bitrate: 256, parts: None })
    }
}

/// A CDN stand-in: serves the encrypted vector with Range support; `/broken` fails.
async fn upstream(headers: HeaderMap) -> Response<Body> {
    let data = hex::decode(CT).unwrap();
    let total = data.len();
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("bytes="));
    let Some(range) = range else {
        return Response::builder().status(200).header(header::CONTENT_LENGTH, total).body(Body::from(data)).unwrap();
    };
    let (a, b) = range.split_once('-').unwrap();
    let start: usize = a.parse().unwrap();
    let end: usize = if b.is_empty() { total - 1 } else { b.parse::<usize>().unwrap().min(total - 1) };
    if start >= total {
        return Response::builder().status(416).header(header::CONTENT_RANGE, format!("bytes */{total}")).body(Body::empty()).unwrap();
    }
    Response::builder()
        .status(206)
        .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
        .header(header::CONTENT_LENGTH, end - start + 1)
        .body(Body::from(data[start..=end].to_vec()))
        .unwrap()
}

async fn setup() -> String {
    let cdn = Router::new()
        .route("/track", get(upstream))
        .route("/broken", get(|| async { StatusCode::INTERNAL_SERVER_ERROR }))
        .route("/p/{n}", get(|axum::extract::Path(n): axum::extract::Path<u8>| async move { plain(n * 10..n * 10 + 10) }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let cdn_addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, cdn).await.unwrap() });

    let source: Arc<dyn Source> = Arc::new(FakeSource { url: format!("http://{cdn_addr}") });
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, stream::router(Arc::new(stream::SourceStreams(source)), SECRET.into(), addr.port())).await.unwrap() });
    format!("http://127.0.0.1:{}/stream/{SECRET}", addr.port())
}

fn plain(r: std::ops::Range<u8>) -> Vec<u8> {
    r.collect()
}

async fn get_range(base: &str, path: &str, range: Option<&str>) -> reqwest::Response {
    let mut req = reqwest::Client::new().get(format!("{base}{path}")).header("Origin", "tauri://localhost");
    if let Some(r) = range {
        req = req.header("Range", r);
    }
    req.send().await.unwrap()
}

#[tokio::test]
async fn whole_file_is_decrypted() {
    let base = setup().await;
    let res = get_range(&base, "/track?quality=hq&codecs=aac-mp4", None).await;
    assert_eq!(res.status(), 200);
    assert_eq!(res.headers()["content-type"], "audio/mp4");
    assert_eq!(res.headers()["accept-ranges"], "bytes");
    assert_eq!(res.headers()["access-control-allow-origin"], "tauri://localhost");
    assert_eq!(res.bytes().await.unwrap().to_vec(), plain(0..64));
}

#[tokio::test]
async fn open_ended_range_from_unaligned_offset() {
    let base = setup().await;
    let res = get_range(&base, "/track", Some("bytes=7-")).await;
    assert_eq!(res.status(), 206);
    assert_eq!(res.headers()["content-range"], "bytes 7-63/64");
    assert_eq!(res.bytes().await.unwrap().to_vec(), plain(7..64));
}

#[tokio::test]
async fn closed_range() {
    let base = setup().await;
    let res = get_range(&base, "/track", Some("bytes=10-19")).await;
    assert_eq!(res.status(), 206);
    assert_eq!(res.bytes().await.unwrap().to_vec(), plain(10..20));
}

#[tokio::test]
async fn range_past_the_end_is_416() {
    let base = setup().await;
    let res = get_range(&base, "/track", Some("bytes=100-")).await;
    assert_eq!(res.status(), 416);
    assert_eq!(res.headers()["content-range"], "bytes */64");
}

#[tokio::test]
async fn upstream_failure_is_502() {
    let base = setup().await;
    let res = get_range(&base, "/broken", None).await;
    assert_eq!(res.status(), 502);
}

#[tokio::test]
async fn wrong_secret_is_404() {
    let base = setup().await;
    let other = base.replace(SECRET, "guess");
    let res = reqwest::Client::new().get(format!("{other}/track")).send().await.unwrap();
    assert_eq!(res.status(), 404);
}

#[tokio::test]
async fn foreign_origin_gets_no_cors_header() {
    let base = setup().await;
    let res = reqwest::Client::new().get(format!("{base}/track")).header("Origin", "https://evil.example").send().await.unwrap();
    assert!(res.headers().get("access-control-allow-origin").is_none());
}

#[tokio::test]
async fn foreign_host_is_rejected() {
    let base = setup().await;
    let res = reqwest::Client::new().get(format!("{base}/track")).header("Host", "evil.example").send().await.unwrap();
    assert_eq!(res.status(), 403);
}

// ── track cache ──

use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

const BIG: usize = 2 * 1024 * 1024;

fn big_plain() -> Vec<u8> {
    (0..BIG).map(|i| (i % 251) as u8).collect()
}

fn big_cipher() -> Vec<u8> {
    let mut data = big_plain();
    storm_lib::crypto::CtrDecryptor::new(KEY, 0).unwrap().apply(&mut data); // CTR is symmetric
    data
}

/// A slow CDN: a full download trickles in over ~2.5 s, ranged reads answer at once. Counts requests.
async fn slow_upstream(axum::extract::State(hits): axum::extract::State<Arc<AtomicUsize>>, headers: HeaderMap) -> Response<Body> {
    hits.fetch_add(1, Ordering::SeqCst);
    let data = big_cipher();
    let total = data.len();
    if let Some(range) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("bytes=")) {
        let (a, b) = range.split_once('-').unwrap();
        let start: usize = a.parse().unwrap();
        let end: usize = if b.is_empty() { total - 1 } else { b.parse::<usize>().unwrap().min(total - 1) };
        return Response::builder()
            .status(206)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
            .header(header::CONTENT_LENGTH, end - start + 1)
            .body(Body::from(data[start..=end].to_vec()))
            .unwrap();
    }
    let chunks = data.chunks(16 * 1024).map(|c| c.to_vec()).collect::<Vec<_>>();
    let stream = futures_util::stream::iter(chunks).then(|c| async move {
        tokio::time::sleep(Duration::from_millis(20)).await;
        Ok::<_, std::io::Error>(bytes::Bytes::from(c))
    });
    Response::builder().status(200).header(header::CONTENT_LENGTH, total).body(Body::from_stream(stream)).unwrap()
}

async fn setup_counted() -> (String, Arc<AtomicUsize>) {
    let hits = Arc::new(AtomicUsize::new(0));
    let cdn = Router::new()
        .route("/track", get(upstream))
        .route("/big", get(slow_upstream))
        .with_state(hits.clone());
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let cdn_addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, cdn).await.unwrap() });
    let source: Arc<dyn Source> = Arc::new(FakeSource { url: format!("http://{cdn_addr}") });
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, stream::router(Arc::new(stream::SourceStreams(source)), SECRET.into(), addr.port())).await.unwrap() });
    (format!("http://127.0.0.1:{}/stream/{SECRET}", addr.port()), hits)
}

#[tokio::test]
async fn seeking_inside_the_downloaded_part_needs_no_new_cdn_request() {
    let (base, hits) = setup_counted().await;
    let all = get_range(&base, "/big", None).await.bytes().await.unwrap();
    assert_eq!(all.len(), BIG);
    assert_eq!(all.to_vec(), big_plain());
    let before = hits.load(Ordering::SeqCst);
    let res = get_range(&base, "/big", Some("bytes=1000007-1000106")).await;
    assert_eq!(res.status(), 206);
    assert_eq!(res.headers()["content-range"], format!("bytes 1000007-1000106/{BIG}"));
    assert_eq!(res.bytes().await.unwrap().to_vec(), big_plain()[1000007..=1000106]);
    assert_eq!(hits.load(Ordering::SeqCst), before, "served from memory");
}

#[tokio::test]
async fn a_far_seek_does_not_wait_for_the_download() {
    let (base, _) = setup_counted().await;
    // start playback (kicks off the background download), then jump near the end at once
    let first = get_range(&base, "/big", Some("bytes=0-")).await;
    assert_eq!(first.status(), 206);
    let started = Instant::now();
    let res = get_range(&base, "/big", Some("bytes=1900000-1900099")).await;
    let body = res.bytes().await.unwrap();
    assert!(started.elapsed() < Duration::from_millis(800), "took {:?}", started.elapsed());
    assert_eq!(body.to_vec(), big_plain()[1900000..1900100]);
    drop(first);
}

#[tokio::test]
async fn a_track_in_pieces_is_served_as_one_file() {
    let base = setup().await;
    let whole = get_range(&base, "/pieces", None).await;
    assert_eq!(whole.status(), StatusCode::OK);
    assert_eq!(whole.headers()[header::CONTENT_LENGTH], "30");
    assert_eq!(whole.bytes().await.unwrap().to_vec(), plain(0..30));
    let tail = get_range(&base, "/pieces", Some("bytes=12-")).await;
    assert_eq!(tail.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(tail.headers()[header::CONTENT_RANGE], "bytes 12-29/30");
    assert_eq!(tail.bytes().await.unwrap().to_vec(), plain(12..30));
}
