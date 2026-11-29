//! Tauri commands for SoundCloud (typed on the TS side in `src/api.ts`, `sc*`).
#[cfg(desktop)]
use std::time::Duration;

#[cfg(desktop)]
use tauri::{Emitter, Manager};
use tauri::{AppHandle, State};

use crate::commands::AppState;
use crate::error::{CoreError, CoreResult};
use crate::model::{AlbumPage, ArtistPage, Playlist, SearchResult, Track};
use crate::soundcloud::client::ScAccount;
use crate::soundcloud::{ScGuardStore, ScTokenStore};
#[cfg(desktop)]
use crate::soundcloud::{guard_from_cookies, token_from_cookies};

#[cfg(desktop)]
const LOGIN_WINDOW: &str = "sc-login";
#[cfg(desktop)]
const LOGIN_URL: &str = "https://soundcloud.com/signin";
#[cfg(desktop)]
const LOGIN_TIMEOUT_S: u64 = 600;
/// A token found in the login window is checked with SoundCloud at most this often.
#[cfg(desktop)]
const VERIFY_EVERY: Duration = Duration::from_secs(10);
/// "Continue with Apple / Google" open a pop-up: these windows carry this prefix.
#[cfg(desktop)]
const POPUP_PREFIX: &str = "sc-login-popup-";
/// Sign-in pages (Apple, Google) can refuse the Mac's embedded WebKit: there the login presents
/// itself as Safari, which it is underneath. Elsewhere the web view (Edge's WebView2, WebKitGTK)
/// keeps its own name: a Chromium claiming to be Safari is exactly what SoundCloud's bot guard
/// and Google flag, so the sign-in got refused or the account "temporarily suspended".
#[cfg(target_os = "macos")]
use crate::soundcloud::client::SAFARI_UA;
#[cfg(desktop)]
static POPUPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// The login window and its sign-in pop-ups.
#[cfg(desktop)]
fn close_login_windows(app: &AppHandle) {
    for (label, w) in app.webview_windows() {
        if label == LOGIN_WINDOW || label.starts_with(POPUP_PREFIX) {
            let _ = w.close();
        }
    }
}

/// A login that is no longer valid is forgotten, so the UI shows SoundCloud as disconnected.
fn guard<T>(state: &AppState, r: CoreResult<T>) -> CoreResult<T> {
    if let Err(e) = &r {
        eprintln!("[soundcloud] {e}"); // in the dev log, to tell which service failed and why
    }
    if matches!(r, Err(CoreError::ScUnauthorized)) {
        ScTokenStore::clear();
        state.sc.set_token(None);
    }
    // a network error says it was SoundCloud, so the UI does not blame Yandex
    r.map_err(|e| match e {
        CoreError::Network(m) if !m.starts_with("soundcloud") => CoreError::Network(format!("soundcloud: {m}")),
        e => e,
    })
}

#[tauri::command]
pub fn sc_status(state: State<'_, AppState>) -> bool {
    state.sc.has_token()
}

#[tauri::command]
pub async fn sc_account(state: State<'_, AppState>) -> CoreResult<ScAccount> {
    guard(&state, state.sc.account().await)
}

/// Opens SoundCloud's sign-in page in its own private window and waits for the login cookie.
/// Emits `sc-login` with true once signed in, false if the window was closed or timed out.
#[tauri::command]
pub async fn sc_login(app: AppHandle, state: State<'_, AppState>) -> CoreResult<()> {
    #[cfg(mobile)]
    return phone::login(app, state);
    #[cfg(desktop)]
    desktop_login(app, state).await
}

/// On the phone there is one window: the player itself goes to SoundCloud's sign-in page, with
/// a "back to Storm" button on top, and comes back once the login cookie shows up. The player
/// starts again on its return and finds SoundCloud connected.
#[cfg(mobile)]
mod phone {
    use std::time::Duration;

    use tauri::{AppHandle, Manager, State};

    use crate::commands::AppState;
    use crate::error::{CoreError, CoreResult};

    const LOGIN_URL: &str = "https://soundcloud.com/signin";
    const TIMEOUT_S: u64 = 600;

