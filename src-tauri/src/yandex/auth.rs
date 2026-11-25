//! OAuth Device Flow: the user confirms a short code on ya.ru/device; the app never sees a password.
use serde::Serialize;
use serde_json::Value;

use crate::error::{CoreError, CoreResult};

pub const OAUTH_BASE: &str = "https://oauth.yandex.ru";
/// Public OAuth client of the official Yandex Music Android app.
const CLIENT_ID: &str = "23cabbbdc6cd418abb4b39c32c41195d";
const CLIENT_SECRET: &str = "53bc75238f0c4d08a118e51fe9203300";
const KEYRING_SERVICE: &str = "storm-player";
const KEYRING_USER: &str = "yandex";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCode {
    #[serde(skip)]
    pub device_code: String,
    pub user_code: String,
    pub verification_url: String,
    pub expires_in: u64,
    pub interval: u64,
}

/// The code currently shown to the user. Reused while it is fresh, so a second request (e.g. the
/// login screen mounting twice) does not replace the code the user is typing.
#[derive(Debug, Clone)]
pub struct PendingCode {
    pub code: DeviceCode,
    pub issued: std::time::Instant,
}

impl PendingCode {
    pub fn reusable(&self, now: std::time::Instant) -> bool {
        now.duration_since(self.issued).as_secs() + 30 < self.code.expires_in
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum AuthPoll {
    Pending,
    Expired,
    Done(String),
}

pub async fn request_device_code(http: &reqwest::Client, base: &str) -> CoreResult<DeviceCode> {
    let device_id: String = {
        use rand::RngExt;
        let mut rng = rand::rng();
        (0..10).map(|_| rng.sample(rand::distr::Alphanumeric) as char).collect()
    };
    let v: Value = http
        .post(format!("{base}/device/code"))
        .form(&[("client_id", CLIENT_ID), ("device_id", device_id.as_str()), ("device_name", "Storm")])
        .send().await?
        .json().await?;
    let field = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| CoreError::Api(format!("device code: no {k}")));
    Ok(DeviceCode {
        device_code: field("device_code")?,
        user_code: field("user_code")?,
        verification_url: field("verification_url")?,
        expires_in: v.get("expires_in").and_then(Value::as_u64).unwrap_or(300),
        interval: v.get("interval").and_then(Value::as_u64).unwrap_or(5),
    })
}

pub fn parse_token_response(v: &Value) -> CoreResult<AuthPoll> {
    if let Some(token) = v.get("access_token").and_then(Value::as_str) {
        return Ok(AuthPoll::Done(token.to_string()));
    }
    match v.get("error").and_then(Value::as_str) {
        Some("authorization_pending") | Some("slow_down") => Ok(AuthPoll::Pending),
        // Yandex answers `invalid_grant` ("Code has expired") once the 5-minute code is gone
        Some("expired_token") | Some("bad_verification_code") | Some("invalid_grant") => Ok(AuthPoll::Expired),
        Some(other) => Err(CoreError::Api(format!("oauth: {other}"))),
        None => Err(CoreError::Api("oauth: unexpected response".into())),
    }
}

pub async fn poll_token(http: &reqwest::Client, base: &str, device_code: &str) -> CoreResult<AuthPoll> {
    let v: Value = http
        .post(format!("{base}/token"))
        .form(&[("grant_type", "device_code"), ("code", device_code), ("client_id", CLIENT_ID), ("client_secret", CLIENT_SECRET)])
        .send().await?
        .json().await?;
    parse_token_response(&v)
}

/// The OAuth token, kept in the OS credential store (Keychain / Credential Manager).
pub struct TokenStore;

impl TokenStore {
    fn entry() -> Option<keyring::Entry> {
        keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()
    }

    pub fn load() -> Option<String> {
        Self::entry()?.get_password().ok()
    }

    pub fn save(token: &str) -> CoreResult<()> {
        Self::entry()
            .ok_or_else(|| CoreError::Api("keychain unavailable".into()))?
            .set_password(token)
            .map_err(|e| CoreError::Api(format!("keychain: {e}")))
    }

    pub fn clear() {
        if let Some(e) = Self::entry() {
            let _ = e.delete_credential();
        }
    }
}
