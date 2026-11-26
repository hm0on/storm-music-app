/* What an AI agent can do with the player (served over MCP by the Rust core): search both
   services, play and queue tracks, build a queue from a list of requests, control playback.
   Every action goes through the same store as the buttons, so the agent drives this player.
   Tracks are addressed by id; an agent learns ids from search, likes, playlists or the queue
   (ids it never saw are refused, so it cannot play a made-up one). */
import { current, upcoming } from './queue';
import { favoritesKind, favoritesOf, serviceOf, type ServiceName } from './services';
import type { PlayerStore } from './store';
import type { Source } from './ports';
import type { Track } from './types';

type Schema = { type: 'object'; properties: Record<string, unknown>; required?: string[] };
export type ToolDefinition = { name: string; description: string; inputSchema: Schema };

const SERVICE = { type: 'string', enum: ['all', 'yandex', 'soundcloud'], description: 'Which service; default all connected ones.' };
const IDS = { type: 'array', items: { type: 'string' }, description: 'Track ids from search, liked_tracks, playlists or get_queue.' };

export const AGENT_TOOLS: ToolDefinition[] = [
  { name: 'search', description: 'Search tracks and artists on Yandex Music and/or SoundCloud. Returns track ids to play or queue.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, service: SERVICE, limit: { type: 'number', description: 'Tracks to return (default 10).' } }, required: ['query'] } },
  { name: 'now_playing', description: 'The current track, whether it is playing, and the position.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_queue', description: 'The current track and what plays next.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', description: 'Upcoming tracks to return (default 20).' } } } },
  { name: 'play', description: 'Play tracks now. One id with with_similar (default true) plays it and then a wave of similar tracks; several ids play as a list.',
    inputSchema: { type: 'object', properties: { track_ids: IDS, with_similar: { type: 'boolean' } }, required: ['track_ids'] } },
  { name: 'add_to_queue', description: 'Put tracks right after the current one ("next") or at the end ("end", default).',
    inputSchema: { type: 'object', properties: { track_ids: IDS, position: { type: 'string', enum: ['next', 'end'] } }, required: ['track_ids'] } },
  { name: 'build_queue', description: 'Build a queue from requests like "Artist - Title": each is searched and its best match queued. mode "replace" (default) plays the new queue, "append" adds it at the end. Reports requests with no match.',
    inputSchema: { type: 'object', properties: { queries: { type: 'array', items: { type: 'string' } }, service: SERVICE, mode: { type: 'string', enum: ['replace', 'append'] } }, required: ['queries'] } },
  { name: 'control', description: 'Playback: play, pause, toggle, next, previous, like, unlike, dislike, seek (value = seconds), volume (value = 0..1).',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['play', 'pause', 'toggle', 'next', 'previous', 'like', 'unlike', 'dislike', 'seek', 'volume'] }, value: { type: 'number' } }, required: ['action'] } },
  { name: 'start_wave', description: 'Start an endless wave: My Wave (Yandex), the SoundCloud wave, or a wave from one track (track_id).',
    inputSchema: { type: 'object', properties: { service: { type: 'string', enum: ['yandex', 'soundcloud'] }, track_id: { type: 'string' } } } },
  { name: 'liked_tracks', description: "The user's liked tracks.", inputSchema: { type: 'object', properties: { service: SERVICE, limit: { type: 'number' } } } },
  { name: 'playlists', description: "The user's playlists (including Favorites of each service).", inputSchema: { type: 'object', properties: {} } },
  { name: 'play_playlist', description: 'Play a playlist by its kind (from playlists).',
    inputSchema: { type: 'object', properties: { kind: { type: 'string' }, shuffle: { type: 'boolean' } }, required: ['kind'] } },
];

type Args = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const service = (v: unknown): ServiceName | undefined => (v === 'yandex' || v === 'soundcloud' ? v : undefined);

