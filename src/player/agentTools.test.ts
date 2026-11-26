import { describe, expect, test, vi } from 'vitest';
import { createAgentTools } from './agentTools';
import { upcoming } from './queue';
import { createPlayerStore, type Engine } from './store';
import type { Source } from './ports';
import type { Track } from './types';

const tr = (id: string, title = `Song ${id}`): Track => ({ id, albumId: '1', title, artists: ['Band'], artistIds: ['1'], durationMs: 180_000, coverUrl: null, accentColor: null, params: null, loudnessLufs: null, liked: false });

const engine = (): Engine & { loaded: string[] } => {
  const e = {
    loaded: [] as string[],
    load: vi.fn((t: Track) => { e.loaded.push(t.id); }), play: vi.fn(), pause: vi.fn(), seek: vi.fn(), setVolume: vi.fn(), preload: vi.fn(),
    currentTime: () => 42, on: () => () => {},
  };
  return e;
};

const source = (): Source => ({
  wave: vi.fn(async () => ({ sessionId: 's', batchId: 'b', tracks: [tr('w1'), tr('w2')] })),
  waveMore: vi.fn(async () => ({ batchId: 'b', tracks: [] })),
  likes: vi.fn(async () => [tr('l1'), tr('sc:l2')]),
  search: vi.fn(async (q: string) => ({ tracks: q === 'nothing' ? [] : [tr(`${q}-1`, `${q} hit`), tr(`${q}-2`)], artists: [] })),
  setLiked: vi.fn(async () => {}),
  feedback: vi.fn(),
  artist: vi.fn(), dislike: vi.fn(async () => {}), lyrics: vi.fn(async () => null),
  playlists: vi.fn(async () => [{ kind: 'p1', title: 'Road', trackCount: 2, coverUrl: null }]),
  playlistTracks: vi.fn(async () => [tr('p-a'), tr('p-b')]),
  createPlaylist: vi.fn(), deletePlaylist: vi.fn(), addToPlaylist: vi.fn(),
  album: vi.fn(), waveSettings: vi.fn(), albumTracks: vi.fn(),
}) as never;

const setup = () => {
  const e = engine();
  const src = source();
  const store = createPlayerStore({ source: src, engine: e });
  return { e, src, store, tools: createAgentTools(store, src) };
};

describe('agent tools', () => {
  test('lists its tools with schemas', () => {
    const { tools } = setup();
    const names = tools.definitions.map((d) => d.name);
    expect(names).toEqual(expect.arrayContaining(['search', 'play', 'add_to_queue', 'build_queue', 'control', 'now_playing', 'get_queue', 'start_wave']));
    for (const d of tools.definitions) expect(d.inputSchema.type).toBe('object');
  });

  test('search, then play a found track by id', async () => {
    const { tools, e } = setup();
    const found = await tools.call('search', { query: 'daft' }) as { tracks: { id: string; title: string; service: string }[] };
    expect(found.tracks[0]).toMatchObject({ id: 'daft-1', title: 'daft hit', service: 'yandex' });
    await tools.call('play', { track_ids: ['daft-2', 'daft-1'] });
    expect(e.loaded.at(-1)).toBe('daft-2');
  });

  test('ids the agent never saw are refused', async () => {
    const { tools } = setup();
    await expect(tools.call('play', { track_ids: ['made-up'] })).rejects.toThrow(/search/);
    await expect(tools.call('no_such_tool', {})).rejects.toThrow(/unknown tool/i);
  });

  test('build_queue turns a list of requests into a queue and says what it could not find', async () => {
    const { tools, store } = setup();
    const r = await tools.call('build_queue', { queries: ['one', 'nothing', 'two'] }) as { queued: { id: string }[]; notFound: string[] };
    expect(r.queued.map((t) => t.id)).toEqual(['one-1', 'two-1']);
    expect(r.notFound).toEqual(['nothing']);
    expect(store.getState().queue!.tracks.map((t) => t.id)).toEqual(['one-1', 'two-1']);
  });

  test('add_to_queue puts found tracks next', async () => {
    const { tools, store } = setup();
    await tools.call('search', { query: 'a' });
    await tools.call('play', { track_ids: ['a-1'] });
    await tools.call('search', { query: 'b' });
    await tools.call('add_to_queue', { track_ids: ['b-1'], position: 'next' });
    expect(upcoming(store.getState().queue!)[0].id).toBe('b-1');
  });

  test('control and now_playing', async () => {
    const { tools, store, e } = setup();
    await tools.call('search', { query: 'x' });
    await tools.call('play', { track_ids: ['x-1', 'x-2'] });
    await tools.call('control', { action: 'next' });
    expect(e.loaded.at(-1)).toBe('x-2');
    await tools.call('control', { action: 'pause' });
    expect(store.getState().playing).toBe(false);
    await tools.call('control', { action: 'volume', value: 0.3 });
    expect(store.getState().volume).toBeCloseTo(0.3);
    const now = await tools.call('now_playing', {}) as { track: { id: string }; playing: boolean; positionSec: number };
    expect(now).toMatchObject({ track: { id: 'x-2' }, playing: false });
    expect(typeof now.positionSec).toBe('number');
  });

  test('liked tracks and playlists can be listed and played', async () => {
    const { tools, e } = setup();
    const liked = await tools.call('liked_tracks', { service: 'soundcloud' }) as { tracks: { id: string }[] };
    expect(liked.tracks.map((t) => t.id)).toEqual(['sc:l2']);
    const lists = await tools.call('playlists', {}) as { playlists: { kind: string }[] };
    expect(lists.playlists.map((p) => p.kind)).toContain('p1');
    await tools.call('play_playlist', { kind: 'p1' });
    expect(e.loaded.at(-1)).toBe('p-a');
  });
});
