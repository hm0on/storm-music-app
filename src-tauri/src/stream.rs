//! Local stream server: `<audio src="http://127.0.0.1:{port}/stream/{id}">`. It asks the source
//! where the file is, proxies the browser's Range request to the CDN and decrypts on the fly, so
//! seeking works without downloading the whole track.
use std::collections::HashMap;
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

pub const PORTS: std::ops::RangeInclusive<u16> = 9100..=9109;
const INFO_TTL: Duration = Duration::from_secs(600);
const DEFAULT_CODECS: &str = "aac-mp4,aac,he-aac-mp4,he-aac,mp3";

#[derive(Clone)]
struct StreamState {
    source: Arc<dyn Source>,
    http: reqwest::Client,
    cache: Arc<Mutex<HashMap<String, (Instant, StreamInfo)>>>,
}

#[derive(Deserialize)]
struct StreamQuery {
    quality: Option<String>,
    codecs: Option<String>,
}

pub fn router(source: Arc<dyn Source>) -> Router {
    let http = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .expect("http client");
    let state = StreamState { source, http, cache: Default::default() };
    Router::new().route("/stream/{id}", get(stream)).with_state(state)
}

/// Binds the first free port in `PORTS` on 127.0.0.1 and serves in the background.
pub async fn start(source: Arc<dyn Source>) -> CoreResult<u16> {
    for port in PORTS {
        if let Ok(listener) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
            let app = router(source);
            tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });
            return Ok(port);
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

fn status(code: StatusCode) -> Response<Body> {
    let mut res = Response::new(Body::empty());
    *res.status_mut() = code;
    res.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    res
}

/// Start offset of a `bytes=N-` / `bytes=N-M` header; anything else is treated as no range.
fn range_start(headers: &HeaderMap) -> Option<u64> {
    let v = headers.get(header::RANGE)?.to_str().ok()?.strip_prefix("bytes=")?;
    v.split_once('-')?.0.trim().parse().ok()
}

async fn info(st: &StreamState, id: &str, q: &StreamQuery) -> CoreResult<StreamInfo> {
    let quality = q.quality.as_deref().unwrap_or("hq");
    let codecs: Vec<String> = q.codecs.as_deref().unwrap_or(DEFAULT_CODECS).split(',').filter(|s| !s.is_empty()).map(str::to_string).collect();
    let key = format!("{id}|{quality}|{}", codecs.join(","));
    if let Some((at, info)) = st.cache.lock().await.get(&key) {
        if at.elapsed() < INFO_TTL {
            return Ok(info.clone());
        }
    }
    let info = st.source.stream_info(id, quality, &codecs).await?;
    st.cache.lock().await.insert(key, (Instant::now(), info.clone()));
    Ok(info)
}

async fn stream(State(st): State<StreamState>, Path(id): Path<String>, Query(q): Query<StreamQuery>, headers: HeaderMap) -> Response<Body> {
    let info = match info(&st, &id, &q).await {
        Ok(i) => i,
        Err(CoreError::Unauthorized) => return status(StatusCode::UNAUTHORIZED),
        Err(_) => return status(StatusCode::BAD_GATEWAY),
    };

    let mut req = st.http.get(&info.url);
    if let Some(range) = headers.get(header::RANGE) {
        req = req.header(header::RANGE, range.clone());
    }
    let upstream = match req.send().await {
        Ok(r) => r,
        Err(_) => return status(StatusCode::BAD_GATEWAY),
    };
    let code = upstream.status();
    if code == StatusCode::RANGE_NOT_SATISFIABLE {
        let mut res = status(StatusCode::RANGE_NOT_SATISFIABLE);
        if let Some(cr) = upstream.headers().get(header::CONTENT_RANGE) {
            res.headers_mut().insert(header::CONTENT_RANGE, cr.clone());
        }
        return res;
    }
    if !code.is_success() {
        // a stale signed link: drop it so the next request asks the source again
        st.cache.lock().await.retain(|k, _| !k.starts_with(&format!("{id}|")));
        return status(StatusCode::BAD_GATEWAY);
    }

    let start = if code == StatusCode::PARTIAL_CONTENT { range_start(&headers).unwrap_or(0) } else { 0 };
    let mut decryptor = match info.key.as_deref().map(|k| CtrDecryptor::new(k, start)).transpose() {
        Ok(d) => d,
        Err(_) => return status(StatusCode::BAD_GATEWAY),
    };

    let mut res = status(code);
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
