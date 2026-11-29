#[cfg(target_os = "android")]
mod android;
pub mod audio_out;
pub mod commands;
pub mod crypto;
pub mod error;
#[cfg(any(target_os = "android", test))]
mod file_store;
mod occlusion;
pub mod mcp;
pub mod media;
pub mod model;
pub mod net;
#[cfg(target_os = "ios")]
mod popup;
pub mod sc_commands;
#[cfg(desktop)]
mod sc_bridge;
pub mod soundcloud;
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
    // Android: sign-ins live in the app's private folder (the activity names it before starting us)
    #[cfg(target_os = "android")]
    if let Ok(dir) = std::env::var("STORM_DATA_DIR") {
        file_store::install(std::path::Path::new(&dir).join("secrets"));
    }
    let client = Arc::new(YandexClient::new(TokenStore::load()));
    let source = Arc::new(YandexSource::new(client.clone()));
    let sc = Arc::new(soundcloud::client::SoundCloud::new(soundcloud::ScTokenStore::load()));
    let streams = stream::Streams { yandex: source.clone() as Arc<dyn source::Source>, soundcloud: sc.clone() };
    let stream_base = tauri::async_runtime::block_on(stream::start(Arc::new(streams))).expect("stream server");
    let state = AppState { client, source, device_code: Default::default(), sc, stream_base };

    let builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());
    // the notification, background playback and SoundCloud's writes (see android.rs)
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::plugin());
    builder
        .manage(state)
        .setup(|app| {
            use tauri::Manager;
            let controls = media::init(app.handle());
            app.manage(media::MediaState(std::sync::Mutex::new(controls)));
            occlusion::watch(app.handle());
            // the MCP server for agents: created now, listening once enabled in Settings
            let runner = Arc::new(mcp::UiRunner::new(app.handle().clone()));
            let server = mcp::McpServer::new(mcp::token(), runner.clone());
            app.manage(mcp::McpState { server, runner, started: Default::default() });
            // SoundCloud's writes go through a hidden soundcloud.com window (its bot guard stops them otherwise)
            #[cfg(desktop)]
            app.state::<AppState>().sc.set_web_sender(Arc::new(sc_bridge::ScBridge::new(app.handle().clone())));
            Ok(())
        })
        // the hidden SoundCloud window must not keep the app alive once the player is closed
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                tauri::Manager::app_handle(window).exit(0);
            }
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
            sc_commands::sc_status,
            sc_commands::sc_account,
            sc_commands::sc_login,
            sc_commands::sc_login_cancel,
            sc_commands::sc_logout,
            sc_commands::sc_adopt,
            sc_commands::sc_user_agent,
            sc_commands::sc_search,
            sc_commands::sc_likes,
            sc_commands::sc_set_liked,
            sc_commands::sc_related,
            sc_commands::sc_artist,
            sc_commands::sc_playlists,
            sc_commands::sc_playlist_tracks,
            sc_commands::sc_create_playlist,
            sc_commands::sc_delete_playlist,
            sc_commands::sc_add_to_playlist,
            sc_commands::sc_album,
            audio_out::audio_outputs,
            audio_out::set_audio_output,
            mcp::mcp_set,
            mcp::mcp_reply,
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