    pub fn login(app: AppHandle, _state: State<'_, AppState>) -> CoreResult<()> {
        let w = app.get_webview_window("main").ok_or_else(|| CoreError::Api("no window".into()))?;
        let mut home = w.url().map_err(|e| CoreError::Api(e.to_string()))?;
        home.set_fragment(None);
        #[cfg(target_os = "ios")]
        crate::popup::allow_popups(&w, true);
        w.navigate(LOGIN_URL.parse().expect("url")).map_err(|e| CoreError::Api(e.to_string()))?;
        // Reading the cookie store from here spins the main run loop, which the iOS event loop
        // does not survive; the page reads its own cookie instead and carries the token home in
        // the address (`#sc-token=…`), where the player picks it up as it starts.
        let script = format!(
            r#"(() => {{
              const home = {home:?};
              const m = document.cookie.match(/(?:^|;\s*)oauth_token=([^;]{{11,}})/);
              if (m && /(^|\.)soundcloud\.com$/.test(location.hostname)) {{ location.replace(home + '#sc-token=' + m[1]); return; }}
              if (document.getElementById('storm-back')) return;
              const b = document.createElement('button'); b.id = 'storm-back'; b.textContent = '← Storm';
              b.style.cssText = 'position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 14px);padding:12px 22px;border:0;border-radius:999px;background:rgba(20,20,20,.82);color:#ece6da;font:600 15px -apple-system,system-ui;box-shadow:0 6px 20px rgba(0,0,0,.35);-webkit-backdrop-filter:blur(12px)';
              b.onclick = () => {{ location.href = home; }};
              (document.body || document.documentElement).appendChild(b);
            }})()"#,
            home = home.as_str()
        );
        tauri::async_runtime::spawn(async move {
            for _ in 0..TIMEOUT_S {
                tokio::time::sleep(Duration::from_millis(800)).await;
                // back home (signed in, the button, or a link): this sign-in is over
                match w.url() {
                    Ok(u) if u.scheme() == home.scheme() && u.host_str() == home.host_str() => break,
                    Err(_) => break,
                    _ => {}
                }
                let _ = w.eval(&script);
            }
            #[cfg(target_os = "ios")]
            crate::popup::allow_popups(&w, false);
            if !w.url().is_ok_and(|u| u.scheme() == home.scheme() && u.host_str() == home.host_str()) {
                let _ = w.navigate(home);
            }
        });
        Ok(())
    }
}

#[cfg(desktop)]
async fn desktop_login(app: AppHandle, state: State<'_, AppState>) -> CoreResult<()> {
    if let Some(w) = app.get_webview_window(LOGIN_WINDOW) {
        let _ = w.set_focus();
        return Ok(());
    }
    let url = LOGIN_URL.parse().map_err(|_| CoreError::Api("login url".into()))?;
    let opener = app.clone();
    let login = tauri::WebviewWindowBuilder::new(&app, LOGIN_WINDOW, tauri::WebviewUrl::External(url))
        .title("SoundCloud")
        .inner_size(480.0, 720.0)
        .incognito(true) // its own cookies: signing out of Storm really signs out
        // "Continue with Apple / Google" open a pop-up that reports back to this page: it must
        // be a real window sharing this one's web configuration, or the sign-in never returns
        .on_new_window(move |url, features| {
            let label = format!("{POPUP_PREFIX}{}", POPUPS.fetch_add(1, std::sync::atomic::Ordering::SeqCst));
            let popup = tauri::WebviewWindowBuilder::new(&opener, label, tauri::WebviewUrl::External(url))
                .window_features(features)
                .title("SoundCloud");
            // private like its opener: WebView2 refuses to join a pop-up from another profile to
            // the page (which then says pop-ups are disabled). On the Mac the opener's own
            // configuration, data store included, already comes with `features`.
            #[cfg(windows)]
            let popup = popup.incognito(true);
            #[cfg(target_os = "macos")]
            let popup = popup.user_agent(SAFARI_UA);
            match popup.build() {
                Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                Err(e) => {
                    eprintln!("[soundcloud] sign-in pop-up: {e}");
                    tauri::webview::NewWindowResponse::Deny
                }
            }
        });
    #[cfg(target_os = "macos")]
    let login = login.user_agent(SAFARI_UA);
    login
        .build()
        .map_err(|e| CoreError::Api(format!("login window: {e}")))?;
    let sc = state.sc.clone();
    tauri::async_runtime::spawn(async move {
        let site = "https://soundcloud.com".parse().expect("url");
        let mut checked: Option<(String, std::time::Instant)> = None;
        for _ in 0..LOGIN_TIMEOUT_S {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let Some(w) = app.get_webview_window(LOGIN_WINDOW) else {
                let _ = app.emit("sc-login", false);
                return;
            };
            let cookies = w.cookies_for_url(Url::clone(&site)).unwrap_or_default();
            let Some(token) = token_from_cookies(cookies.iter().map(|c| (c.name(), c.value()))) else { continue };
            // not every second: a burst of API calls gets the account suspended for a while
            if checked.as_ref().is_some_and(|(t, at)| *t == token && at.elapsed() < VERIFY_EVERY) {
                continue;
            }
            checked = Some((token.clone(), std::time::Instant::now()));
            sc.set_token(Some(token.clone()));
            // the bot guard's cookie travels with the login: writes need it
            if let Some(guard) = guard_from_cookies(cookies.iter().map(|c| (c.name(), c.value()))) {
                sc.set_datadome(Some(guard));
            }
            if sc.account().await.is_ok() {
                let _ = ScTokenStore::save(&token);
                close_login_windows(&app);
                let _ = app.emit("sc-login", true);
                return;
            }
            sc.set_token(None);
        }
        close_login_windows(&app);
        let _ = app.emit("sc-login", false);
    });
    Ok(())
}

