import { expect, test, vi } from 'vitest';
import { connectMedia, type MediaAction } from './media';
import { createPlayerStore, type Engine } from './store';
import type { Track } from './types';

const tr = (id: string): Track => ({
  id, albumId: null, title: `Song ${id}`, artists: ['A', 'B'], artistIds: ['1', '2'], durationMs: 200_000, coverUrl: 'https://c/x.jpg', accentColor: null, params: null, loudnessLufs: null, liked: false,
});

const engine = (): Engine => ({
  load: vi.fn(), play: vi.fn(), pause: vi.fn(), seek: vi.fn(), setVolume: vi.fn(), preload: vi.fn(),
  currentTime: () => 12, on: () => () => {},
});

const source = () => ({
  wave: vi.fn(), waveMore: vi.fn(), likes: vi.fn(), search: vi.fn(), setLiked: vi.fn(), feedback: vi.fn(),
  artist: vi.fn(), albumTracks: vi.fn(), dislike: vi.fn(), waveSettings: vi.fn(), lyrics: vi.fn(), playlists: vi.fn(), playlistTracks: vi.fn(), album: vi.fn(),
}) as never;

test('tells the OS what is playing and follows media keys', () => {
  const e = engine();
  const store = createPlayerStore({ source: source(), engine: e });
  const update = vi.fn();
  let fire: (a: MediaAction) => void = () => {};
  connectMedia(store, e, update, (cb) => { fire = cb; });

  store.getState().playList([tr('1'), tr('2')], 0, 'likes');
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Song 1', artist: 'A, B', coverUrl: 'https://c/x.jpg', durationMs: 200_000, playing: true, positionMs: 12_000 }));

  fire({ action: 'next', position: null });
  expect(store.getState().queue!.index).toBe(1);
  fire({ action: 'toggle', position: null });
  expect(store.getState().playing).toBe(false);
  fire({ action: 'seek', position: 42 });
  expect(e.seek).toHaveBeenCalledWith(42);
});
