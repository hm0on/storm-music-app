import { beforeEach, describe, expect, test, vi } from 'vitest';
import { upcoming } from './queue';
import { createPlayerStore, type Engine, type Source, type WaveEvent } from './store';
import type { Track } from './types';

const tr = (id: string): Track => ({
  id, albumId: null, title: id, artists: ['a'], artistIds: ['1'], durationMs: 200_000, coverUrl: null, accentColor: null, params: null, loudnessLufs: null, liked: false,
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
    artist: vi.fn(async (id: string) => ({ artist: { id, name: 'A', coverUrl: null }, genres: [], listeners: 1, likes: 1, popular: [tr('p1')], albums: [], similar: [] })),
    albumTracks: vi.fn(async () => [tr('t1'), tr('t2'), tr('t3')]),
    dislike: vi.fn(async () => {}),
    lyrics: vi.fn(async () => null),
    playlists: vi.fn(async () => []),
    playlistTracks: vi.fn(async () => []),
    createPlaylist: vi.fn(async (title: string) => ({ kind: '900', title, trackCount: 0, coverUrl: null })),
    deletePlaylist: vi.fn(async () => {}),
    addToPlaylist: vi.fn(async () => {}),
    album: vi.fn(async () => { throw new Error('unused'); }),
    waveSettings: vi.fn(async () => ({ activities: [], groups: [] })),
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

test('five taps on Spiky cue a jump', () => {
  const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine() });
  store.getState().poke();
  expect(store.getState().cue?.kind).toBe('jump');
});

describe('boot and auth', () => {
  const auth = (signedIn: boolean, hasPlus = true) => ({
    status: vi.fn(async () => signedIn),
    account: vi.fn(async () => ({ login: 'x', hasPlus })),
  });

  test('without a token it shows the login screen', async () => {
    const store = createPlayerStore({ source: fakeSource([[tr('a')]]), engine: fakeEngine(), auth: auth(false) });
    await store.getState().boot();
    expect(store.getState().status).toBe('login');
  });

  test('with a token it starts the wave and becomes ready', async () => {
    const source = fakeSource([[tr('a')]]);
    const store = createPlayerStore({ source, engine: fakeEngine(), auth: auth(true) });
    await store.getState().boot();
    expect(store.getState().status).toBe('ready');
    expect(source.wave).toHaveBeenCalledTimes(1);
  });

  test('no Plus shows a toast but keeps playing', async () => {
    const store = createPlayerStore({ source: fakeSource([[tr('a')]]), engine: fakeEngine(), auth: auth(true, false) });
    await store.getState().boot();
    expect(store.getState().toast).toBe('noPlus');
    expect(store.getState().queue).not.toBeNull();
  });

  test('an unauthorized error anywhere returns to login and stops playback', async () => {
    const engine = fakeEngine();
    const source = fakeSource([[tr('a'), tr('b'), tr('c'), tr('d')]]);
    source.waveMore = vi.fn(async () => { throw { kind: 'unauthorized', message: '' }; });
    const store = createPlayerStore({ source, engine, auth: auth(true) });
    await store.getState().boot();
    store.getState().nextTrack();
    await vi.waitFor(() => expect(store.getState().status).toBe('login'));
    expect(store.getState().queue).toBeNull();
    expect(engine.pause).toHaveBeenCalled();
  });
});

