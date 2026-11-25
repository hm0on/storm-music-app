//! Request signing for `get-file-info`: HMAC-SHA256 with the desktop app's key, checked by the
//! server together with the `X-Yandex-Music-Client` header.

use base64::Engine as _;
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

pub const DESKTOP_SIGN_KEY: &str = "kzqU4XhfCaY6B6JTHODeq5";
pub const DESKTOP_CLIENT: &str = "YandexMusicDesktopAppWindows/5.95.0";

/// base64(HMAC-SHA256("{ts}{trackId}{quality}{codecs joined}{transport}")) without its last character.
pub fn file_info_sign(ts: i64, track_id: &str, quality: &str, codecs: &[&str], transport: &str) -> String {
    let message = format!("{ts}{track_id}{quality}{}{transport}", codecs.concat());
    let mut mac = Hmac::<Sha256>::new_from_slice(DESKTOP_SIGN_KEY.as_bytes()).expect("hmac accepts any key length");
    mac.update(message.as_bytes());
    let mut sign = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
    sign.pop();
    sign
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sign_matches_reference() {
        let codecs = ["flac-mp4", "aac-mp4", "aac", "he-aac-mp4", "he-aac", "mp3"];
        assert_eq!(
            file_info_sign(1_700_000_000, "144703685", "lossless", &codecs, "encraw"),
            "X8HsR7K1O3w45DqLc571xmh6f4C9r3Xy6RKsJKKUkR8"
        );
    }
}
