export type TrackParams = { bpm: number; energy: number; hue: number };

export type Track = {
  id: string;
  albumId: string | null;
  title: string;
  artists: string[];
  /** Ids of `artists`, same order. */
  artistIds: string[];
  durationMs: number;
  coverUrl: string | null;
  accentColor: string | null;
  params: TrackParams | null;
  /** Integrated loudness (R128 `i`), used for volume normalisation. */
  loudnessLufs: number | null;
  liked: boolean;
  /** Where the sound starts and fades out (seconds), for DJ-style mixing. */
  fade?: Fade | null;
};

export type Fade = { inStart: number; inStop: number; outStart: number; outStop: number };

export type PlayContext =
  /** `seeds`: what the wave is tuned to when it is not My Wave (e.g. a wave from one track). */
  | { kind: 'wave'; sessionId: string; batchId: string; seeds?: string[] }
  | { kind: 'list'; source: ListSource };

export type ListSource = 'likes' | 'search' | 'artist' | 'album' | 'playlist' | 'history';

export type Repeat = 'off' | 'all' | 'one';

export type QueueState = {
  context: PlayContext;
  tracks: Track[];
  /** Play order as indices into `tracks`. */
  order: number[];
  /** Index into `tracks` of the current track. */
  index: number;
  shuffle: boolean;
  repeat: Repeat;
};
