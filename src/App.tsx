import { setNativeVisible } from './ui/shown';
import { useEffect, useMemo } from 'react';
import { api, isTauri } from './api';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { createAudioEngine } from './player/audioEngine';
import { connectMedia, type MediaAction, type WebMediaSession } from './player/media';
import { FakeEngine, FakeSource } from './player/fakeSource';
import { createPlayerStore } from './player/store';
import { YandexSource } from './player/yandexSource';
import { AppContext, usePlayer } from './ui/context';
import { AccountSettings, LoginView } from './ui/LoginView';
import { Player } from './ui/Player';

const Shell = ({ fake }: { fake: boolean }) => {
  const status = usePlayer((s) => s.status);
  if (status === 'login') return <LoginView />;
  if (status === 'boot') return <div className="player" />;
  return <Player account={fake ? undefined : <AccountSettings />} />;
};

/* Inside Tauri the app plays Yandex Music; in a plain browser (or with ?fake) it runs offline. */
export const App = () => {
  const deps = useMemo(() => {
    const fake = !isTauri() || new URLSearchParams(window.location.search).has('fake');
    const source = fake ? new FakeSource() : new YandexSource();
    let store: ReturnType<typeof createPlayerStore> | null = null;
    const engine = fake
      ? new FakeEngine()
      : createAudioEngine({ base: api.streamBase(), quality: () => store?.getState().quality ?? 'hq' });
    store = createPlayerStore({
      source,
      engine,
      auth: fake ? undefined : { status: api.authStatus, account: api.account },
      storage: window.localStorage,
    });
    if (!fake) {
      // covered by another window or minimised: stop animating (macOS reports it from Rust)
      void listen<boolean>('window-visible', (e) => setNativeVisible(e.payload));
      // media keys and the system "Now Playing" widget
      connectMedia(store, engine,
        (now) => { void invoke('media_update', { now }).catch(() => {}); },
        (cb) => { void listen<MediaAction>('media-control', (e) => cb(e.payload)); },
        'mediaSession' in navigator && typeof MediaMetadata !== 'undefined'
          ? { session: navigator.mediaSession as unknown as WebMediaSession, metadata: (m) => new MediaMetadata(m) }
          : undefined);
    }
    return { fake, source, engine, store };
  }, []);

  useEffect(() => { void deps.store.getState().boot(); }, [deps]);

  return (
    <AppContext.Provider value={deps}>
      <Shell fake={deps.fake} />
    </AppContext.Provider>
  );
};
