//! Local stream server: `<audio src="http://127.0.0.1:{port}/stream/{id}">`. It asks the source
//! where the file is, downloads and decrypts the whole track in the background, and answers the
//! browser's Range requests from memory — so seeking into what has arrived is instant. A seek
//! far past the download is proxied to the CDN directly instead of waiting.
//!
//! Only the app may use it: paths carry a per-launch secret, the Host must be this loopback port
//! (no DNS rebinding), and CORS is granted only to the webview's own origins.
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, Response, StatusCode},
    routing::get,
    Router,
};
use futures_util::StreamExt;
use serde::Deserialize;
use tokio::sync::Mutex;

use crate::crypto::CtrDecryptor;
use crate::error::{CoreError, CoreResult};
use crate::model::StreamInfo;
use crate::source::Source;

/// Where a track's sound is. One per app, routing ids to the service they belong to.
#[async_trait::async_trait]
pub trait StreamProvider: Send + Sync {
    async fn stream_info(&self, id: &str, quality: &str, codecs: &[String]) -> CoreResult<StreamInfo>;
}

/// A single source's streams (Yandex alone; the tests).
pub struct SourceStreams(pub Arc<dyn Source>);

#[async_trait::async_trait]
impl StreamProvider for SourceStreams {
    async fn stream_info(&self, id: &str, quality: &str, codecs: &[String]) -> CoreResult<StreamInfo> {
        self.0.stream_info(id, quality, codecs).await
    }
}

/// The app's streams: `sc:` ids are SoundCloud's, everything else Yandex's.
pub struct Streams {
    pub yandex: Arc<dyn Source>,
    pub soundcloud: Arc<crate::soundcloud::client::SoundCloud>,
}

#[async_trait::async_trait]
impl StreamProvider for Streams {
    async fn stream_info(&self, id: &str, quality: &str, codecs: &[String]) -> CoreResult<StreamInfo> {
        if id.starts_with(crate::soundcloud::models::PREFIX) {
            self.soundcloud.stream_info(id).await
        } else {
            self.yandex.stream_info(id, quality, codecs).await
        }
    }
}

pub const PORTS: std::ops::RangeInclusive<u16> = 9100..=9109;
const INFO_TTL: Duration = Duration::from_secs(600);
const DEFAULT_CODECS: &str = "aac-mp4,aac,he-aac-mp4,he-aac,mp3";
/// Downloads kept in memory: the current and next track, each in playback and analysis
/// quality, plus the previous one. Finished downloads are dropped first.
const KEEP_TRACKS: usize = 6;
/// A request this close past the downloaded part waits for it instead of opening a new CDN request.
const LOOKAHEAD: u64 = 512 * 1024;
const CHUNK: u64 = 64 * 1024;
const TOTAL_WAIT: Duration = Duration::from_secs(8);
/// A track in pieces may have to arrive whole before its length is known.
const PARTS_WAIT: Duration = Duration::from_secs(30);
/// Pieces fetched at once.
const PARTS_AT_ONCE: usize = 4;

/// One track being (or already) downloaded and decrypted into memory.
#[derive(Default)]
struct Download {
    total: AtomicU64, // 0 until the CDN answered
    data: std::sync::RwLock<Vec<u8>>,
    done: AtomicBool,
    failed: AtomicBool,
    cancelled: AtomicBool,
    notify: tokio::sync::Notify,
}

impl Download {
    fn len(&self) -> u64 {
        self.data.read().unwrap().len() as u64
    }

    fn finished(&self) -> bool {
        self.done.load(Ordering::SeqCst) || self.failed.load(Ordering::SeqCst)
    }
}