describe('two services', () => {
  const port = (yandex: boolean, soundcloud: boolean) => {
    const state = { yandex, soundcloud };
    return {
      state,
      status: vi.fn(async () => ({ ...state })),
      account: vi.fn(async (s: string) => ({ login: s === 'yandex' ? 'ya-user' : 'sc-user', hasPlus: true })),
      logout: vi.fn(async (s: 'yandex' | 'soundcloud') => { state[s] = false; }),
      connectSoundcloud: vi.fn(async () => { state.soundcloud = true; return true; }),
      cancelSoundcloud: vi.fn(),
    };
  };

  test('with no service connected it asks to connect one', async () => {
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), services: port(false, false) });
    await store.getState().boot();
    expect(store.getState().status).toBe('login');
  });

  test('with only SoundCloud it starts the SoundCloud wave', async () => {
    const source = fakeSource([[tr('sc:1'), tr('sc:2')]]);
    const store = createPlayerStore({ source, engine: fakeEngine(), services: port(false, true) });
    await store.getState().boot();
    expect(store.getState().status).toBe('ready');
    expect(source.wave).toHaveBeenCalledWith(['sc:wave']);
    expect(store.getState().queue!.context).toMatchObject({ kind: 'wave', seeds: ['sc:wave'] });
    await vi.waitFor(() => expect(store.getState().services.soundcloud.login).toBe('sc-user'));
  });

  test('the wave button plays the wave of the chosen service', async () => {
    const source = fakeSource([[tr('1')], [tr('sc:1')], [tr('2')]]);
    const store = createPlayerStore({ source, engine: fakeEngine(), services: port(true, true) });
    await store.getState().boot();
    expect(source.wave).toHaveBeenLastCalledWith(['user:onyourwave']);
    store.getState().setWaveService('soundcloud');
    await store.getState().playDefaultWave();
    expect(source.wave).toHaveBeenLastCalledWith(['sc:wave']);
  });

  test('a SoundCloud login that expired only signs SoundCloud out, and Yandex takes over', async () => {
    const engine = fakeEngine();
    const source = fakeSource(['1', '2', '3', '4'].map((id) => [tr(id)]));
    const store = createPlayerStore({ source, engine, services: port(true, true) });
    await store.getState().boot();
    store.getState().playList([tr('sc:5')], 0, 'likes');
    store.getState().fail({ kind: 'sc-unauthorized' });
    expect(store.getState().services.soundcloud.connected).toBe(false);
    expect(store.getState().status).toBe('ready');
    await vi.waitFor(() => expect(store.getState().queue?.tracks[0].id.startsWith('sc:')).toBe(false));
    expect(source.wave).toHaveBeenCalledTimes(2);
    expect(store.getState().playing).toBe(false);
  });

  test('signing out of the only service goes back to connecting one', async () => {
    const services = port(true, false);
    const store = createPlayerStore({ source: fakeSource([[tr('1')]]), engine: fakeEngine(), services });
    await store.getState().boot();
    await store.getState().disconnect('yandex');
    expect(services.logout).toHaveBeenCalledWith('yandex');
    expect(store.getState().status).toBe('login');
    expect(store.getState().queue).toBeNull();
  });

  test('connecting SoundCloud from the connect screen starts its wave', async () => {
    const services = port(false, false);
    const source = fakeSource([[tr('sc:1')]]);
    const store = createPlayerStore({ source, engine: fakeEngine(), services });
    await store.getState().boot();
    await store.getState().connect('soundcloud');
    expect(services.connectSoundcloud).toHaveBeenCalled();
    expect(store.getState().services.soundcloud.connected).toBe(true);
    expect(store.getState().status).toBe('ready');
    await vi.waitFor(() => expect(source.wave).toHaveBeenCalledWith(['sc:wave']));
  });

  test('a saved session from a service that is no longer connected is not restored', async () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const first = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    first.getState().playList([tr('sc:9')], 0, 'likes');
    const source = fakeSource([[tr('1')]]);
    const again = createPlayerStore({ source, engine: fakeEngine(), storage, services: port(true, false) });
    await again.getState().boot();
    expect(again.getState().queue!.tracks[0].id).toBe('1');
  });
});

