//! SoundCloud as a second music source, next to Yandex.
pub mod client;
pub mod models;

const KEYRING_SERVICE: &str = "storm-player";
const KEYRING_USER: &str = "soundcloud";

/// The SoundCloud login token, kept in the OS credential store like the Yandex one.
pub struct ScTokenStore;

impl ScTokenStore {
    fn entry() -> Option<keyring::Entry> {
        keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()
    }

    pub fn load() -> Option<String> {
        Self::entry()?.get_password().ok()
    }

    pub fn save(token: &str) -> crate::error::CoreResult<()> {
        Self::entry()
            .ok_or_else(|| crate::error::CoreError::Api("keychain unavailable".into()))?
            .set_password(token)
            .map_err(|e| crate::error::CoreError::Api(format!("keychain: {e}")))
    }

    pub fn clear() {
        if let Some(e) = Self::entry() {
            let _ = e.delete_credential();
        }
    }
}

/// The token SoundCloud's website keeps once you are signed in (cookie `oauth_token`).
pub fn token_from_cookies<'a>(cookies: impl IntoIterator<Item = (&'a str, &'a str)>) -> Option<String> {
    cookies.into_iter().find(|(name, value)| *name == "oauth_token" && value.len() > 10).map(|(_, v)| v.to_string())
}
