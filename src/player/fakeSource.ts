/* Offline stand-ins for the Yandex source and the audio engine: the UI runs on them in tests and
   with `?fake` in dev. Tracks are the prototype's fictional catalog. */
import type { Engine, EngineEvent, Playlist, Source, WaveEvent } from './ports';

import type { Track } from './types';

const CATALOG: [string, string, number, number, number][] = [
  ['Low Signal', 'Mira Voss', 228, 84, 62],
  ['Sodium Hours', 'The Quiet Relay', 252, 96, 88],
  ['Afterglow Telemetry (Extended Night Drive Version, Remastered)', 'Juno Kestrel', 201, 110, 352],
  ['Night Shift Cartography', 'Okoye & Lark', 304, 72, 192],
  ['Static Lullaby', 'Ines Marlowe', 178, 64, 300],
  ['Harbor Frequency', 'Teodor Ash', 276, 102, 165],
  ['Ember Protocol', 'Vela Nights', 219, 120, 30],
  ['Long Wave Goodnight', 'Saskia Oro', 370, 58, 272],
];

const fakeCover = (hue: number): string | null => {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (!g) return null;
  const grad = g.createLinearGradient(0, 0, 64, 64);
  grad.addColorStop(0, `hsl(${hue} 70% 55%)`);
  grad.addColorStop(1, `hsl(${(hue + 40) % 360} 60% 18%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return c.toDataURL('image/png');
};

export const fakeTracks = (): Track[] => CATALOG.map(([title, artist, sec, bpm, hue], i) => ({
  id: `fake-${i}`,
  albumId: null,
  title,
  artists: [artist],
  artistIds: [`artist-${CATALOG.findIndex((c) => c[1] === artist)}`],
  durationMs: sec * 1000,
  coverUrl: fakeCover(hue),
  accentColor: null,
  params: { bpm, energy: (i % 4) / 3, hue },
  loudnessLufs: null,
  liked: i % 3 === 0,
}));

export class FakeSource implements Source {
  tracks = fakeTracks();
  events: WaveEvent[] = [];
  private batch = 0;

  async wave() {
    this.batch = 0;
    return { sessionId: 'fake', batchId: 'b0', tracks: this.tracks.slice(0, 5) };
  }

  async waveMore() {
    this.batch += 1;
    const n = this.tracks.length;
    return { batchId: `b${this.batch}`, tracks: [0, 1, 2].map((k) => ({ ...this.tracks[(this.batch * 3 + k) % n], id: `fake-${this.batch}-${k}` })) };
  }

  async likes() { return this.tracks.filter((t) => t.liked); }

  async search(q: string) {
    const s = q.trim().toLowerCase();
    const tracks = this.tracks.filter((t) => t.title.toLowerCase().includes(s) || t.artists.some((a) => a.toLowerCase().includes(s)));
    const artists = [...new Set(tracks.flatMap((t) => t.artists))].map((name) => ({ id: `artist-${CATALOG.findIndex((c) => c[1] === name)}`, name, coverUrl: null }));
    return { tracks, artists };
  }

  async setLiked(t: Track, on: boolean) {
    this.tracks = this.tracks.map((x) => (x.id === t.id ? { ...x, liked: on } : x));
  }

  feedback(e: WaveEvent) { this.events.push(e); }

  async artist(id: string) {
    const i = Number(id.replace('artist-', '')) || 0;
    const name = CATALOG[i % CATALOG.length][1];
    const others = CATALOG.map((c, k) => ({ id: `artist-${k}`, name: c[1], coverUrl: this.tracks[k].coverUrl })).filter((a) => a.name !== name);
    return {
      artist: { id, name, coverUrl: this.tracks[i % CATALOG.length].coverUrl },
      genres: ['electronic', 'ambient'],
      listeners: 240618,
      likes: 151,
      popular: this.tracks.slice(0, 6),
      albums: this.tracks.slice(0, 5).map((t, k) => ({ id: `album-${k}`, title: t.title, year: 2026 - k, coverUrl: t.coverUrl, trackCount: 8, kind: k ? null : 'single' })),
      similar: others.slice(0, 6),
    };
  }

  async albumTracks() { return this.tracks.slice(2, 6); }

  private lists: Playlist[] | null = null;

  async playlists() {
    this.lists ??= [
      { kind: '1', title: 'Дорога', trackCount: 5, coverUrl: this.tracks[3].coverUrl },
      { kind: '2', title: 'Ночное', trackCount: 4, coverUrl: this.tracks[7].coverUrl },
      { kind: '3', title: 'Для игр', trackCount: 3, coverUrl: this.tracks[6].coverUrl },
    ];
    return this.lists.slice();
  }

  async createPlaylist(title: string) {
    const lists = await this.playlists();
    const p: Playlist = { kind: String(100 + lists.length), title, trackCount: 0, coverUrl: null };
    this.lists = [p, ...lists];
    return p;
  }

  async deletePlaylist(kind: string) {
    this.lists = (await this.playlists()).filter((p) => p.kind !== kind);
  }

  async addToPlaylist(kind: string) {
    this.lists = (await this.playlists()).map((p) => (p.kind === kind ? { ...p, trackCount: (p.trackCount ?? 0) + 1 } : p));
  }

  async playlistTracks(kind: string) { return this.tracks.slice(Number(kind), Number(kind) + 5); }

  async album(id: string) {
    const i = Number(id.replace('album-', '')) || 0;
    const t = this.tracks[i % this.tracks.length];
    return { album: { id, title: t.title, year: 2026 - i, coverUrl: t.coverUrl, trackCount: 4, kind: null }, artists: t.artists, artistIds: t.artistIds, tracks: this.tracks.slice(i, i + 4) };
  }

  async dislike() {}

  async lyrics(id: string) {
    if (id.endsWith('3')) return null; // one track without lyrics
    const words = ['Signal fading in the dark', 'Every light becomes a spark', 'Hold the line and hold it still', 'Night is long but so is will', 'Static hums a quiet song', 'We were here, we were here all along'];
    return Array.from({ length: 48 }, (_, i) => `[${String(Math.floor((4 + i * 4) / 60)).padStart(2, '0')}:${String((4 + i * 4) % 60).padStart(2, '0')}.00] ${words[i % words.length]}`).join('\n');
  }

  async waveSettings() {
    const opt = (seed: string, name: string) => ({ seed, name });
    return {
      activities: [opt('activity:wake-up', 'Просыпаюсь'), opt('activity:road-trip', 'В дороге'), opt('activity:work-background', 'Работаю'), opt('activity:workout', 'Тренируюсь'), opt('activity:fall-asleep', 'Засыпаю')],
      groups: [
        { key: 'diversity', name: 'По характеру', options: [opt('settingDiversity:favorite', 'Любимое'), opt('settingDiversity:discover', 'Незнакомое'), opt('settingDiversity:popular', 'Популярное')] },
        { key: 'moodEnergy', name: 'Под настроение', options: [opt('settingMoodEnergy:active', 'Бодрое'), opt('settingMoodEnergy:fun', 'Весёлое'), opt('settingMoodEnergy:calm', 'Спокойное'), opt('settingMoodEnergy:sad', 'Грустное')] },
        { key: 'language', name: 'По языку', options: [opt('settingLanguage:russian', 'Русский'), opt('settingLanguage:not-russian', 'Иностранный'), opt('settingLanguage:without-words', 'Без слов')] },
      ],
    };
  }
}

/* Keeps time on a timer instead of playing sound. */
export class FakeEngine implements Engine {
  private handlers = new Map<EngineEvent, Set<(arg?: unknown) => void>>();
  private track: Track | null = null;
  private time = 0;
  private playing = false;
  private last = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  load(t: Track) { this.track = t; this.time = 0; this.last = performance.now(); }
  play() {
    this.playing = true;
    this.last = performance.now();
    this.timer ??= setInterval(() => this.tick(), 250);
    this.emit('playing');
  }
  pause() { this.tick(); this.playing = false; this.emit('paused'); }
  seek(sec: number) { this.time = sec; this.last = performance.now(); this.emit('time', sec); }
  setVolume() {}
  preload() {}
  currentTime() {
    return this.playing ? this.time + (performance.now() - this.last) / 1000 : this.time;
  }
  on(ev: EngineEvent, cb: (arg?: unknown) => void) {
    if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
    this.handlers.get(ev)!.add(cb);
    return () => { this.handlers.get(ev)?.delete(cb); };
  }

  private tick() {
    if (!this.playing || !this.track) return;
    this.time = this.currentTime();
    this.last = performance.now();
    if (this.time >= this.track.durationMs / 1000) {
      this.time = 0;
      this.emit('ended');
    } else {
      this.emit('time', this.time);
    }
  }

  private emit(ev: EngineEvent, arg?: unknown) { this.handlers.get(ev)?.forEach((cb) => cb(arg)); }
}