/// Origins of the Tauri webview (macOS/Linux, Windows), plus the Vite dev server in debug builds.
#[cfg(not(debug_assertions))]
const ALLOWED_ORIGINS: &[&str] = &["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];
#[cfg(debug_assertions)]
const ALLOWED_ORIGINS: &[&str] = &["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", "http://localhost:1420"];

#[derive(Clone)]
struct StreamState {
    source: Arc<dyn StreamProvider>,
    secret: Arc<str>,
    hosts: Arc<[String; 2]>,
    http: reqwest::Client,
    cache: Arc<Mutex<HashMap<String, (Instant, StreamInfo)>>>,
    downloads: Arc<Mutex<VecDeque<(String, Arc<Download>)>>>,
}

#[derive(Deserialize)]
struct StreamQuery {
    quality: Option<String>,
    codecs: Option<String>,
}

pub fn router(source: Arc<dyn StreamProvider>, secret: String, port: u16) -> Router {
    let http = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .expect("http client");
    let state = StreamState {
        source,
        secret: secret.into(),
        hosts: Arc::new([format!("127.0.0.1:{port}"), format!("localhost:{port}")]),
        http,
        cache: Default::default(),
        downloads: Default::default(),
    };
    Router::new().route("/stream/{secret}/{id}", get(stream)).with_state(state)
}

fn new_secret() -> String {
    use rand::RngExt;
    let mut rng = rand::rng();
    (0..32).map(|_| rng.sample(rand::distr::Alphanumeric) as char).collect()
}

/// Binds the first free port in `PORTS` on 127.0.0.1, serves in the background and returns the
/// base URL tracks are requested under: `http://127.0.0.1:{port}/stream/{secret}`.
pub async fn start(source: Arc<dyn StreamProvider>) -> CoreResult<String> {
    for port in PORTS {
        if let Ok(listener) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
            let secret = new_secret();
            let base = format!("http://127.0.0.1:{port}/stream/{secret}");
            let app = router(source, secret, port);
            tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });
            return Ok(base);
        }
    }
    Err(CoreError::Api("no free port for the stream server".into()))
}

fn content_type(codec: &str) -> &'static str {
    match codec {
        c if c.ends_with("-mp4") => "audio/mp4",
        "aac" | "he-aac" => "audio/aac",
        "flac" => "audio/flac",
        _ => "audio/mpeg",
    }
}

fn status(code: StatusCode, origin: Option<&HeaderValue>) -> Response<Body> {
    let mut res = Response::new(Body::empty());
    *res.status_mut() = code;
    if let Some(o) = origin {
        res.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, o.clone());
        res.headers_mut().insert(header::VARY, HeaderValue::from_static("Origin"));
    }
    res
}

/// The request's Origin, if it is one of the app's own.
fn allowed_origin(headers: &HeaderMap) -> Option<&HeaderValue> {
    headers.get(header::ORIGIN).filter(|o| o.to_str().is_ok_and(|o| ALLOWED_ORIGINS.contains(&o)))
}

/// Start offset of a `bytes=N-` / `bytes=N-M` header; anything else is treated as no range.
fn range_start(headers: &HeaderMap) -> Option<u64> {
    let v = headers.get(header::RANGE)?.to_str().ok()?.strip_prefix("bytes=")?;
    v.split_once('-')?.0.trim().parse().ok()
}

fn info_key(id: &str, q: &StreamQuery) -> String {
    // SoundCloud has one quality: playback and rhythm analysis share one download
    if id.starts_with(crate::soundcloud::models::PREFIX) {
        return id.to_string();
    }
    format!("{id}|{}|{}", q.quality.as_deref().unwrap_or("hq"), q.codecs.as_deref().unwrap_or(DEFAULT_CODECS))
}

/// Which download to drop when there are too many: the oldest finished one, else the oldest.
fn evict_index(finished: &[bool]) -> usize {
    finished.iter().position(|&f| f).unwrap_or(0)
}

