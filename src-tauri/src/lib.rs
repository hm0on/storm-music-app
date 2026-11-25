pub mod commands;
pub mod crypto;
pub mod error;
pub mod model;
pub mod source;
pub mod yandex;

use std::sync::Arc;

use commands::AppState;
use source::YandexSource;
use yandex::auth::TokenStore;
use yandex::client::YandexClient;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let client = Arc::new(YandexClient::new(TokenStore::load()));
    let source = Arc::new(YandexSource::new(client.clone()));
    let state = AppState { client, source, device_code: Default::default(), stream_port: Default::default() };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::auth_status,
            commands::account,
            commands::auth_start,
            commands::auth_poll,
            commands::logout,
            commands::wave_new,
            commands::wave_tracks,
            commands::wave_feedback,
            commands::likes,
            commands::set_liked,
            commands::search,
            commands::stream_port,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    #[test]
    fn smoke() {
        assert_eq!(1, 1);
    }
}
