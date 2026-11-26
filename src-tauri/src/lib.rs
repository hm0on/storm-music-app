pub mod commands;
pub mod crypto;
pub mod error;
mod occlusion;
pub mod media;
pub mod model;
pub mod source;
pub mod stream;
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
    let stream_base = tauri::async_runtime::block_on(stream::start(source.clone() as Arc<dyn source::Source>))
        .expect("stream server");
    let state = AppState { client, source, device_code: Default::default(), stream_base };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .setup(|app| {
            use tauri::Manager;
            let controls = media::init(app.handle());
            app.manage(media::MediaState(std::sync::Mutex::new(controls)));
            occlusion::watch(app.handle());
            Ok(())
        })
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
            commands::artist,
            commands::album_tracks,
            commands::dislike,
            commands::wave_settings,
            commands::lyrics,
            commands::playlists,
            commands::playlist_tracks,
            commands::create_playlist,
            commands::delete_playlist,
            commands::add_to_playlist,
            commands::album,
            media::media_update,
            commands::stream_base,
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
