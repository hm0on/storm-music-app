/* Bridge to the OS media controls: report what plays, obey the keys.
   Two routes reach the same player: the native one (media keys, the macOS "Now Playing"
   widget, Windows SMTC — via Rust) and the web media session of the webview, which is where
   macOS sends headset presses (AirPods double/triple press) for audio played by the page. */
import { current } from './queue';
import type { Engine, PlayerStore } from './store';

export type MediaAction = { action: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek'; position: number | null };

export type NowPlaying = {
  title: string; artist: string; album: string | null; coverUrl: string | null;
  durationMs: number; positionMs: number; playing: boolean;
};

type SessionAction = 'play' | 'pause' | 'stop' | 'nexttrack' | 'previoustrack' | 'seekto';
type SessionMetadata = { title: string; artist: string; album: string; artwork: { src: string; sizes: string; type: string }[] };

/** The part of `navigator.mediaSession` we use. */
export type WebMediaSession = {
  metadata: unknown;
  playbackState: string;
  setActionHandler(action: SessionAction, handler: ((details?: { seekTime?: number }) => void) | null): void;
  setPositionState?(state: { duration: number; position: number; playbackRate: number }): void;
};

/** The same press can arrive by both routes: the second copy within this window is dropped. */
const REPEAT_MS = 400;

export const connectMedia = (
  store: PlayerStore,
  engine: Engine,
  update: (now: NowPlaying | null) => void,
  listen: (cb: (a: MediaAction) => void) => void,
  web?: { session: WebMediaSession; metadata: (m: SessionMetadata) => unknown },
) => {
  let last = '';
  let lastTrack = '';
  /** Tell the OS: on track or play-state changes, or (`force`) after a seek. */
  const report = (force = false) => {
    const { queue, playing } = store.getState();
    if (!queue) {
      if (last) update(null);
      if (web) {
        web.session.metadata = null;
        web.session.playbackState = 'none';
      }
      last = '';
      lastTrack = '';
      return;
    }
    const t = current(queue);
    const key = `${t.id}|${playing}`;
    if (key === last && !force) return;
    const trackChanged = t.id !== lastTrack;
    last = key;
    lastTrack = t.id;
    const positionMs = Math.round(engine.currentTime() * 1000);
    update({
      title: t.title, artist: t.artists.join(', '), album: null, coverUrl: t.coverUrl,
      durationMs: t.durationMs, positionMs, playing,
    });
    if (!web) return;
    if (trackChanged) {
      web.session.metadata = web.metadata({
        title: t.title, artist: t.artists.join(', '), album: '',
        artwork: t.coverUrl ? [{ src: t.coverUrl, sizes: '400x400', type: 'image/jpeg' }] : [],
      });
    }
    web.session.playbackState = playing ? 'playing' : 'paused';
    try {
      web.session.setPositionState?.({ duration: t.durationMs / 1000, position: Math.min(positionMs, t.durationMs) / 1000, playbackRate: 1 });
    } catch { /* a position past the end during a track switch */ }
  };

  // play, pause and toggle are one kind of press: one route may say "pause", the other "toggle".
  // Only a copy from the OTHER route is a duplicate: two fast presses on one route are two presses.
  const kind = (a: MediaAction['action']) => (a === 'next' || a === 'previous' || a === 'seek' ? a : 'playback');
  let lastKind = '';
  let lastRoute = '';
  let lastAt = -Infinity;
  const act = (route: 'native' | 'web', { action, position }: MediaAction) => {
    const now = Date.now();
    if (action !== 'seek' && kind(action) === lastKind && route !== lastRoute && now - lastAt < REPEAT_MS) return;
    lastKind = kind(action);
    lastRoute = route;
    lastAt = now;
    const s = store.getState();
    if (action === 'next') s.nextTrack();
    else if (action === 'previous') s.prevTrack();
    else if (action === 'seek' && position !== null) {
      s.seekTo(position);
      report(true); // the new position, without re-sending the track
    } else if (action === 'toggle' || (action === 'play' && !s.playing) || (action === 'pause' && s.playing)) s.togglePlay();
  };

  store.subscribe(() => report());
  listen((a) => act('native', a));
  if (web) {
    const on = (a: SessionAction, action: MediaAction['action']) =>
      web.session.setActionHandler(a, (d) => act('web', { action, position: d?.seekTime ?? null }));
    on('play', 'play');
    on('pause', 'pause');
    on('stop', 'pause');
    on('nexttrack', 'next');
    on('previoustrack', 'previous');
    on('seekto', 'seek');
  }
};