describe('wave feedback and errors', () => {
  test('radioStarted once, trackStarted per track, trackFinished on end', async () => {
    const engine = fakeEngine();
    const source = fakeSource([[tr('a'), tr('b'), tr('c'), tr('d')], [tr('e')]]);
    const store = createPlayerStore({ source, engine });
    await store.getState().startWave();
    engine.emit('ended');
    const kinds = source.events.map((e) => `${e.kind}:${e.trackId ?? ''}`);
    expect(kinds.filter((k) => k.startsWith('radioStarted'))).toHaveLength(1);
    expect(kinds).toContain('trackStarted:a');
    expect(kinds).toContain('trackFinished:a');
    expect(kinds).toContain('trackStarted:b');
    expect(source.events.find((e) => e.kind === 'trackFinished')!.playedSec).toBe(200);
  });

  test('the wave hears tracks as id:albumId, and likes and unlikes too', async () => {
    const engine = fakeEngine();
    const withAlbum = (id: string) => ({ ...tr(id), albumId: `al-${id}` });
    const source = fakeSource([[withAlbum('a'), withAlbum('b'), withAlbum('c')], [withAlbum('d')]]);
    const store = createPlayerStore({ source, engine });
    await store.getState().startWave();
    await store.getState().toggleLike();
    await store.getState().toggleLike();
    store.getState().nextTrack(); // two left: the next batch is asked for with the same names
    const kinds = source.events.map((e) => `${e.kind}:${e.trackId ?? ''}`);
    expect(kinds).toEqual(expect.arrayContaining(['trackStarted:a:al-a', 'like:a:al-a', 'unlike:a:al-a', 'skip:a:al-a']));
    expect(source.waveMore).toHaveBeenCalledWith('s1', ['a:al-a', 'b:al-b', 'c:al-c']);
  });

  test('a skip reports the track being left, not the next one', async () => {
    const engine = fakeEngine();
    const source = fakeSource([[tr('a'), tr('b'), tr('c'), tr('d')]]);
    const store = createPlayerStore({ source, engine });
    await store.getState().startWave();
    store.getState().nextTrack();
    const skips = source.events.filter((e) => e.kind === 'skip');
    expect(skips.map((e) => e.trackId)).toEqual(['a']);
  });

  test('a track error shows a toast and moves on', async () => {
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([[tr('a'), tr('b'), tr('c'), tr('d')]]), engine });
    await store.getState().startWave();
    engine.emit('error');
    expect(store.getState().toast).toBe('errorTrack');
    expect(engine.loaded.at(-1)).toBe('b');
  });
});

describe('likes and search', () => {
  test('playing from likes is a list: shuffle and repeat work', () => {
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine() });
    store.getState().playList([tr('x'), tr('y'), tr('z')], 0, 'likes');
    store.getState().toggleShuffle();
    store.getState().cycleRepeat();
    expect(store.getState().queue!.shuffle).toBe(true);
    expect(store.getState().queue!.repeat).toBe('one');
  });

  test('an artist from search starts that artist wave', async () => {
    const source = fakeSource([[tr('a')]]);
    const store = createPlayerStore({ source, engine: fakeEngine() });
    await store.getState().startWave(['artist:42']);
    expect(source.wave).toHaveBeenCalledWith(['artist:42']);
    expect(store.getState().queue!.context.kind).toBe('wave');
  });

  test('a network failure is a toast, not a sign-out', () => {
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine() });
    store.setState({ status: 'ready' });
    store.getState().fail({ kind: 'network', message: 'offline' });
    expect(store.getState().toast).toBe('errorNetwork');
    expect(store.getState().status).toBe('ready');
  });

  test('liking adds the track to loaded likes, unliking removes it', async () => {
    const source = fakeSource([[tr('a')]]);
    const store = createPlayerStore({ source, engine: fakeEngine() });
    await store.getState().loadLikes();
    await store.getState().startWave();
    await store.getState().toggleLike();
    expect(store.getState().likes!.map((t) => t.id)).toEqual(['a', 'l1', 'l2']);
    await store.getState().toggleLike();
    expect(store.getState().likes!.map((t) => t.id)).toEqual(['l1', 'l2']);
  });

  test('a like whose answer failed but which the service kept shows as liked', async () => {
    const source = fakeSource([[tr('a')]]);
    source.setLiked = vi.fn(async () => {
      throw new Error('lost');
    });
    source.likes = vi.fn(async () => [tr('l1')]);
    const store = createPlayerStore({ source, engine: fakeEngine() });
    await store.getState().loadLikes();
    await store.getState().startWave();
    source.likes = vi.fn(async () => [{ ...tr('a'), liked: true }, tr('l1')]);
    await store.getState().toggleLike();
    const q = store.getState().queue!;
    expect(q.tracks[q.index].liked).toBe(true);
    expect(store.getState().likes!.map((t) => t.id)).toEqual(['a', 'l1']);
  });
});

describe('scrubbing', () => {
  test('dragging the seek bar moves the time display but seeks once on release', () => {
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([]), engine });
    store.getState().playList([tr('x')], 0, 'likes');
    store.getState().scrub(10);
    store.getState().scrub(20);
    engine.emit('time', 3); // playback keeps reporting while the user drags
    expect(store.getState().elapsed).toBe(20);
    expect(engine.seek).not.toHaveBeenCalled();
    store.getState().endScrub();
    expect(engine.seek).toHaveBeenCalledTimes(1);
    expect(engine.seek).toHaveBeenCalledWith(20);
  });
});

