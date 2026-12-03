/* App state and playback actions. The store owns the queue and talks to the music Source and the
   audio Engine; components only read state and call actions. */
import { createStore } from 'zustand/vanilla';
import { SC_WAVE, serviceOf, type Connected, type ServiceName } from './services';
import type { Engine, Playlist, Source } from './ports';
import { advanceOnEnd, appendWave, current, insertTracks, listQueue, needsMoreWave, next, prev, setRepeat, setShuffle, upcoming, waveQueue } from './queue';
import type { ListSource, QueueState, Track } from './types';

export type SpikyColor = 'orange' | 'cover';
export type SpikyFollow = 'words' | 'beat';
export type { Engine, Source, WaveEvent, Artist, ArtistPage, Album, AlbumPage, Playlist, WaveSettings, WaveOption } from './ports';

export type View = 'now' | 'library' | 'queue' | 'settings' | 'artist' | 'album' | 'playlist';
const PAGES: View[] = ['artist', 'album', 'playlist'];
export type Lang = 'en' | 'ru';
export type Intensity = 'calm' | 'normal' | 'vivid';
export type ColorMode = 'cover' | 'amber';
export type VisualStyle = 'pixels' | 'blob' | 'liquid' | 'echo' | 'waves' | 'shore';
export type Quality = 'lossless' | 'hq' | 'nq';
export type Status = 'boot' | 'login' | 'ready';

export type ServiceInfo = { connected: boolean; login: string | null };

export type PlayerState = {
  status: Status;
  /** Which music services are signed in. */
  services: Record<ServiceName, ServiceInfo>;
  /** A service being connected right now (the UI shows its sign-in). */
  connecting: ServiceName | null;
  /** Whose wave the wave button plays when both are connected. */
  waveService: ServiceName;
  view: View;
  sidebar: boolean;
  lang: Lang;
  intensity: Intensity;
  colorMode: ColorMode;
  visualStyle: VisualStyle;
  quality: Quality;
  /** Shift of the visuals against the sound, ms (positive = later, e.g. for Bluetooth). */
  visualOffsetMs: number;
  volume: number;
  muted: boolean;
  playing: boolean;
  elapsed: number;
  queue: QueueState | null;
  likes: Track[] | null;
  /** The user's playlists, once loaded (newest created first). */
  playlists: Playlist[] | null;
  toast: string | null;
  /** The artist page being shown (view 'artist'). */
  artistId: string | null;
  albumId: string | null;
  playlistKind: string | null;
  /** Recently played, newest first (kept on this computer). */
  history: Track[];
  /** Chosen wave settings, one seed per group (activity, diversity, moodEnergy, language). */
  waveOptions: Record<string, string>;
  /** Synced lyrics shown next to the cover. */
  lyricsOpen: boolean;
  /** DJ-style mixing between tracks, using Yandex's fade points. */
  djMix: boolean;
  /** Spiky leaves its button to hop along the lyrics. */
  spikyHop: boolean;
  /** Spiky's colour: its own orange, or the interface colour taken from the cover. */
  spikyColor: SpikyColor;
  /** On the lyrics it follows the words being sung, or hops left and right on the beat. */
  spikyFollow: SpikyFollow;
  /** Something Spiky reacts to (a like, a dislike, five taps); `id` grows with each new one. */
  cue: { kind: 'like' | 'dislike' | 'jump'; id: number } | null;

  startWave(seeds?: string[], opts?: { autoplay?: boolean }): Promise<void>;
  /** Play this track now; the queue then becomes a wave from it (it first, similar ones after). */
  playTrackWave(track: Track): Promise<void>;
  playList(tracks: Track[], index: number, source: ListSource): void;
  playAlbum(albumId: string): Promise<void>;
  openArtist(id: string): void;
  openAlbum(id: string): void;
  openPlaylist(kind: string): void;
  /** Leave the artist page for the view it was opened from. */
  goBack(): void;
  togglePlay(): void;
  nextTrack(): void;
  jumpTo(trackIndex: number): void;
  prevTrack(): void;
  seekTo(sec: number): void;
  /** Move the playhead display while dragging; the real seek happens once in endScrub(). */
  scrub(sec: number): void;
  endScrub(): void;
  setVolume(v: number): void;
  toggleMute(): void;
  toggleShuffle(): void;
  cycleRepeat(): void;
  toggleLike(): Promise<void>;
  /** Never this track again: tell Yandex, tell the wave, skip it. */
  dislike(): Promise<void>;
  setWaveOption(group: string, seed: string | null): Promise<void>;
  /** My Wave with no tuning: clears every option and starts playing it. */
  playDefaultWave(): Promise<void>;
  /** Put tracks next or last in the queue (or just play them when nothing is queued). */
  enqueue(tracks: Track[], where: 'next' | 'end'): void;
  setWaveService(s: ServiceName): void;
  /** Start signing in: SoundCloud opens its window; Yandex shows its code in the UI. */
  connect(s: ServiceName): Promise<void>;
  /** A sign-in finished (the Yandex code was confirmed, or SoundCloud's window reported back). */
  connected(s: ServiceName): Promise<void>;
  cancelConnect(): void;
  disconnect(s: ServiceName): Promise<void>;
  toggleLyrics(): void;
  setDjMix(on: boolean): void;
  setSpikyHop(on: boolean): void;
  setSpikyColor(c: SpikyColor): void;
  setSpikyFollow(f: SpikyFollow): void;
  /** Five quick taps on Spiky: it jumps. */
  poke(): void;
  loadLikes(): Promise<void>;
  loadPlaylists(): Promise<void>;
  /** Creates an empty private playlist; resolves to it (null if nothing was created). */
  createPlaylist(title: string, service?: ServiceName): Promise<Playlist | null>;
  deletePlaylist(kind: string): Promise<void>;
  /** Adds the playing track to a playlist. */
  addToPlaylist(kind: string): Promise<void>;
  setView(v: View): void;
  toggleSidebar(): void;
  setLang(l: Lang): void;
  setIntensity(i: Intensity): void;
  setColorMode(c: ColorMode): void;
  setVisualStyle(v: VisualStyle): void;
  setQuality(q: Quality): void;
  setVisualOffset(ms: number): void;
  showToast(message: string): void;
  /** First start: the login screen without a token, otherwise straight into the wave. */
  boot(): Promise<void>;
  /** Report a failed source call: unauthorized goes back to login, anything else is a toast. */
  fail(error: unknown): void;
};

