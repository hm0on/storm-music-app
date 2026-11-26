use serde::Serialize;

/// Errors the UI can act on: `Unauthorized` sends it back to the login screen.
#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("unauthorized")]
    Unauthorized,
    /// The SoundCloud login is no longer valid (Yandex stays signed in).
    #[error("soundcloud unauthorized")]
    ScUnauthorized,
    #[error("network: {0}")]
    Network(String),
    #[error("api: {0}")]
    Api(String),
}

impl Serialize for CoreError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let (kind, message) = match self {
            CoreError::Unauthorized => ("unauthorized", String::new()),
            CoreError::ScUnauthorized => ("sc-unauthorized", String::new()),
            CoreError::Network(m) => ("network", m.clone()),
            CoreError::Api(m) => ("api", m.clone()),
        };
        let mut st = s.serialize_struct("CoreError", 2)?;
        st.serialize_field("kind", kind)?;
        st.serialize_field("message", &message)?;
        st.end()
    }
}

impl From<reqwest::Error> for CoreError {
    fn from(e: reqwest::Error) -> Self {
        CoreError::Network(e.to_string())
    }
}

pub type CoreResult<T> = Result<T, CoreError>;
