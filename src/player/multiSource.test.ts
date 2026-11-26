import { describe, expect, test, vi } from 'vitest';
import { MultiSource } from './multiSource';
import type { Source } from './ports';
import type { Track } from './types';

const tr = (id: string): Track => ({ id, albumId: '1', title: id, artists: ['A'], artistIds: ['1'], durationMs: 1000, coverUrl: null, accentColor: null, params: null, loudnessLufs: null, liked: false });

const fake = (name: string, ids: string[]): Source & Record<string, ReturnType<typeof vi.fn>> => ({
  wave: vi.fn(async () => ({ sessionId: `${name}-s`, batchId: 'b', tracks: ids.map(tr) })),
  waveMore: vi.fn(async () => ({ batchId: 'b2', tracks: [] })),
  likes: vi.fn(async () => ids.map(tr)),
  search: vi.fn(async () => ({ tracks: ids.map(tr), artists: [{ id: `${name}-a`, name, coverUrl: null }] })),
  setLiked: vi.fn(async () => {}),
  feedback: vi.fn(),
  artist: vi.fn(async (id: string) => ({ artist: { id, name, coverUrl: null }, genres: [], listeners: null, likes: null, popular: [], albums: [], similar: [] })),
  dislike: vi.fn(async () => {}),
  lyrics: vi.fn(async () => `${name} lyrics`),
  playlists: vi.fn(async () => [{ kind: `${name === 'sc' ? 'sc:' : ''}p1`, title: name, trackCount: 1, coverUrl: null }]),
  playlistTracks: vi.fn(async () => []),
  createPlaylist: vi.fn(async (title: string) => ({ kind: `${name}-new`, title, trackCount: 0, coverUrl: null })),
  deletePlaylist: vi.fn(async () => {}),
  addToPlaylist: vi.fn(async () => {}),
  album: vi.fn(async () => ({ album: { id: 'x', title: name, year: null, coverUrl: null, trackCount: 0, kind: null }, artists: [], artistIds: [], tracks: [] })),
  waveSettings: vi.fn(async () => ({ activities: [{ seed: 'a', name: 'A' }], groups: [] })),
  albumTracks: vi.fn(async () => []),
}) as never;

const both = { yandex: true, soundcloud: true };

describe('MultiSource', () => {
  test('routes by the id: sc: is SoundCloud, everything else Yandex', async () => {
    const y = fake('y', ['1']);
    const s = fake('sc', ['sc:1']);
    const m = new MultiSource(y, s, () => both, vi.fn());
    await m.setLiked(tr('sc:9'), true);
    expect(s.setLiked).toHaveBeenCalled();
    await m.artist('42');
    expect(y.artist).toHaveBeenCalledWith('42');
    expect(await m.lyrics('sc:9')).toBeNull();
    await m.dislike(tr('sc:9'));
    expect(y.dislike).not.toHaveBeenCalled();
    await m.deletePlaylist('sc:p1');
    expect(s.deletePlaylist).toHaveBeenCalledWith('sc:p1');
  });

  test('waves: My Wave is Yandex, the SoundCloud wave and SoundCloud track waves are SoundCloud', async () => {
    const y = fake('y', ['1']);
    const s = fake('sc', ['sc:1']);
    const m = new MultiSource(y, s, () => both, vi.fn());
    await m.wave(['user:onyourwave']);
    await m.wave(['sc:wave']);
    await m.wave(['track:sc:5']);
    await m.wave(['track:77']);
    expect(y.wave).toHaveBeenCalledTimes(2);
    expect(s.wave).toHaveBeenCalledTimes(2);
    await m.waveMore('sc:sc:wave:1', []);
    expect(s.waveMore).toHaveBeenCalled();
    m.feedback({ kind: 'skip', sessionId: 'sc:x', batchId: 'b' });
    expect(y.feedback).not.toHaveBeenCalled();
  });

  test('search mixes both services; likes and playlists put Yandex first; only connected services are asked', async () => {
    const y = fake('y', ['1', '2']);
    const s = fake('sc', ['sc:1', 'sc:2']);
    let connected = both;
    const m = new MultiSource(y, s, () => connected, vi.fn());
    expect((await m.search('q')).tracks.map((t) => t.id)).toEqual(['1', 'sc:1', '2', 'sc:2']);
    expect((await m.likes()).map((t) => t.id)).toEqual(['1', '2', 'sc:1', 'sc:2']);
    expect((await m.playlists()).map((p) => p.kind)).toEqual(['p1', 'sc:p1']);
    connected = { yandex: false, soundcloud: true };
    expect((await m.search('q')).tracks.map((t) => t.id)).toEqual(['sc:1', 'sc:2']);
    expect(y.search).toHaveBeenCalledTimes(1);
    expect((await m.waveSettings()).activities).toEqual([]);
  });

  test("one service failing keeps the other one's results and reports the error", async () => {
    const y = fake('y', ['1']);
    const s = fake('sc', ['sc:1']);
    vi.mocked(s.likes).mockRejectedValue({ kind: 'sc-unauthorized' });
    const report = vi.fn();
    const m = new MultiSource(y, s, () => both, report);
    expect((await m.likes()).map((t) => t.id)).toEqual(['1']);
    expect(report).toHaveBeenCalledWith({ kind: 'sc-unauthorized' });
  });

  test('a track only goes into a playlist of its own service; new playlists go where asked', async () => {
    const y = fake('y', []);
    const s = fake('sc', []);
    const m = new MultiSource(y, s, () => both, vi.fn());
    await expect(m.addToPlaylist('p1', tr('sc:3'))).rejects.toMatchObject({ message: 'otherService' });
    await m.addToPlaylist('sc:p1', tr('sc:3'));
    expect(s.addToPlaylist).toHaveBeenCalled();
    await m.createPlaylistIn('soundcloud', 'Mix');
    expect(s.createPlaylist).toHaveBeenCalledWith('Mix');
    await m.createPlaylist('Default');
    expect(y.createPlaylist).toHaveBeenCalledWith('Default');
  });
});