describe('play state follows the audio', () => {
  const auth = { status: vi.fn(async () => true), account: vi.fn(async () => ({ login: 'x', hasPlus: true })) };

  test('boot loads the wave without starting playback', async () => {
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([[tr('a')]]), engine, auth });
    await store.getState().boot();
    expect(store.getState().queue).not.toBeNull();
    expect(store.getState().playing).toBe(false);
    expect(engine.play).not.toHaveBeenCalled();
  });

  test('the engine reporting pause or playing updates the button', () => {
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([]), engine });
    store.getState().playList([tr('x')], 0, 'likes');
    engine.emit('paused');
    expect(store.getState().playing).toBe(false);
    engine.emit('playing');
    expect(store.getState().playing).toBe(true);
  });
});

describe('artist page', () => {
  test('opening an artist shows their page and back returns to where you were', () => {
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine() });
    store.getState().setView('library');
    store.getState().openArtist('42');
    expect(store.getState().view).toBe('artist');
    expect(store.getState().artistId).toBe('42');
    store.getState().goBack();
    expect(store.getState().view).toBe('library');
  });

  test('an album plays from its first track as a list', async () => {
    const engine = fakeEngine();
    const source = fakeSource([]);
    const store = createPlayerStore({ source, engine });
    await store.getState().playAlbum('7');
    expect(source.albumTracks).toHaveBeenCalledWith('7');
    expect(store.getState().queue!.context).toEqual({ kind: 'list', source: 'album' });
    expect(engine.loaded.at(-1)).toBe('t1');
  });
});

describe('visual offset', () => {
  test('is clamped and remembered', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    store.getState().setVisualOffset(120);
    expect(store.getState().visualOffsetMs).toBe(120);
    store.getState().setVisualOffset(5000);
    expect(store.getState().visualOffsetMs).toBe(500);
    const again = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    expect(again.getState().visualOffsetMs).toBe(500);
  });
});

describe('visual style', () => {
  test('defaults to pixels, switches to the gradient and is remembered', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    expect(store.getState().visualStyle).toBe('pixels');
    store.getState().setVisualStyle('blob');
    expect(createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage }).getState().visualStyle).toBe('blob');
    for (const style of ['liquid', 'echo'] as const) {
      store.getState().setVisualStyle(style);
      expect(createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage }).getState().visualStyle).toBe(style);
    }
  });
});

describe('dislike', () => {
  test('in a wave: tells Yandex, reports the dislike and moves on', async () => {
    const engine = fakeEngine();
    const source = fakeSource([[tr('a'), tr('b'), tr('c'), tr('d')]]);
    const store = createPlayerStore({ source, engine });
    await store.getState().startWave();
    engine.setTime(12);
    await store.getState().dislike();
    expect(source.dislike).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(source.events.find((e) => e.kind === 'dislike')).toMatchObject({ trackId: 'a', playedSec: 12 });
    expect(source.events.some((e) => e.kind === 'skip')).toBe(false);
    expect(engine.loaded.at(-1)).toBe('b');
  });
});

describe('wave settings', () => {
  test('choosing options restarts the wave with those seeds and remembers them', async () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const source = fakeSource([[tr('a')], [tr('b')], [tr('c')]]);
    const store = createPlayerStore({ source, engine: fakeEngine(), storage });
    await store.getState().setWaveOption('moodEnergy', 'settingMoodEnergy:calm');
    await store.getState().setWaveOption('activity', 'activity:workout');
    expect(source.wave).toHaveBeenLastCalledWith(['user:onyourwave', 'activity:workout', 'settingMoodEnergy:calm']);
    await store.getState().setWaveOption('moodEnergy', null);
    expect(source.wave).toHaveBeenLastCalledWith(['user:onyourwave', 'activity:workout']);
    const again = createPlayerStore({ source, engine: fakeEngine(), storage });
    expect(again.getState().waveOptions).toEqual({ activity: 'activity:workout' });
  });

  test('the plain wave clears every option at once and starts playing', async () => {
    const source = fakeSource(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => [tr(id)]));
    const engine = fakeEngine();
    const store = createPlayerStore({ source, engine });
    await store.getState().setWaveOption('moodEnergy', 'settingMoodEnergy:calm');
    await store.getState().setWaveOption('language', 'settingLanguage:russian');
    vi.mocked(engine.play).mockClear();
    const calls = vi.mocked(source.wave).mock.calls.length;
    await store.getState().playDefaultWave();
    expect(store.getState().waveOptions).toEqual({});
    expect(vi.mocked(source.wave).mock.calls.length).toBe(calls + 1);
    expect(source.wave).toHaveBeenLastCalledWith(['user:onyourwave']);
    expect(engine.play).toHaveBeenCalled();
  });
});

