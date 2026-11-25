import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createPlayerStore, type Engine, type Source, type WaveEvent } from './store';
import type { Track } from './types';

const tr = (id: string): Track => ({
  id, albumId: null, title: id, artists: ['a'], durationMs: 200_000, coverUrl: null, accentColor: null, params: null, loudnessLufs: null, liked: false,
});

const fakeEngine = () => {
  const handlers: Record<string, ((arg?: unknown) => void)[]> = {};
  let time = 0;
  const engine: Engine & { emit: (ev: string, arg?: unknown) => void; setTime: (t: number) => void; loaded: string[] } = {
    loaded: [],
    load: vi.fn((t: Track) => { engine.loaded.push(t.id); time = 0; }),
    play: vi.fn(), pause: vi.fn(), seek: vi.fn((s: number) => { time = s; }),
    setVolume: vi.fn(), preload: vi.fn(),
    currentTime: () => time,
    on: (ev, cb) => { (handlers[ev] ??= []).push(cb); return () => {}; },
    emit: (ev, arg) => handlers[ev]?.forEach((cb) => cb(arg)),
    setTime: (t) => { time = t; },
  };
  return engine;
};

const fakeSource = (batches: Track[][]) => {
  const events: WaveEvent[] = [];
  let n = 0;
  const source: Source & { events: WaveEvent[] } = {
    events,
    wave: vi.fn(async () => ({ sessionId: 's1', batchId: `b${n}`, tracks: batches[n++] })),
    waveMore: vi.fn(async () => ({ batchId: `b${n}`, tracks: batches[n++] ?? [] })),
    likes: vi.fn(async () => [tr('l1'), tr('l2')]),
    search: vi.fn(async () => ({ tracks: [], artists: [] })),
    setLiked: vi.fn(async () => {}),
    feedback: (e: WaveEvent) => { events.push(e); },
  };
  return source;
};

describe('player store', () => {
  let engine: ReturnType<typeof fakeEngine>;
  let source: ReturnType<typeof fakeSource>;

  beforeEach(() => {
    engine = fakeEngine();
    source = fakeSource([[tr('a'), tr('b'), tr('c'), tr('d')], [tr('e'), tr('f')]]);
  });

  test('next in a wave asks for more once when two or fewer tracks remain, and reports the skip', async () => {
    const store = createPlayerStore({ source, engine });
    await store.getState().startWave();
    engine.setTime(42);
    store.getState().nextTrack(); // now on b: c, d left → fetch more
    store.getState().nextTrack(); // now on c: still only one request in flight
    await vi.waitFor(() => expect(store.getState().queue!.tracks).toHaveLength(6));
    expect(source.waveMore).toHaveBeenCalledTimes(1);
    const skip = source.events.find((e) => e.kind === 'skip');
    expect(skip).toMatchObject({ kind: 'skip', trackId: 'a', playedSec: 42 });
  });

  test('toggleLike calls the source and flips liked on the current track', async () => {
    const store = createPlayerStore({ source, engine });
    await store.getState().startWave();
    await store.getState().toggleLike();
    expect(source.setLiked).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), true);
    const q = store.getState().queue!;
    expect(q.tracks[q.index].liked).toBe(true);
  });

  test('playList switches to a list context and loads the chosen track', () => {
    const store = createPlayerStore({ source, engine });
    store.getState().playList([tr('x'), tr('y')], 1, 'likes');
    expect(store.getState().queue!.context).toEqual({ kind: 'list', source: 'likes' });
    expect(engine.loaded.at(-1)).toBe('y');
  });
});