#[cfg(desktop)]
type Url = tauri::Url;

#[tauri::command]
pub fn sc_login_cancel(app: AppHandle) {
    #[cfg(desktop)]
    close_login_windows(&app);
    #[cfg(mobile)]
    let _ = app;
}

#[tauri::command]
pub async fn sc_logout(app: AppHandle, state: State<'_, AppState>) -> CoreResult<()> {
    let _ = app;
    ScTokenStore::clear();
    ScGuardStore::clear();
    state.sc.set_token(None);
    state.sc.set_datadome(None);
    Ok(())
}

/// A token the sign-in page carried back (the phone's sign-in): kept if SoundCloud accepts it.
#[tauri::command]
pub async fn sc_adopt(state: State<'_, AppState>, token: String) -> CoreResult<bool> {
    state.sc.set_token(Some(token.clone()));
    if state.sc.account().await.is_ok() {
        let _ = ScTokenStore::save(&token);
        return Ok(true);
    }
    state.sc.set_token(None);
    Ok(false)
}

/// The web view's own name (outside the Mac the login window keeps it): the API calls use it too.
#[tauri::command]
pub fn sc_user_agent(state: State<'_, AppState>, ua: String) {
    #[cfg(not(target_os = "macos"))]
    state.sc.set_user_agent(&ua);
    #[cfg(target_os = "macos")]
    let _ = (state, ua);
}

#[tauri::command]
pub async fn sc_search(state: State<'_, AppState>, q: String) -> CoreResult<SearchResult> {
    guard(&state, state.sc.search(&q).await)
}

#[tauri::command]
pub async fn sc_likes(state: State<'_, AppState>) -> CoreResult<Vec<Track>> {
    guard(&state, state.sc.likes().await)
}

#[tauri::command]
pub async fn sc_set_liked(state: State<'_, AppState>, id: String, on: bool) -> CoreResult<()> {
    guard(&state, state.sc.set_liked(&id, on).await)
}

#[tauri::command]
pub async fn sc_related(state: State<'_, AppState>, id: String) -> CoreResult<Vec<Track>> {
    guard(&state, state.sc.related(&id).await)
}

#[tauri::command]
pub async fn sc_artist(state: State<'_, AppState>, id: String) -> CoreResult<ArtistPage> {
    guard(&state, state.sc.artist(&id).await)
}

#[tauri::command]
pub async fn sc_playlists(state: State<'_, AppState>) -> CoreResult<Vec<Playlist>> {
    guard(&state, state.sc.playlists().await)
}

#[tauri::command]
pub async fn sc_playlist_tracks(state: State<'_, AppState>, id: String) -> CoreResult<Vec<Track>> {
    guard(&state, state.sc.playlist_tracks(&id).await)
}

#[tauri::command]
pub async fn sc_create_playlist(state: State<'_, AppState>, title: String) -> CoreResult<Playlist> {
    guard(&state, state.sc.create_playlist(&title).await)
}

#[tauri::command]
pub async fn sc_delete_playlist(state: State<'_, AppState>, id: String) -> CoreResult<()> {
    guard(&state, state.sc.delete_playlist(&id).await)
}

#[tauri::command]
pub async fn sc_add_to_playlist(state: State<'_, AppState>, id: String, track_id: String) -> CoreResult<()> {
    guard(&state, state.sc.add_to_playlist(&id, &track_id).await)
}

#[tauri::command]
pub async fn sc_album(state: State<'_, AppState>, id: String) -> CoreResult<AlbumPage> {
    guard(&state, state.sc.album(&id).await)
}