export const createAgentTools = (store: PlayerStore, source: Source & { searchIn?: (s: ServiceName, q: string) => Promise<{ tracks: Track[]; artists: { id: string; name: string }[] }> }) => {
  const known = new Map<string, Track>();
  const remember = (ts: Track[]) => { for (const t of ts) known.set(t.id, t); return ts; };
  const brief = (t: Track) => ({ id: t.id, title: t.title, artists: t.artists, service: serviceOf(t), durationSec: Math.round(t.durationMs / 1000), liked: t.liked });
  const lookup = (ids: string[]) => {
    // the queue and likes count as seen too
    const q = store.getState().queue;
    if (q) remember(q.tracks);
    remember(store.getState().likes ?? []);
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length) throw new Error(`Unknown track id(s): ${missing.join(', ')}. Use search (or liked_tracks / get_queue) to find ids first.`);
    return ids.map((id) => known.get(id)!);
  };
  const searchIn = (q: string, s?: ServiceName) => (s && source.searchIn ? source.searchIn(s, q) : source.search(q));

  const tools: Record<string, (a: Args) => Promise<unknown>> = {
    async search(a) {
      const query = str(a.query)?.trim();
      if (!query) throw new Error('query is required');
      const r = await searchIn(query, service(a.service));
      return {
        tracks: remember(r.tracks.slice(0, num(a.limit) ?? 10)).map(brief),
        artists: r.artists.slice(0, 5).map((x) => ({ id: x.id, name: x.name, service: serviceOf(x.id) })),
      };
    },
    async now_playing() {
      const s = store.getState();
      return { playing: s.playing, track: s.queue ? brief(current(s.queue)) : null, positionSec: Math.round(s.elapsed), volume: s.volume };
    },
    async get_queue(a) {
      const q = store.getState().queue;
      if (!q) return { current: null, upcoming: [] };
      return { current: brief(current(q)), upcoming: remember(upcoming(q)).slice(0, num(a.limit) ?? 20).map(brief) };
    },
    async play(a) {
      const tracks = lookup(strs(a.track_ids));
      if (!tracks.length) throw new Error('track_ids is required');
      if (tracks.length === 1 && a.with_similar !== false) await store.getState().playTrackWave(tracks[0]);
      else store.getState().playList(tracks, 0, 'search');
      return { playing: tracks.map(brief) };
    },
    async add_to_queue(a) {
      const tracks = lookup(strs(a.track_ids));
      store.getState().enqueue(tracks, a.position === 'next' ? 'next' : 'end');
      return { added: tracks.map(brief), position: a.position === 'next' ? 'next' : 'end' };
    },
    async build_queue(a) {
      const queries = strs(a.queries).map((q) => q.trim()).filter(Boolean);
      if (!queries.length) throw new Error('queries is required');
      const found: Track[] = [];
      const notFound: string[] = [];
      for (const q of queries) {
        const best = (await searchIn(q, service(a.service))).tracks[0];
        if (best) found.push(best);
        else notFound.push(q);
      }
      remember(found);
      if (found.length) {
        if (a.mode === 'append') store.getState().enqueue(found, 'end');
        else store.getState().playList(found, 0, 'search');
      }
      return { queued: found.map(brief), notFound };
    },
    async control(a) {
      const s = store.getState();
      const v = num(a.value);
      switch (a.action) {
        case 'play': if (!s.playing) s.togglePlay(); break;
        case 'pause': if (s.playing) s.togglePlay(); break;
        case 'toggle': s.togglePlay(); break;
        case 'next': s.nextTrack(); break;
        case 'previous': s.prevTrack(); break;
        case 'like': if (s.queue && !current(s.queue).liked) await s.toggleLike(); break;
        case 'unlike': if (s.queue && current(s.queue).liked) await s.toggleLike(); break;
        case 'dislike': await s.dislike(); break;
        case 'seek': if (v === undefined) throw new Error('value (seconds) is required'); s.seekTo(v); break;
        case 'volume': if (v === undefined) throw new Error('value (0..1) is required'); s.setVolume(Math.min(1, Math.max(0, v))); break;
        default: throw new Error(`unknown action: ${String(a.action)}`);
      }
      return tools.now_playing({});
    },
    async start_wave(a) {
      const id = str(a.track_id);
      if (id) await store.getState().playTrackWave(lookup([id])[0]);
      else {
        const s = service(a.service);
        if (s) store.getState().setWaveService(s);
        await store.getState().playDefaultWave();
      }
      return tools.now_playing({});
    },
    async liked_tracks(a) {
      if (!store.getState().likes) await store.getState().loadLikes();
      const s = service(a.service);
      const list = (store.getState().likes ?? []).filter((t) => !s || serviceOf(t) === s);
      return { tracks: remember(list).slice(0, num(a.limit) ?? 50).map(brief), total: list.length };
    },
    async playlists() {
      const { services } = store.getState();
      const favorites = (['yandex', 'soundcloud'] as const).filter((s) => services[s].connected)
        .map((s) => ({ kind: favoritesKind(s), title: `Favorites (${s})`, trackCount: null, service: s }));
      const lists = (await source.playlists()).map((p) => ({ kind: p.kind, title: p.title, trackCount: p.trackCount, service: serviceOf(p.kind) }));
      return { playlists: [...favorites, ...lists] };
    },
    async play_playlist(a) {
      const kind = str(a.kind);
      if (!kind) throw new Error('kind is required');
      const fav = favoritesOf(kind);
      if (fav && !store.getState().likes) await store.getState().loadLikes();
      const tracks = fav ? (store.getState().likes ?? []).filter((t) => serviceOf(t) === fav) : await source.playlistTracks(kind);
      if (!tracks.length) throw new Error('that playlist is empty');
      remember(tracks);
      store.getState().playList(tracks, a.shuffle ? Math.floor(Math.random() * tracks.length) : 0, 'playlist');
      if (a.shuffle && !store.getState().queue?.shuffle) store.getState().toggleShuffle();
      return { playing: tracks.length };
    },
  };

  return {
    definitions: AGENT_TOOLS,
    async call(name: string, args: Args) {
      const tool = tools[name];
      if (!tool) throw new Error(`Unknown tool: ${name}`);
      return tool(args ?? {});
    },
  };
};