export type AuthPort = {
  status(): Promise<boolean>;
  account(): Promise<{ login: string; hasPlus: boolean }>;
};

/** Sign-in state of both services (the app passes the real one; tests a fake). */
export type ServicesPort = {
  status(): Promise<Connected>;
  account(s: ServiceName): Promise<{ login: string; hasPlus?: boolean }>;
  logout(s: ServiceName): Promise<void>;
  /** Opens SoundCloud's sign-in; true once signed in. */
  connectSoundcloud(): Promise<boolean>;
  cancelSoundcloud(): void;
};

export type Deps = {
  source: Source;
  engine: Engine;
  /** Yandex only (older setup): kept for tests; `services` replaces it. */
  auth?: AuthPort;
  services?: ServicesPort;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
};


const KEYS = { lang: 'storm:lang', volume: 'storm:volume', intensity: 'storm:intensity', color: 'storm:color', sidebar: 'storm:sidebar', quality: 'storm:quality', offset: 'storm:visualOffset', style: 'storm:visualStyle', wave: 'storm:waveOptions', lyrics: 'storm:lyrics', history: 'storm:history', mix: 'storm:djMix', waveService: 'storm:waveService', spikyHop: 'storm:spikyHop', spikyColor: 'storm:spikyColor', spikyFollow: 'storm:spikyFollow', queue: 'storm:queue', position: 'storm:position' };
const HISTORY_SIZE = 50;
/** How Yandex's wave names a track in its queue and feedback: `id:albumId`. */
const waveId = (t: Track) => (t.albumId ? `${t.id}:${t.albumId}` : t.id);
const POSITION_SAVE_S = 5; // how often the playhead is written down
const SAVE_BEHIND = 20; // a saved queue keeps this many played tracks…
const SAVE_AHEAD = 280; // …and this many coming up, in play order
const MAX_ERRORS_IN_A_ROW = 3; // then stop instead of running through the queue

/* The queue as it is written down: a window around the current track, in play order. */
const queueToSave = (q: QueueState): QueueState => {
  const pos = q.order.indexOf(q.index);
  if (pos < 0 || (pos <= SAVE_BEHIND && q.order.length - pos <= SAVE_AHEAD + 1)) return q;
  const from = Math.max(0, pos - SAVE_BEHIND);
  const tracks = q.order.slice(from, pos + SAVE_AHEAD + 1).map((i) => q.tracks[i]);
  return { ...q, tracks, order: tracks.map((_, i) => i), index: pos - from };
};

