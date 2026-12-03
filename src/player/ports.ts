import type { Track } from './types';

export type Artist = { id: string; name: string; coverUrl: string | null };

export type Album = { id: string; title: string; year: number | null; coverUrl: string | null; trackCount: number | null; kind: string | null };

export type ArtistPage = {
  artist: Artist;
  genres: string[];
  /** Listeners over the last month. */
  listeners: number | null;
  likes: number | null;
  popular: Track[];
  albums: Album[];
  similar: Artist[];
};

export type WaveEvent = {
  kind: 'radioStarted' | 'trackStarted' | 'trackFinished' | 'skip' | 'like' | 'unlike' | 'dislike';
  sessionId: string;
  batchId: string;
  trackId?: string;
  playedSec?: number;
};

export type Playlist = { kind: string; title: string; trackCount: number | null; coverUrl: string | null };
export type AlbumPage = { album: Album; artists: string[]; artistIds: string[]; tracks: Track[] };

export type WaveOption = { seed: string; name: string };
export type WaveSettings = { activities: WaveOption[]; groups: { key: string; name: string; options: WaveOption[] }[] };

export type WaveBatch = { sessionId: string; batchId: string; tracks: Track[] };

/** Where music comes from. Yandex today; other services implement the same shape later. */
export interface Source {
  wave(seeds?: string[]): Promise<WaveBatch>;
  waveMore(sessionId: string, queue: string[]): Promise<{ batchId: string; tracks: Track[] }>;
  likes(): Promise<Track[]>;
  search(q: string): Promise<{ tracks: Track[]; artists: Artist[] }>;
  setLiked(t: Track, on: boolean): Promise<void>;
  feedback(e: WaveEvent): void;
  artist(id: string): Promise<ArtistPage>;
  dislike(t: Track): Promise<void>;
  /** Synced lyrics (LRC text) or null when the track has none. */
  lyrics(id: string): Promise<string | null>;
  playlists(): Promise<Playlist[]>;
  playlistTracks(kind: string): Promise<Track[]>;
  createPlaylist(title: string): Promise<Playlist>;
  deletePlaylist(kind: string): Promise<void>;
  addToPlaylist(kind: string, track: Track): Promise<void>;
  album(id: string): Promise<AlbumPage>;
  waveSettings(): Promise<WaveSettings>;
  albumTracks(id: string): Promise<Track[]>;
}

export type EngineEvent = 'time' | 'ended' | 'error' | 'playing' | 'paused';

/** Plays one track at a time and preloads the next. */
export interface Engine {
  /** `crossfade`: seconds the previous track takes to fade out; `startAt`: where the new one begins. */
  load(t: Track, opts?: { crossfade?: number; startAt?: number }): void;
  play(): void;
  pause(): void;
  seek(sec: number): void;
  setVolume(v: number, muted: boolean): void;
  preload(t: Track | null): void;
  currentTime(): number;
  /** Live spectrum of what is playing, for the beat-synced ripple; null without Web Audio. */
  analyser?(): AnalyserNode | null;
  /** Seconds between a sample being played and it reaching the speakers (0 if unknown). */
  outputLatency?(): number;
  /** A light (low bitrate) URL of the track for whole-file rhythm analysis. */
  analysisUrl?(t: Track): Promise<string>;
  on(ev: EngineEvent, cb: (arg?: unknown) => void): () => void;
}