describe('lyrics toggle', () => {
  test('is remembered between launches', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    expect(store.getState().lyricsOpen).toBe(false);
    store.getState().toggleLyrics();
    expect(createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage }).getState().lyricsOpen).toBe(true);
  });
});

describe('albums, playlists, history', () => {
  test('album and playlist pages open like the artist page and go back', () => {
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine() });
    store.getState().setView('library');
    store.getState().openPlaylist('1007');
    expect(store.getState()).toMatchObject({ view: 'playlist', playlistKind: '1007' });
    store.getState().openAlbum('42');
    expect(store.getState()).toMatchObject({ view: 'album', albumId: '42' });
    store.getState().goBack();
    expect(store.getState().view).toBe('library');
  });

  test('history keeps the latest tracks first, once each, and survives a restart', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    store.getState().playList([tr('a'), tr('b'), tr('c')], 0, 'likes');
    store.getState().nextTrack();
    store.getState().jumpTo(0);
    expect(store.getState().history.map((t) => t.id)).toEqual(['a', 'b']);
    const again = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    expect(again.getState().history.map((t) => t.id)).toEqual(['a', 'b']);
  });

  test('playlists are created on top, filled with the current track and deleted', async () => {
    const source = fakeSource([]);
    source.playlists = vi.fn(async () => [{ kind: '1', title: 'Road', trackCount: 2, coverUrl: null }]);
    const store = createPlayerStore({ source, engine: fakeEngine() });
    await store.getState().loadPlaylists();
    await store.getState().createPlaylist('  Night  ');
    expect(source.createPlaylist).toHaveBeenCalledWith('Night');
    expect(store.getState().playlists!.map((p) => p.kind)).toEqual(['900', '1']);

    store.getState().playList([tr('a')], 0, 'likes');
    await store.getState().addToPlaylist('1');
    expect(source.addToPlaylist).toHaveBeenCalledWith('1', expect.objectContaining({ id: 'a' }));
    expect(store.getState().playlists!.find((p) => p.kind === '1')!.trackCount).toBe(3);
    expect(store.getState().toast).toBe('addedToPlaylist');

    await store.getState().deletePlaylist('900');
    expect(source.deletePlaylist).toHaveBeenCalledWith('900');
    expect(store.getState().playlists!.map((p) => p.kind)).toEqual(['1']);
  });

  test('an empty name creates nothing', async () => {
    const source = fakeSource([]);
    const store = createPlayerStore({ source, engine: fakeEngine() });
    await store.getState().createPlaylist('   ');
    expect(source.createPlaylist).not.toHaveBeenCalled();
  });
});