const isQueue = (v: unknown): v is QueueState => {
  const q = v as QueueState | null;
  return Boolean(q && Array.isArray(q.tracks) && q.tracks.length && Array.isArray(q.order) && q.order.length === q.tracks.length
    && Number.isInteger(q.index) && q.tracks[q.index] && q.context && (q.context.kind === 'wave' || q.context.kind === 'list'));
};
const WAVE_GROUPS = ['activity', 'diversity', 'moodEnergy', 'language'];
export const MY_WAVE = 'user:onyourwave';
const pick = <T extends string>(v: string | null | undefined, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly string[]).includes(v ?? '') ? (v as T) : fallback;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const REPEAT_NEXT = { off: 'all', all: 'one', one: 'off' } as const;

export const createPlayerStore = ({ source, engine, auth, services: servicesPort, storage = null }: Deps) => {
  // without a services port: Yandex only (signed in unless `auth` says otherwise)
  const port: ServicesPort | null = servicesPort ?? (auth ? {
    status: async () => ({ yandex: await auth.status(), soundcloud: false }),
    account: async () => auth.account(),
    logout: async () => {},
    connectSoundcloud: async () => false,
    cancelSoundcloud: () => {},
  } : null);
  const get = (k: string) => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
  const put = (k: string, v: string) => { try { storage?.setItem(k, v); } catch { /* private mode */ } };
  const storedVolume = parseFloat(get(KEYS.volume) ?? '');
  let fetchingMore = false;
  let scrubbing = false;
  let backView: View = 'now';
  const storedWave = (() => {
    try {
      const v = JSON.parse(get(KEYS.wave) ?? '{}');
      return v && typeof v === 'object' ? (v as Record<string, string>) : {};
    } catch {
      return {};
    }
  })();
  const savedSession = (() => {
    try {
      const queue: unknown = JSON.parse(get(KEYS.queue) ?? 'null');
      if (!isQueue(queue)) return null;
      const pos = JSON.parse(get(KEYS.position) ?? 'null') as { id?: string; t?: number } | null;
      const at = pos && pos.id === queue.tracks[queue.index].id && Number.isFinite(pos.t) ? Number(pos.t) : 0;
      return { queue, at };
    } catch {
      return null;
    }
  })();
  const storedHistory = (() => {
    try {
      const v = JSON.parse(get(KEYS.history) ?? '[]');
      return Array.isArray(v) ? (v as Track[]) : [];
    } catch {
      return [];
    }
  })();
  const waveSeeds = (opts: Record<string, string>) => [MY_WAVE, ...WAVE_GROUPS.map((g) => opts[g]).filter(Boolean)];

  const store = createStore<PlayerState>()((set, getState) => {
    const waveCtx = () => {
      const q = getState().queue;
      return q?.context.kind === 'wave' ? q.context : null;
    };

    const report = (kind: 'skip' | 'trackFinished') => {
      const ctx = waveCtx();
      const q = getState().queue;
      if (!ctx || !q) return;
      source.feedback({ kind, sessionId: ctx.sessionId, batchId: ctx.batchId, trackId: waveId(current(q)), playedSec: Math.round(engine.currentTime()) });
    };

    const fetchMoreIfNeeded = () => {
      const q = getState().queue;
      if (!q || !needsMoreWave(q) || fetchingMore || q.context.kind !== 'wave') return;
      fetchingMore = true;
      const { sessionId, seeds } = q.context;
      source.waveMore(sessionId, q.tracks.map(waveId))
        .then(({ batchId, tracks }) => {
          const latest = getState().queue;
          if (latest?.context.kind === 'wave' && latest.context.sessionId === sessionId) {
            set({ queue: appendWave(latest, tracks, batchId) });
          }
        })
        // a wave restored after a restart may outlive its session: carry on in a fresh one
        .catch((e) => source.wave(seeds ?? waveSeeds(getState().waveOptions)).then((b) => {
          const latest = getState().queue;
          if (latest?.context.kind !== 'wave' || latest.context.sessionId !== sessionId) return;
          const q = appendWave(latest, b.tracks, b.batchId);
          set({ queue: { ...q, context: { ...latest.context, sessionId: b.sessionId, batchId: b.batchId } } });
        }).catch(() => getState().fail(e)))
        .finally(() => { fetchingMore = false; });
    };

    /* Make `q` current: load its track, start playing, preload the next one. */
    const remember = (t: Track) => {
      const history = [t, ...getState().history.filter((x) => x.id !== t.id)].slice(0, HISTORY_SIZE);
      set({ history });
      put(KEYS.history, JSON.stringify(history));
    };

    type EnterOptions = { autoplay?: boolean; mix?: { crossfade: number; startAt: number }; startAt?: number; restore?: boolean };
    const enter = (q: QueueState, { autoplay = true, mix, startAt, restore = false }: EnterOptions = {}) => {
      set({ queue: q, elapsed: startAt ?? 0, playing: autoplay ? true : getState().playing });
      remember(current(q));
      // a restored session is only shown paused: Yandex hears about it once it really plays
      if (q.context.kind === 'wave' && !restore) {
        source.feedback({ kind: 'trackStarted', sessionId: q.context.sessionId, batchId: q.context.batchId, trackId: waveId(current(q)) });
      }
      if (mix) engine.load(current(q), mix);
      else if (startAt) engine.load(current(q), { startAt });
      else engine.load(current(q));
      if (getState().playing) engine.play();
      engine.preload(upcoming(q)[0] ?? null);
      fetchMoreIfNeeded();
    };

    /** The service whose wave the wave button plays: the chosen one if connected, else the other. */
    const waveServiceNow = (): ServiceName => {
      const { waveService, services } = getState();
      if (services[waveService].connected) return waveService;
      return waveService === 'yandex' ? 'soundcloud' : 'yandex';
    };
    const startDefaultWave = async (autoplay: boolean) => {
      try {
        if (waveServiceNow() === 'soundcloud') await getState().startWave([SC_WAVE], { autoplay });
        else await getState().startWave(waveSeeds(getState().waveOptions), { autoplay });
      } catch (e) {
        getState().fail(e);
      }
    };
    /** Logins (shown in Settings); a Yandex account without Plus gets a note. */
    const refreshAccounts = async () => {
      if (!port) return;
      for (const s of ['yandex', 'soundcloud'] as ServiceName[]) {
        if (!getState().services[s].connected) continue;
        try {
          const a = await port.account(s);
          set({ services: { ...getState().services, [s]: { connected: true, login: a.login } } });
          if (s === 'yandex' && a.hasPlus === false) getState().showToast('noPlus');
        } catch (e) {
          getState().fail(e);
        }
      }
    };
    /** A service is gone (signed out, or its login expired): carry on with the other one, or ask to connect. */
    const lose = (s: ServiceName, expired: boolean) => {
      const services = { ...getState().services, [s]: { connected: false, login: null } };
      set({ services, likes: null, playlists: null, connecting: null });
      const other: ServiceName = s === 'yandex' ? 'soundcloud' : 'yandex';
      const q = getState().queue;
      if (!services[other].connected) {
        engine.pause();
        set({ status: 'login', queue: null, playing: false, toast: expired ? 'sessionExpired' : null });
        return;
      }
      if (expired) getState().showToast('sessionExpired');
      if (q && serviceOf(current(q)) === s) {
        engine.pause();
        set({ queue: null, playing: false });
        void startDefaultWave(false);
      }
    };

    const cue = (kind: 'like' | 'dislike' | 'jump') => set({ cue: { kind, id: (getState().cue?.id ?? 0) + 1 } });

    const replaceCurrent = (fn: (t: Track) => Track) => {
      const q = getState().queue;
      if (!q) return;
      const tracks = q.tracks.slice();
      tracks[q.index] = fn(tracks[q.index]);
      set({ queue: { ...q, tracks } });
    };

    let errorsInARow = 0;
    engine.on('playing', () => {
      errorsInARow = 0;
      set({ playing: true });
    });
    engine.on('paused', () => set({ playing: false }));
    // DJ mix: when the playing track reaches its fade-out, start the next one under it
    let mixArmed = true;
    const maybeMix = (time: number) => {
      const q = getState().queue;
      if (!q || !getState().djMix || !getState().playing) return;
      const fade = current(q).fade;
      if (!fade || fade.outStart <= 0) return;
      if (time < fade.outStart - 1) mixArmed = true; // this track is genuinely before its fade
      if (!mixArmed || time < fade.outStart) return;
      const n = advanceOnEnd(q);
      if (!n || n === 'restart') return;
      mixArmed = false;
      const ctx = waveCtx();
      if (ctx) source.feedback({ kind: 'trackFinished', sessionId: ctx.sessionId, batchId: ctx.batchId, trackId: waveId(current(q)), playedSec: Math.round(time) });
      const crossfade = clamp(fade.outStop - fade.outStart, 1, 8);
      enter(n, { mix: { crossfade, startAt: current(n).fade?.inStart ?? 0 } });
    };
    let savedAt = -Infinity;
    const savePosition = (time: number) => {
      const q = getState().queue;
      if (!q) return;
      savedAt = time;
      put(KEYS.position, JSON.stringify({ id: current(q).id, t: Math.round(time * 10) / 10 }));
    };
    engine.on('time', (t) => {
      const time = Number(t) || 0;
      if (!scrubbing) set({ elapsed: time });
      if (Math.abs(time - savedAt) >= POSITION_SAVE_S) savePosition(time);
      maybeMix(time);
    });
    engine.on('paused', () => savePosition(getState().elapsed));
    engine.on('error', () => {
      const q = getState().queue;
      if (!q) return;
      getState().showToast('errorTrack');
      const n = next(q);
      // skip a broken track, keeping play/pause as it was; offline, everything fails: stop
      // (the count resets only once a track really plays)
      if (n && ++errorsInARow < MAX_ERRORS_IN_A_ROW) enter(n, { autoplay: getState().playing });
      else {
        set({ playing: false });
        engine.pause();
      }
    });
    engine.on('ended', () => {
      const q = getState().queue;
      if (!q) return;
      const ctx = waveCtx();
      if (ctx) source.feedback({ kind: 'trackFinished', sessionId: ctx.sessionId, batchId: ctx.batchId, trackId: waveId(current(q)), playedSec: Math.round(current(q).durationMs / 1000) });
      const n = advanceOnEnd(q);
      if (n === 'restart') {
        engine.seek(0);
        engine.play();
      } else if (n) {
        enter(n);
      } else {
        set({ playing: false });
        engine.pause();
      }
    });

    return {
      status: 'boot',
      services: { yandex: { connected: !port, login: null }, soundcloud: { connected: false, login: null } },
      connecting: null,
      waveService: get(KEYS.waveService) === 'soundcloud' ? 'soundcloud' : 'yandex',
      view: 'now',
      sidebar: get(KEYS.sidebar) === 'open',
      lang: pick(get(KEYS.lang), ['en', 'ru'], 'ru'),
      intensity: pick(get(KEYS.intensity), ['calm', 'normal', 'vivid'], 'normal'),
      colorMode: pick(get(KEYS.color), ['cover', 'amber'], 'cover'),
      visualStyle: pick(get(KEYS.style), ['pixels', 'blob', 'liquid', 'echo', 'waves', 'shore'], 'pixels'),
      quality: pick(get(KEYS.quality), ['lossless', 'hq', 'nq'], 'lossless'),
      visualOffsetMs: clamp(Number(get(KEYS.offset)) || 0, -300, 500),
      volume: Number.isFinite(storedVolume) ? clamp(storedVolume, 0, 1) : 0.72,
      muted: false,
      playing: false,
      elapsed: 0,
      queue: null,
      likes: null,
      playlists: null,
      toast: null,
      artistId: null,
      albumId: null,
      playlistKind: null,
      history: storedHistory,
      waveOptions: storedWave,
      lyricsOpen: get(KEYS.lyrics) === 'on',
      djMix: get(KEYS.mix) === 'on',
      spikyHop: get(KEYS.spikyHop) !== 'off',
      spikyColor: get(KEYS.spikyColor) === 'cover' ? 'cover' : 'orange',
      spikyFollow: get(KEYS.spikyFollow) === 'beat' ? 'beat' : 'words',
      cue: null,

      async startWave(seeds, { autoplay = true } = {}) {
        const batch = await source.wave(seeds);
        if (!batch.tracks.length) return;
        source.feedback({ kind: 'radioStarted', sessionId: batch.sessionId, batchId: batch.batchId });
        // anything but My Wave remembers its seeds (a SoundCloud wave, a wave from a track)
        enter(waveQueue(batch.sessionId, batch.batchId, batch.tracks, seeds && seeds[0] !== MY_WAVE ? seeds : undefined), { autoplay });
      },

      async playTrackWave(track) {
        // sound right away; the wave follows when Yandex answers
        enter(listQueue([track], 0, 'search'));
        const seeds = [`track:${track.id}`];
        try {
          const batch = await source.wave(seeds);
          const q = getState().queue;
          if (!q || q.tracks.length !== 1 || current(q).id !== track.id) return; // something else was chosen meanwhile
          const similar = batch.tracks.filter((t) => t.id !== track.id);
          if (!similar.length) return;
          const wave = waveQueue(batch.sessionId, batch.batchId, [current(q), ...similar], seeds);
          set({ queue: wave });
          source.feedback({ kind: 'radioStarted', sessionId: batch.sessionId, batchId: batch.batchId });
          source.feedback({ kind: 'trackStarted', sessionId: batch.sessionId, batchId: batch.batchId, trackId: waveId(track) });
          engine.preload(upcoming(wave)[0] ?? null);
        } catch {
          // no wave: the track still plays on its own
        }
      },

      playList(tracks, index, from) {
        if (!tracks.length) return;
        enter(listQueue(tracks, clamp(index, 0, tracks.length - 1), from));
      },

      async playAlbum(albumId) {
        try {
          getState().playList(await source.albumTracks(albumId), 0, 'album');
        } catch (e) {
          getState().fail(e);
        }
      },

      openArtist(id) {
        if (!PAGES.includes(getState().view)) backView = getState().view;
        set({ view: 'artist', artistId: id });
      },

      openAlbum(id) {
        if (!PAGES.includes(getState().view)) backView = getState().view;
        set({ view: 'album', albumId: id });
      },

      openPlaylist(kind) {
        if (!PAGES.includes(getState().view)) backView = getState().view;
        set({ view: 'playlist', playlistKind: kind });
      },

      goBack() {
        set({ view: backView });
      },

      togglePlay() {
        const playing = !getState().playing;
        set({ playing });
        if (playing) engine.play();
        else engine.pause();
      },

      nextTrack() {
        const q = getState().queue;
        if (!q) return;
        const n = next(q);
        if (!n) return;
        report('skip');
        enter(n, { autoplay: false });
      },

      jumpTo(trackIndex) {
        const q = getState().queue;
        if (!q || trackIndex === q.index || !q.tracks[trackIndex]) return;
        report('skip');
        enter({ ...q, index: trackIndex }, { autoplay: false });
      },

      prevTrack() {
        const q = getState().queue;
        if (!q) return;
        const { q: p, restart } = prev(q, engine.currentTime());
        if (restart) getState().seekTo(0);
        else enter(p, { autoplay: false });
      },

      seekTo(sec) {
        const q = getState().queue;
        if (!q) return;
        const s = clamp(sec, 0, Math.max(0, current(q).durationMs / 1000 - 0.05));
        engine.seek(s);
        set({ elapsed: s });
      },

      scrub(sec) {
        const q = getState().queue;
        if (!q) return;
        scrubbing = true;
        set({ elapsed: clamp(sec, 0, Math.max(0, current(q).durationMs / 1000 - 0.05)) });
      },

      endScrub() {
        if (!scrubbing) return;
        scrubbing = false;
        getState().seekTo(getState().elapsed);
      },

      setVolume(v) {
        const volume = clamp(v, 0, 1);
        set({ volume, muted: false });
        put(KEYS.volume, volume.toFixed(2));
        engine.setVolume(volume, false);
      },

      toggleMute() {
        const { volume, muted } = getState();
        if (volume === 0) set({ volume: 0.5, muted: false });
        else set({ muted: !muted });
        engine.setVolume(getState().volume, getState().muted);
      },

      toggleShuffle() {
        const q = getState().queue;
        if (!q) return;
        const s = setShuffle(q, !q.shuffle);
        set({ queue: s });
        engine.preload(upcoming(s)[0] ?? null);
      },

      cycleRepeat() {
        const q = getState().queue;
        if (q) set({ queue: setRepeat(q, REPEAT_NEXT[q.repeat]) });
      },

      async toggleLike() {
        const q = getState().queue;
        if (!q) return;
        const t = current(q);
        const on = !t.liked;
        replaceCurrent((x) => ({ ...x, liked: on }));
        if (on) cue('like');
        const ctx = waveCtx();
        // the wave learns from likes as the website's does
        if (ctx) source.feedback({ kind: on ? 'like' : 'unlike', sessionId: ctx.sessionId, batchId: ctx.batchId, trackId: waveId(t) });
        try {
          await source.setLiked(t, on);
          const likes = getState().likes;
          if (likes) set({ likes: on ? [{ ...t, liked: true }, ...likes] : likes.filter((x) => x.id !== t.id) });
        } catch (e) {
          replaceCurrent((x) => ({ ...x, liked: !on }));
          getState().fail(e);
          // the answer may have been lost while the like itself went through: show what the service has
          try {
            const likes = await source.likes();
            const liked = likes.some((x) => x.id === t.id);
            set({ likes });
            replaceCurrent((x) => (x.id === t.id ? { ...x, liked } : x));
          } catch {
            // the list stays as it was
          }
        }
      },

      async dislike() {
        const q = getState().queue;
        if (!q) return;
        const t = current(q);
        cue('dislike');
        const ctx = waveCtx();
        if (ctx) source.feedback({ kind: 'dislike', sessionId: ctx.sessionId, batchId: ctx.batchId, trackId: waveId(t), playedSec: Math.round(engine.currentTime()) });
        const n = next(q);
        if (n) enter(n, { autoplay: false });
        try {
          await source.dislike(t);
        } catch (e) {
          getState().fail(e);
        }
      },

      async setWaveOption(group, seed) {
        const waveOptions = { ...getState().waveOptions };
        if (seed) waveOptions[group] = seed;
        else delete waveOptions[group];
        set({ waveOptions });
        put(KEYS.wave, JSON.stringify(waveOptions));
        try {
          await getState().startWave(waveSeeds(waveOptions), { autoplay: getState().playing });
        } catch (e) {
          getState().fail(e);
        }
      },

      async playDefaultWave() {
        if (waveServiceNow() === 'soundcloud') return startDefaultWave(true);
        set({ waveOptions: {} });
        put(KEYS.wave, JSON.stringify({}));
        await startDefaultWave(true);
      },

      enqueue(tracks, where) {
        if (!tracks.length) return;
        const q = getState().queue;
        if (!q) {
          enter(listQueue(tracks, 0, 'search'));
          return;
        }
        const nq = insertTracks(q, tracks, where);
        set({ queue: nq });
        engine.preload(upcoming(nq)[0] ?? null);
      },

      setWaveService(waveService) {
        set({ waveService });
        put(KEYS.waveService, waveService);
      },

      async connect(s) {
        if (s === 'yandex') {
          set({ connecting: 'yandex' }); // the UI shows the code to confirm
          return;
        }
        if (!port) return;
        set({ connecting: 'soundcloud' });
        const ok = await port.connectSoundcloud().catch(() => false);
        if (ok) await getState().connected('soundcloud');
        else if (getState().connecting === 'soundcloud') set({ connecting: null });
      },

      async connected(s) {
        set({
          connecting: null,
          services: { ...getState().services, [s]: { connected: true, login: null } },
          likes: null,
          playlists: null,
        });
        void refreshAccounts();
        if (getState().status !== 'ready') {
          set({ status: 'ready' });
          if (!getState().queue) await startDefaultWave(false);
        }
      },

      cancelConnect() {
        if (getState().connecting === 'soundcloud') port?.cancelSoundcloud();
        set({ connecting: null });
      },

      async disconnect(s) {
        try {
          await port?.logout(s);
        } catch (e) {
          getState().fail(e);
          return;
        }
        lose(s, false);
      },

      async loadPlaylists() {
        try {
          set({ playlists: await source.playlists() });
        } catch (e) {
          getState().fail(e);
        }
      },

      async createPlaylist(title, service) {
        const name = title.trim();
        if (!name) return null;
        try {
          // in the service asked for (when the source can tell them apart), else the default one
          const multi = source as Source & { createPlaylistIn?: (s: ServiceName, t: string) => Promise<Playlist> };
          const p = service && multi.createPlaylistIn ? await multi.createPlaylistIn(service, name) : await source.createPlaylist(name);
          set({ playlists: [p, ...(getState().playlists ?? [])] });
          return p;
        } catch (e) {
          getState().fail(e);
          return null;
        }
      },

      async deletePlaylist(kind) {
        try {
          await source.deletePlaylist(kind);
          set({ playlists: (getState().playlists ?? []).filter((p) => p.kind !== kind) });
        } catch (e) {
          getState().fail(e);
        }
      },

      async addToPlaylist(kind) {
        const q = getState().queue;
        if (!q) return;
        try {
          await source.addToPlaylist(kind, current(q));
          set({ playlists: (getState().playlists ?? []).map((p) => (p.kind === kind ? { ...p, trackCount: (p.trackCount ?? 0) + 1 } : p)) });
          getState().showToast('addedToPlaylist');
        } catch (e) {
          getState().fail(e);
        }
      },

      async loadLikes() {
        try {
          set({ likes: await source.likes() });
        } catch (e) {
          getState().fail(e);
        }
      },

      setView(view) { set({ view }); },
      setSpikyHop(spikyHop) {
        set({ spikyHop });
        put(KEYS.spikyHop, spikyHop ? 'on' : 'off');
      },
      setSpikyFollow(spikyFollow) {
        set({ spikyFollow });
        put(KEYS.spikyFollow, spikyFollow);
      },
      poke() { cue('jump'); },
      setSpikyColor(spikyColor) {
        set({ spikyColor });
        put(KEYS.spikyColor, spikyColor);
      },
      setDjMix(djMix) {
        set({ djMix });
        put(KEYS.mix, djMix ? 'on' : 'off');
      },

      toggleLyrics() {
        const lyricsOpen = !getState().lyricsOpen;
        set({ lyricsOpen });
        put(KEYS.lyrics, lyricsOpen ? 'on' : 'off');
      },
      toggleSidebar() {
        const sidebar = !getState().sidebar;
        set({ sidebar });
        put(KEYS.sidebar, sidebar ? 'open' : 'closed');
      },
      setLang(lang) { set({ lang }); put(KEYS.lang, lang); },
      setIntensity(intensity) { set({ intensity }); put(KEYS.intensity, intensity); },
      setColorMode(colorMode) { set({ colorMode }); put(KEYS.color, colorMode); },
      setVisualStyle(visualStyle) { set({ visualStyle }); put(KEYS.style, visualStyle); },
      setQuality(quality) { set({ quality }); put(KEYS.quality, quality); },
      setVisualOffset(ms) {
        const visualOffsetMs = clamp(Math.round(ms), -300, 500);
        set({ visualOffsetMs });
        put(KEYS.offset, String(visualOffsetMs));
      },
      showToast(toast) { set({ toast }); },

      async boot() {
        if (port) {
          const on = await port.status().catch(() => ({ yandex: false, soundcloud: false }));
          set({ services: { yandex: { connected: on.yandex, login: null }, soundcloud: { connected: on.soundcloud, login: null } } });
          if (!on.yandex && !on.soundcloud) {
            set({ status: 'login' });
            return;
          }
          void refreshAccounts();
        }
        set({ status: 'ready' });
        // pick up where the last launch stopped: same queue, same track, same second, paused
        // (if its service is still connected)
        if (savedSession && getState().services[serviceOf(current(savedSession.queue))].connected) {
          enter(savedSession.queue, { autoplay: false, startAt: savedSession.at, restore: true });
          return;
        }
        // ready to play, but wait for the user: webviews block sound before the first gesture
        await startDefaultWave(false);
      },

      fail(error) {
        const e = error as { kind?: string; message?: string } | null;
        if (e?.kind === 'unauthorized') lose('yandex', true);
        else if (e?.kind === 'sc-unauthorized') lose('soundcloud', true);
        else if (e?.message === 'scNoLikes' || e?.message === 'otherService') getState().showToast(e.message);
        // name the service that failed (SoundCloud errors say so in their message), and what went
        // wrong: its bot guard stopping a like or a playlist is not a lost connection
        else if (String(e?.message ?? '').startsWith('soundcloud-blocked')) getState().showToast('scBlocked');
        else if (e?.kind === 'api' && /^soundcloud \d{3}/.test(String(e?.message ?? ''))) getState().showToast('scRefused');
        else if (String(e?.message ?? '').toLowerCase().includes('soundcloud')) getState().showToast('errorNetworkSc');
        else getState().showToast('errorNetwork');
      },
    };
  });

  engine.setVolume(store.getState().volume, store.getState().muted);
  // every change of queue (new track, more wave, shuffle) is written down for the next launch
  store.subscribe((s, prev) => {
    if (s.queue && s.queue !== prev.queue) put(KEYS.queue, JSON.stringify(queueToSave(s.queue)));
  });
  return store;
};

export type PlayerStore = ReturnType<typeof createPlayerStore>;