/// The track's download, started on first use. Old ones beyond KEEP_TRACKS are dropped.
async fn download(st: &StreamState, key: &str, info: &StreamInfo) -> Arc<Download> {
    let mut all = st.downloads.lock().await;
    if let Some((_, d)) = all.iter().find(|(k, d)| k == key && !d.failed.load(Ordering::SeqCst)) {
        return d.clone();
    }
    all.retain(|(k, _)| k != key);
    let dl = Arc::new(Download::default());
    all.push_back((key.to_string(), dl.clone()));
    // drop the oldest finished downloads first: cancelling one that is still arriving would
    // cut off a track that may be playing from it right now
    while all.len() > KEEP_TRACKS {
        let finished: Vec<bool> = all.iter().map(|(_, d)| d.finished()).collect();
        if let Some((_, old)) = all.remove(evict_index(&finished)) {
            old.cancelled.store(true, Ordering::SeqCst);
        }
    }
    drop(all);

    if let Some(parts) = info.parts.clone() {
        tokio::spawn(download_parts(st.http.clone(), parts, dl.clone()));
        return dl;
    }
    let (http, url, key_hex, task_dl) = (st.http.clone(), info.url.clone(), info.key.clone(), dl.clone());
    tokio::spawn(async move {
        let fail = |d: &Download| {
            d.failed.store(true, Ordering::SeqCst);
            d.notify.notify_waiters();
        };
        let res = match http.get(&url).send().await {
            Ok(r) if r.status().is_success() => r,
            _ => return fail(&task_dl),
        };
        let Some(total) = res.content_length().filter(|n| *n > 0) else { return fail(&task_dl) };
        let mut dec = match key_hex.as_deref().map(|k| CtrDecryptor::new(k, 0)).transpose() {
            Ok(d) => d,
            Err(_) => return fail(&task_dl),
        };
        task_dl.total.store(total, Ordering::SeqCst);
        task_dl.notify.notify_waiters();
        let mut body = res.bytes_stream();
        while let Some(chunk) = body.next().await {
            if task_dl.cancelled.load(Ordering::SeqCst) {
                return fail(&task_dl);
            }
            let Ok(bytes) = chunk else { return fail(&task_dl) };
            let mut buf = bytes.to_vec();
            if let Some(d) = dec.as_mut() {
                d.apply(&mut buf);
            }
            task_dl.data.write().unwrap().extend_from_slice(&buf);
            task_dl.notify.notify_waiters();
        }
        task_dl.done.store(true, Ordering::SeqCst);
        task_dl.notify.notify_waiters();
    });
    dl
}

/// A track in pieces (HLS): the pieces' sizes first, so the length is known before the first
/// byte is served, then the pieces themselves, a few at a time, appended in order. Without
/// sizes (no HEAD support) the whole track arrives before it is served.
async fn download_parts(http: reqwest::Client, parts: Vec<String>, dl: Arc<Download>) {
    let fail = |d: &Download| {
        d.failed.store(true, Ordering::SeqCst);
        d.notify.notify_waiters();
    };
    let sizes = futures_util::future::join_all(parts.iter().map(|u| http.head(u).send())).await;
    let total: Option<u64> = sizes
        .into_iter()
        .map(|r| r.ok().filter(|r| r.status().is_success()).and_then(|r| r.content_length()))
        .sum();
    if let Some(t) = total.filter(|t| *t > 0) {
        dl.total.store(t, Ordering::SeqCst);
        dl.notify.notify_waiters();
    }
    let mut pieces = futures_util::stream::iter(parts.into_iter().map(|u| {
        let http = http.clone();
        async move { http.get(&u).send().await?.error_for_status()?.bytes().await }
    }))
    .buffered(PARTS_AT_ONCE);
    while let Some(piece) = pieces.next().await {
        if dl.cancelled.load(Ordering::SeqCst) {
            return fail(&dl);
        }
        let Ok(bytes) = piece else { return fail(&dl) };
        dl.data.write().unwrap().extend_from_slice(&bytes);
        dl.notify.notify_waiters();
    }
    let len = dl.len();
    if dl.total.load(Ordering::SeqCst) != len {
        dl.total.store(len, Ordering::SeqCst); // the sizes were missing or wrong: the real length wins
    }
    dl.done.store(true, Ordering::SeqCst);
    dl.notify.notify_waiters();
}