describe('resume after restart', () => {
  const memStorage = () => {
    const mem = new Map<string, string>();
    return { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
  };

  test('the queue, the track and the position come back, paused, instead of a new wave', async () => {
    const storage = memStorage();
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([]), engine, storage });
    store.getState().playList([tr('a'), tr('b'), tr('c')], 1, 'likes');
    engine.emit('time', 42.4);

    const source2 = fakeSource([[tr('w')]]);
    const engine2 = fakeEngine();
    const again = createPlayerStore({ source: source2, engine: engine2, storage });
    await again.getState().boot();
    const q = again.getState().queue!;
    expect(q.tracks.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(q.tracks[q.index].id).toBe('b');
    expect(again.getState().elapsed).toBeCloseTo(42.4);
    expect(engine2.load).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'b' }), expect.objectContaining({ startAt: 42.4 }));
    expect(engine2.play).not.toHaveBeenCalled();
    expect(source2.wave).not.toHaveBeenCalled();
  });

  test('a long queue is saved as a window around the current track, and restoring tells Yandex nothing', async () => {
    const storage = memStorage();
    const many = Array.from({ length: 1000 }, (_, i) => tr(`t${i}`));
    const first = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    first.getState().playList(many, 500, 'likes');

    const source = fakeSource([]);
    const again = createPlayerStore({ source, engine: fakeEngine(), storage });
    await again.getState().boot();
    const q = again.getState().queue!;
    expect(q.tracks.length).toBeLessThanOrEqual(301);
    expect(q.tracks[q.index].id).toBe('t500');
    expect(q.tracks[q.index + 1].id).toBe('t501');
    expect(source.events.some((e) => e.kind === 'trackStarted')).toBe(false);
  });

  test('with nothing saved it starts the wave as before', async () => {
    const source = fakeSource([[tr('w')]]);
    const store = createPlayerStore({ source, engine: fakeEngine(), storage: memStorage() });
    await store.getState().boot();
    expect(source.wave).toHaveBeenCalled();
  });

  test('a restored wave whose session expired carries on with a fresh session', async () => {
    const storage = memStorage();
    const first = createPlayerStore({ source: fakeSource([[tr('a'), tr('b'), tr('c'), tr('d')]]), engine: fakeEngine(), storage });
    await first.getState().startWave();
    first.getState().nextTrack();

    const source = fakeSource([[tr('x'), tr('y')]]);
    source.waveMore = vi.fn(async () => { throw new Error('session expired'); });
    const again = createPlayerStore({ source, engine: fakeEngine(), storage });
    await again.getState().boot();
    again.getState().nextTrack(); // now two from the end: time to fetch more
    await vi.waitFor(() => expect(again.getState().queue!.tracks.map((t) => t.id)).toContain('x'));
    expect(source.wave).toHaveBeenCalled();
    expect(again.getState().toast).toBeNull();
  });
});

describe('a wave from a track', () => {
  test('the track plays at once, then the queue becomes its wave: it first, similar ones after', async () => {
    const source = fakeSource([[tr('s1'), tr('pick'), tr('s2')], [tr('s3')]]);
    const engine = fakeEngine();
    const store = createPlayerStore({ source, engine });
    const pending = store.getState().playTrackWave(tr('pick'));
    expect(engine.loaded.at(-1)).toBe('pick'); // no waiting for the network
    await pending;
    expect(source.wave).toHaveBeenCalledWith(['track:pick']);
    const q = store.getState().queue!;
    expect(q.context).toMatchObject({ kind: 'wave', seeds: ['track:pick'] });
    expect(q.tracks.map((t) => t.id)).toEqual(['pick', 's1', 's2']);
    expect(q.index).toBe(0);
    expect(engine.loaded.filter((id) => id === 'pick')).toHaveLength(1); // not restarted
    expect(source.events.some((e) => e.kind === 'radioStarted')).toBe(true);
  });

  test('if another track was chosen meanwhile, the late wave is dropped', async () => {
    let release: (b: { sessionId: string; batchId: string; tracks: Track[] }) => void = () => {};
    const source = fakeSource([]);
    source.wave = vi.fn(() => new Promise<{ sessionId: string; batchId: string; tracks: Track[] }>((r) => { release = r; }));
    const store = createPlayerStore({ source, engine: fakeEngine() });
    const pending = store.getState().playTrackWave(tr('pick'));
    store.getState().playList([tr('other')], 0, 'likes');
    release({ sessionId: 's', batchId: 'b', tracks: [tr('x')] });
    await pending;
    expect(store.getState().queue!.tracks.map((t) => t.id)).toEqual(['other']);
  });

  test('when its session runs out it carries on with the same track wave, not My Wave', async () => {
    const source = fakeSource([[tr('a'), tr('b'), tr('c')], [tr('d'), tr('e')]]);
    source.waveMore = vi.fn(async () => { throw new Error('expired'); });
    const store = createPlayerStore({ source, engine: fakeEngine() });
    await store.getState().playTrackWave(tr('pick'));
    store.getState().nextTrack();
    store.getState().nextTrack();
    await vi.waitFor(() => expect(store.getState().queue!.tracks.map((t) => t.id)).toContain('d'));
    expect(source.wave).toHaveBeenLastCalledWith(['track:pick']);
  });
});

describe('enqueue', () => {
  test('tracks go next or last; with nothing queued they just play', () => {
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([]), engine });
    store.getState().enqueue([tr('x')], 'next');
    expect(engine.loaded.at(-1)).toBe('x');
    store.getState().enqueue([tr('a'), tr('b')], 'end');
    store.getState().enqueue([tr('n')], 'next');
    expect(upcoming(store.getState().queue!).map((t) => t.id).slice(0, 3)).toEqual(['n', 'a', 'b']);
    expect(engine.preload).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'n' }));
  });
});

