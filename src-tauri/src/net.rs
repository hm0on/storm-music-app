//! The app's HTTP clients start here.
//!
//! On Android, rustls' platform verifier (reqwest's default) asks the system's trust store
//! through Java, which must be wired up from the activity first; unwired, the first https
//! request panics and takes the app down with it. There the clients check certificates against
//! the Mozilla root store built into the app instead.
pub fn client() -> reqwest::ClientBuilder {
    let builder = reqwest::Client::builder();
    #[cfg(target_os = "android")]
    let builder = builder.tls_certs_only(
        webpki_root_certs::TLS_SERVER_ROOT_CERTS.iter().filter_map(|c| reqwest::Certificate::from_der(c).ok()),
    );
    builder
}
