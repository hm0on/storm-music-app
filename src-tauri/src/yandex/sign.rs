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

/// Key and client header of the Android app, used to sign the lyrics request.
pub const ANDROID_SIGN_KEY: &str = "p93jhgh689SBReK6ghtw62";
pub const ANDROID_CLIENT: &str = "YandexMusicAndroid/24023621";

/// base64(HMAC-SHA256("{trackId}{ts}")), as the Android app signs `tracks/{id}/lyrics`.
pub fn lyrics_sign(track_id: &str, ts: i64) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(ANDROID_SIGN_KEY.as_bytes()).expect("hmac accepts any key length");
    mac.update(format!("{track_id}{ts}").as_bytes());
    base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes())
}

#[cfg(test)]
mod tests {
    #[test]
    fn lyrics_sign_matches_reference() {
        assert_eq!(super::lyrics_sign("147006524", 1_700_000_000), "iBxM6BVC3i1aAKH8GyK+X1zrDm7lumRLjxnYH7opG6o=");
    }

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