/// Wait until the CDN told us the size (or the download failed).
async fn wait_total(dl: &Download, wait: Duration) -> Option<u64> {
    let deadline = tokio::time::Instant::now() + wait;
    loop {
        let notified = dl.notify.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        let total = dl.total.load(Ordering::SeqCst);
        if total > 0 {
            return Some(total);
        }
        if dl.failed.load(Ordering::SeqCst) {
            return None;
        }
        if tokio::time::timeout_at(deadline, notified).await.is_err() {
            return None;
        }
    }
}

/// `bytes=a-b` / `bytes=a-` clipped to the file; None = no (usable) Range header.
fn parse_range(headers: &HeaderMap, total: u64) -> Option<(u64, u64)> {
    let v = headers.get(header::RANGE)?.to_str().ok()?.strip_prefix("bytes=")?;
    let (a, b) = v.split_once('-')?;
    let start: u64 = a.trim().parse().ok()?;
    let end = b.trim().parse::<u64>().map(|e| e.min(total.saturating_sub(1))).unwrap_or(total.saturating_sub(1));
    Some((start, end))
}

/// Answer from memory, waiting for bytes that are still on their way.
fn serve_cached(dl: Arc<Download>, info: &StreamInfo, headers: &HeaderMap, total: u64, origin: Option<&HeaderValue>) -> Response<Body> {
    let range = parse_range(headers, total);
    let (start, end) = range.unwrap_or((0, total - 1));
    if start >= total || start > end {
        let mut res = status(StatusCode::RANGE_NOT_SATISFIABLE, origin);
        res.headers_mut().insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes */{total}")).unwrap());
        return res;
    }
    let mut res = status(if range.is_some() { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK }, origin);
    let out = res.headers_mut();
    out.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type(&info.codec)));
    out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    out.insert(header::CONTENT_LENGTH, HeaderValue::from(end - start + 1));
    if range.is_some() {
        out.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes {start}-{end}/{total}")).unwrap());
    }
    let body = futures_util::stream::unfold(start, move |pos| {
        let dl = dl.clone();
        async move {
            if pos > end {
                return None;
            }
            loop {
                let notified = dl.notify.notified();
                tokio::pin!(notified);
                notified.as_mut().enable();
                let len = dl.len();
                if pos < len {
                    let upto = (end + 1).min(len).min(pos + CHUNK);
                    let bytes = bytes::Bytes::copy_from_slice(&dl.data.read().unwrap()[pos as usize..upto as usize]);
                    return Some((Ok::<_, std::io::Error>(bytes), upto));
                }
                if dl.finished() {
                    return Some((Err(std::io::Error::other("download stopped")), end + 1));
                }
                notified.await;
            }
        }
    });
    *res.body_mut() = Body::from_stream(body);
    res
}

async fn info(st: &StreamState, id: &str, q: &StreamQuery) -> CoreResult<StreamInfo> {
    let quality = q.quality.as_deref().unwrap_or("hq");
    let codecs: Vec<String> = q.codecs.as_deref().unwrap_or(DEFAULT_CODECS).split(',').filter(|s| !s.is_empty()).map(str::to_string).collect();
    let key = if id.starts_with(crate::soundcloud::models::PREFIX) { format!("{id}|") } else { format!("{id}|{quality}|{}", codecs.join(",")) };
    if let Some((at, info)) = st.cache.lock().await.get(&key) {
        if at.elapsed() < INFO_TTL {
            return Ok(info.clone());
        }
    }
    let info = st.source.stream_info(id, quality, &codecs).await?;
    st.cache.lock().await.insert(key, (Instant::now(), info.clone()));
    Ok(info)
}