describe('errors name their service', () => {
  test('a SoundCloud failure says SoundCloud, anything else Yandex', () => {
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine() });
    store.getState().fail({ kind: 'network', message: 'soundcloud: connect timeout' });
    expect(store.getState().toast).toBe('errorNetworkSc');
    store.getState().fail({ kind: 'network', message: 'timeout' });
    expect(store.getState().toast).toBe('errorNetwork');
  });

  test('a SoundCloud refusal is not called a lost connection', () => {
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine() });
    store.getState().fail({ kind: 'api', message: 'soundcloud-blocked: PUT /users/7/track_likes/42' });
    expect(store.getState().toast).toBe('scBlocked');
    store.getState().fail({ kind: 'api', message: 'soundcloud 403 Forbidden: POST /playlists' });
    expect(store.getState().toast).toBe('scRefused');
  });
});

describe('Spiky', () => {
  test('hopping on lyrics and its colour are settings that survive a restart', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    expect(store.getState()).toMatchObject({ spikyHop: true, spikyColor: 'orange', spikyFollow: 'words' });
    store.getState().setSpikyHop(false);
    store.getState().setSpikyColor('cover');
    store.getState().setSpikyFollow('beat');
    const again = createPlayerStore({ source: fakeSource([]), engine: fakeEngine(), storage });
    expect(again.getState()).toMatchObject({ spikyHop: false, spikyColor: 'cover', spikyFollow: 'beat' });
  });

  test('a like and a dislike leave a cue for Spiky to react to', async () => {
    const store = createPlayerStore({ source: fakeSource([]), engine: fakeEngine() });
    store.getState().playList([tr('a'), tr('b')], 0, 'likes');
    await store.getState().toggleLike();
    expect(store.getState().cue).toMatchObject({ kind: 'like' });
    const first = store.getState().cue!.id;
    await store.getState().toggleLike(); // un-liking is no reason to celebrate
    expect(store.getState().cue!.id).toBe(first);
    await store.getState().dislike();
    expect(store.getState().cue).toMatchObject({ kind: 'dislike' });
    expect(store.getState().cue!.id).toBeGreaterThan(first);
  });
});

describe('broken tracks', () => {
  test('a failing track is skipped without starting playback that was paused', () => {
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([]), engine });
    store.getState().playList([tr('a'), tr('b'), tr('c')], 0, 'likes');
    store.getState().togglePlay(); // pause
    vi.mocked(engine.play).mockClear();
    engine.emit('error');
    expect(store.getState().queue!.index).toBe(1);
    expect(store.getState().playing).toBe(false);
    expect(engine.play).not.toHaveBeenCalled();
  });

  test('several failures in a row stop instead of running through the whole queue', () => {
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([]), engine });
    store.getState().playList(Array.from({ length: 10 }, (_, i) => tr(`t${i}`)), 0, 'likes');
    for (let i = 0; i < 8; i++) engine.emit('error');
    expect(store.getState().queue!.index).toBeLessThanOrEqual(3);
    expect(store.getState().playing).toBe(false);
  });
});

describe('DJ mix', () => {
  const faded = (id: string): Track => ({ ...tr(id), fade: { inStart: 1.5, inStop: 3, outStart: 190, outStop: 194 } });

  test('with mixing on, the next track starts at its sound while the current one fades out', () => {
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([]), engine });
    store.getState().setDjMix(true);
    store.getState().playList([faded('a'), faded('b')], 0, 'likes');
    engine.emit('time', 185);
    expect(engine.loaded.at(-1)).toBe('a');
    engine.emit('time', 190.2);
    expect(engine.loaded.at(-1)).toBe('b');
    expect(engine.load).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'b' }), { crossfade: 4, startAt: 1.5 });
    engine.emit('time', 190.5); // a late report from the old track must not mix again
    expect(engine.loaded.filter((x) => x === 'b')).toHaveLength(1);
  });

  test('with mixing off nothing happens before the end', () => {
    const engine = fakeEngine();
    const store = createPlayerStore({ source: fakeSource([]), engine });
    store.getState().playList([faded('a'), faded('b')], 0, 'likes');
    engine.emit('time', 191);
    expect(engine.loaded.at(-1)).toBe('a');
  });
});
