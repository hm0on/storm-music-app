import { setNativeVisible } from './ui/shown';
import { restoreWallpaper } from './ui/wallpaper';
import { connectAgents } from './ui/agents';
import { useEffect, useMemo } from 'react';
import { api, isTauri } from './api';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { createAudioEngine } from './player/audioEngine';
import { connectMedia, type MediaAction, type WebMediaSession } from './player/media';
import { FakeEngine, FakeSource } from './player/fakeSource';
import { createPlayerStore } from './player/store';
import { YandexSource } from './player/yandexSource';
import { AppContext, IS_ANDROID, IS_IOS, usePlayer } from './ui/context';
import { ConnectView, YandexLoginOverlay } from './ui/LoginView';
import { MultiSource } from './player/multiSource';
import { ScSource } from './player/scSource';
import type { ServicesPort } from './player/store';
import { Player } from './ui/Player';

const Shell = () => {
  const status = usePlayer((s) => s.status);
  const connecting = usePlayer((s) => s.connecting);
  if (status === 'login') return <ConnectView />;
  if (status === 'boot') return <div className="player" />;
  return (
    <>
      <Player />
      {connecting === 'yandex' && <YandexLoginOverlay />}
    </>
  );
};

/* Sign-in state of Yandex Music and SoundCloud, from the Rust core. */
const servicesPort: ServicesPort = {
  status: async () => {
    const [yandex, soundcloud] = await Promise.all([api.authStatus(), api.scStatus()]);
    return { yandex, soundcloud };
  },
  account: (s) => (s === 'yandex' ? api.account() : api.scAccount()),
  logout: (s) => (s === 'yandex' ? api.logout() : api.scLogout()),
  connectSoundcloud: () => api.scLogin(),
  cancelSoundcloud: () => { void api.scLoginCancel(); },
};

/* The phone's SoundCloud sign-in comes back to the player as `#sc-token=…`: keep it, then start. */
const adoptScToken = async () => {
  const m = /^#sc-token=(.+)$/.exec(window.location.hash);
  if (!m || !isTauri()) return;
  history.replaceState(null, '', window.location.pathname + window.location.search);
  await api.scAdopt(decodeURIComponent(m[1])).catch(() => false);
};

/* Inside Tauri the app plays Yandex Music; in a plain browser (or with ?fake) it runs offline. */
export const App = () => {
  const deps = useMemo(() => {
    const fake = !isTauri() || new URLSearchParams(window.location.search).has('fake');
    let store: ReturnType<typeof createPlayerStore> | null = null;
    // the real app: Yandex and SoundCloud as one source, each used while it is connected
    const source = fake ? new FakeSource() : new MultiSource(
      new YandexSource(),
      new ScSource(),
      () => ({ yandex: store?.getState().services.yandex.connected ?? false, soundcloud: store?.getState().services.soundcloud.connected ?? false }),
      (e) => store?.getState().fail(e),
    );
    const engine = fake
      ? new FakeEngine()
      // on iOS the <audio> plays straight out: sound routed through Web Audio stops when the
      // app goes to the background (and the volume is the phone's own buttons anyway)
      : createAudioEngine({ base: api.streamBase(), quality: () => store?.getState().quality ?? 'hq', useWebAudio: !IS_IOS });
    store = createPlayerStore({
      source,
      engine,
      services: fake ? undefined : servicesPort,
      storage: window.localStorage,
    });
    if (!fake) {
      // AI agents (MCP): their tool calls run on this player
      connectAgents(store, source);
      // covered by another window or minimised: stop animating (macOS reports it from Rust)
      void listen<boolean>('window-visible', (e) => setNativeVisible(e.payload));
      // media keys and the system "Now Playing" widget
      // SoundCloud's bot guard should see one browser: outside the Mac the API calls take the web view's own name
      void invoke('sc_user_agent', { ua: navigator.userAgent }).catch(() => {});
      connectMedia(store, engine,
        (now) => { void invoke('media_update', { now }).catch(() => {}); },
        (cb) => { void listen<MediaAction>('media-control', (e) => cb(e.payload)); },
        // on Android the app's own notification is the one route (the web view's session reaches no one)
        !IS_ANDROID && 'mediaSession' in navigator && typeof MediaMetadata !== 'undefined'
          ? { session: navigator.mediaSession as unknown as WebMediaSession, metadata: (m) => new MediaMetadata(m) }
          : undefined);
    }
    return { fake, source, engine, store };
  }, []);

  useEffect(() => {
    void adoptScToken().finally(() => deps.store.getState().boot());
    void restoreWallpaper();
  }, [deps]);

  return (
    <AppContext.Provider value={deps}>
      <Shell />
    </AppContext.Provider>
  );
};