async fn stream(State(st): State<StreamState>, Path((secret, id)): Path<(String, String)>, Query(q): Query<StreamQuery>, headers: HeaderMap) -> Response<Body> {
    let host_ok = headers.get(header::HOST).and_then(|h| h.to_str().ok()).is_some_and(|h| st.hosts.iter().any(|x| x == h));
    if !host_ok {
        return status(StatusCode::FORBIDDEN, None);
    }
    if *secret != *st.secret {
        return status(StatusCode::NOT_FOUND, None);
    }
    let origin = allowed_origin(&headers).cloned();
    let origin = origin.as_ref();
    let info = match info(&st, &id, &q).await {
        Ok(i) => i,
        Err(CoreError::Unauthorized) => return status(StatusCode::UNAUTHORIZED, origin),
        Err(_) => return status(StatusCode::BAD_GATEWAY, origin),
    };

    let dl = download(&st, &info_key(&id, &q), &info).await;
    let pieces = info.parts.is_some();
    if let Some(total) = wait_total(&dl, if pieces { PARTS_WAIT } else { TOTAL_WAIT }).await {
        let start = parse_range(&headers, total).map_or(0, |r| r.0);
        // what has arrived, or is about to, comes from memory; a far seek goes straight to the CDN
        // (a track in pieces has no single file there: it is always served from memory)
        if pieces || start >= total || start <= dl.len() + LOOKAHEAD || dl.done.load(Ordering::SeqCst) {
            return serve_cached(dl, &info, &headers, total, origin);
        }
    }
    if pieces {
        st.cache.lock().await.retain(|k, _| !k.starts_with(&format!("{id}|")));
        return status(StatusCode::BAD_GATEWAY, origin);
    }
    proxy(&st, &id, &info, &headers, origin).await
}

/// Forward a Range request to the CDN and decrypt the answer on the fly.
async fn proxy(st: &StreamState, id: &str, info: &StreamInfo, headers: &HeaderMap, origin: Option<&HeaderValue>) -> Response<Body> {
    let mut req = st.http.get(&info.url);
    if let Some(range) = headers.get(header::RANGE) {
        req = req.header(header::RANGE, range.clone());
    }
    let upstream = match req.send().await {
        Ok(r) => r,
        Err(_) => return status(StatusCode::BAD_GATEWAY, origin),
    };
    let code = upstream.status();
    if code == StatusCode::RANGE_NOT_SATISFIABLE {
        let mut res = status(StatusCode::RANGE_NOT_SATISFIABLE, origin);
        if let Some(cr) = upstream.headers().get(header::CONTENT_RANGE) {
            res.headers_mut().insert(header::CONTENT_RANGE, cr.clone());
        }
        return res;
    }
    if !code.is_success() {
        // a stale signed link: drop it so the next request asks the source again
        st.cache.lock().await.retain(|k, _| !k.starts_with(&format!("{id}|")));
        return status(StatusCode::BAD_GATEWAY, origin);
    }

    let start = if code == StatusCode::PARTIAL_CONTENT { range_start(headers).unwrap_or(0) } else { 0 };
    let mut decryptor = match info.key.as_deref().map(|k| CtrDecryptor::new(k, start)).transpose() {
        Ok(d) => d,
        Err(_) => return status(StatusCode::BAD_GATEWAY, origin),
    };

    let mut res = status(code, origin);
    let out = res.headers_mut();
    out.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type(&info.codec)));
    out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    for h in [header::CONTENT_LENGTH, header::CONTENT_RANGE] {
        if let Some(v) = upstream.headers().get(&h) {
            out.insert(h, v.clone());
        }
    }

    let body = upstream.bytes_stream().map(move |chunk| {
        chunk.map(|bytes| {
            let mut buf = bytes.to_vec();
            if let Some(d) = decryptor.as_mut() {
                d.apply(&mut buf);
            }
            bytes::Bytes::from(buf)
        })
    });
    *res.body_mut() = Body::from_stream(body);
    res
}

#[cfg(test)]
mod tests {
    use super::evict_index;

    #[test]
    fn eviction_spares_downloads_still_arriving() {
        // oldest first: the two unfinished ones (maybe playing) are kept, the finished one goes
        assert_eq!(evict_index(&[false, false, true, false]), 2);
        assert_eq!(evict_index(&[false, false]), 0);
    }
}
