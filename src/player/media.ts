/* Bridge to the OS media controls (media keys, "Now Playing"): report what plays, obey the keys. */
import { current } from './queue';
import type { Engine, PlayerStore } from './store';

export type MediaAction = { action: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek'; position: number | null };

export type NowPlaying = {
  title: string; artist: string; album: string | null; coverUrl: string | null;
  durationMs: number; positionMs: number; playing: boolean;
};

export const connectMedia = (
  store: PlayerStore,
  engine: Engine,
  update: (now: NowPlaying | null) => void,
  listen: (cb: (a: MediaAction) => void) => void,
) => {
  let last = '';
  const report = () => {
    const { queue, playing } = store.getState();
    if (!queue) {
      if (last) update(null);
      last = '';
      return;
    }
    const t = current(queue);
    const key = `${t.id}|${playing}`;
    if (key === last) return; // only on track or play-state changes
    last = key;
    update({
      title: t.title, artist: t.artists.join(', '), album: null, coverUrl: t.coverUrl,
      durationMs: t.durationMs, positionMs: Math.round(engine.currentTime() * 1000), playing,
    });
  };
  store.subscribe(report);
  listen(({ action, position }) => {
    const s = store.getState();
    if (action === 'next') s.nextTrack();
    else if (action === 'previous') s.prevTrack();
    else if (action === 'seek' && position !== null) {
      s.seekTo(position);
      last = ''; // re-report the position
      report();
    } else if (action === 'toggle' || (action === 'play' && !s.playing) || (action === 'pause' && s.playing)) s.togglePlay();
  });
};
