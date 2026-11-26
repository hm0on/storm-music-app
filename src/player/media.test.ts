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

/* a stand-in for navigator.mediaSession */
const fakeSession = () => {
  const handlers = new Map<string, ((d?: { seekTime?: number }) => void) | null>();
  return {
    handlers,
    metadata: null as unknown,
    playbackState: 'none' as string,
    setActionHandler: (a: string, h: ((d?: { seekTime?: number }) => void) | null) => { handlers.set(a, h); },
    setPositionState: vi.fn(),
  };
};

test('AirPods and headset buttons reach the player through the web media session', () => {
  const e = engine();
  const store = createPlayerStore({ source: source(), engine: e });
  const session = fakeSession();
  connectMedia(store, e, vi.fn(), () => {}, { session, metadata: (m) => m });

  store.getState().playList([tr('1'), tr('2'), tr('3')], 0, 'likes');
  expect(session.metadata).toMatchObject({ title: 'Song 1', artist: 'A, B', artwork: [{ src: 'https://c/x.jpg' }] });
  expect(session.playbackState).toBe('playing');

  session.handlers.get('nexttrack')!();
  expect(store.getState().queue!.index).toBe(1);
  expect(session.metadata).toMatchObject({ title: 'Song 2' });
  session.handlers.get('pause')!();
  expect(store.getState().playing).toBe(false);
  expect(session.playbackState).toBe('paused');
  session.handlers.get('seekto')!({ seekTime: 30 });
  expect(e.seek).toHaveBeenCalledWith(30);
});

test('one press that arrives both ways skips only one track', () => {
  vi.useFakeTimers();
  const e = engine();
  const store = createPlayerStore({ source: source(), engine: e });
  const session = fakeSession();
  let fire: (a: MediaAction) => void = () => {};
  connectMedia(store, e, vi.fn(), (cb) => { fire = cb; }, { session, metadata: (m) => m });
  store.getState().playList([tr('1'), tr('2'), tr('3')], 0, 'likes');

  session.handlers.get('nexttrack')!();
  fire({ action: 'next', position: null });
  expect(store.getState().queue!.index).toBe(1);
  vi.advanceTimersByTime(600);
  fire({ action: 'next', position: null });
  expect(store.getState().queue!.index).toBe(2);

  // a single press may come as "pause" one way and "toggle" the other: it must not resume
  vi.advanceTimersByTime(600);
  session.handlers.get('pause')!();
  fire({ action: 'toggle', position: null });
  expect(store.getState().playing).toBe(false);
  vi.useRealTimers();
});

test('a fast double press on the same route skips twice; a seek keeps the metadata', () => {
  const e = engine();
  const store = createPlayerStore({ source: source(), engine: e });
  const session = fakeSession();
  let fire: (a: MediaAction) => void = () => {};
  connectMedia(store, e, vi.fn(), (cb) => { fire = cb; }, { session, metadata: (m) => ({ ...m }) });
  store.getState().playList([tr('1'), tr('2'), tr('3')], 0, 'likes');

  fire({ action: 'next', position: null });
  fire({ action: 'next', position: null });
  expect(store.getState().queue!.index).toBe(2);

  const meta = session.metadata;
  session.handlers.get('seekto')!({ seekTime: 20 });
  expect(session.metadata).toBe(meta);
  expect(session.setPositionState).toHaveBeenLastCalledWith(expect.objectContaining({ position: 12 }));
});
