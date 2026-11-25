import type { Track } from './types';

export type Artist = { id: string; name: string; coverUrl: string | null };

export type WaveEvent = {
  kind: 'radioStarted' | 'trackStarted' | 'trackFinished' | 'skip';
  sessionId: string;
  batchId: string;
  trackId?: string;
  playedSec?: number;
};

export type WaveBatch = { sessionId: string; batchId: string; tracks: Track[] };

/** Where music comes from. Yandex today; other services implement the same shape later. */
export interface Source {
  wave(seeds?: string[]): Promise<WaveBatch>;
  waveMore(sessionId: string, queue: string[]): Promise<{ batchId: string; tracks: Track[] }>;
  likes(): Promise<Track[]>;
  search(q: string): Promise<{ tracks: Track[]; artists: Artist[] }>;
  setLiked(t: Track, on: boolean): Promise<void>;
  feedback(e: WaveEvent): void;
}

export type EngineEvent = 'time' | 'ended' | 'error' | 'playing' | 'paused';

/** Plays one track at a time and preloads the next. */
export interface Engine {
  load(t: Track): void;
  play(): void;
  pause(): void;
  seek(sec: number): void;
  setVolume(v: number, muted: boolean): void;
  preload(t: Track | null): void;
  currentTime(): number;
  /** Live spectrum of what is playing, for the beat-synced ripple; null without Web Audio. */
  analyser?(): AnalyserNode | null;
  /** A light (low bitrate) URL of the track for whole-file rhythm analysis. */
  analysisUrl?(t: Track): Promise<string>;
  on(ev: EngineEvent, cb: (arg?: unknown) => void): () => void;
}
