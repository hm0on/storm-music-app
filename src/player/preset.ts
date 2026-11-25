import type { RipplePreset } from '../visual/ripple';
import type { Track, TrackParams } from './types';

/* Ripple shapes from prototype/js/data.js; a track picks one by its id hash. */
const SHAPES: Pick<RipplePreset, 'thick' | 'amp' | 'segs' | 'gap' | 'tail' | 'offbeat'>[] = [
  { thick: [3, 1, 2, 1], amp: [1, 0.55, 0.82, 0.5], segs: [9, 16], gap: 0.3, tail: 9, offbeat: 0 },
  { thick: [2, 2, 1], amp: [1, 0.7, 0.6], segs: [5, 9], gap: 0.38, tail: 6, offbeat: 0.42 },
  { thick: [1, 1, 3, 1, 1, 2], amp: [1, 0.5, 0.9, 0.5, 0.65, 0.5], segs: [14, 24], gap: 0.2, tail: 4, offbeat: 0 },
  { thick: [4, 1.5], amp: [1, 0.6], segs: [4, 7], gap: 0.45, tail: 14, offbeat: 0 },
  { thick: [2.5], amp: [0.9], segs: [10, 12], gap: 0.16, tail: 18, offbeat: 0 },
  { thick: [1.5, 1, 1], amp: [1, 0.55, 0.55], segs: [6, 20], gap: 0.32, tail: 7, offbeat: 0.5 },
  { thick: [2, 1, 1, 1], amp: [1, 0.45, 0.7, 0.45], segs: [12, 18], gap: 0.25, tail: 5, offbeat: 0 },
  { thick: [5, 2], amp: [1, 0.62], segs: [3, 5], gap: 0.5, tail: 20, offbeat: 0 },
];

/* Yandex sends this exact set for tracks it has not analysed. */
const isPlaceholder = (p: TrackParams) => p.bpm === 120 && p.energy === 0.5 && p.hue === 23;

/** The track's tempo when Yandex actually analysed it, else null. */
export const realBpm = (track: Track): number | null => (track.params && !isPlaceholder(track.params) ? track.params.bpm : null);

/* FNV-1a, so presets are stable across sessions. */
const hash = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));

export const presetFor = (track: Track): RipplePreset => {
  const seed = hash(track.id);
  const real = track.params && !isPlaceholder(track.params) ? track.params : null;
  const bpm = real ? real.bpm : 90 + (seed % 21);
  const energy = real ? real.energy : ((seed >>> 8) % 100) / 100;
  return {
    ...SHAPES[seed % SHAPES.length],
    seed,
    bpm,
    speed: lerp(1.15, 2.2, energy),
    reach: lerp(0.92, 1.06, energy),
    life: lerp(3.2, 7, energy),
  };
};
