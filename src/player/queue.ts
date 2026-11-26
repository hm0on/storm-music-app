/* Play order, shuffle and repeat (from prototype/js/app.js), plus the wave's endless batches.
   In a wave the order is the server's: shuffle and repeat do not apply. */
import type { ListSource, QueueState, Track } from './types';

const identity = (n: number) => Array.from({ length: n }, (_, i) => i);

export const waveQueue = (sessionId: string, batchId: string, tracks: Track[], seeds?: string[]): QueueState => ({
  context: seeds ? { kind: 'wave', sessionId, batchId, seeds } : { kind: 'wave', sessionId, batchId },
  tracks,
  order: identity(tracks.length),
  index: 0,
  shuffle: false,
  repeat: 'off',
});

export const listQueue = (tracks: Track[], index: number, source: ListSource): QueueState => ({
  context: { kind: 'list', source },
  tracks,
  order: identity(tracks.length),
  index,
  shuffle: false,
  repeat: 'all',
});

const isWave = (q: QueueState) => q.context.kind === 'wave';
const pos = (q: QueueState) => q.order.indexOf(q.index);
const at = (q: QueueState, p: number): QueueState => ({ ...q, index: q.order[p] });

export const current = (q: QueueState): Track => q.tracks[q.index];

/* Manual "next": a wave stops at its end (until more arrives), a list always wraps. */
export const next = (q: QueueState): QueueState | null => {
  const p = pos(q);
  if (isWave(q)) return p + 1 < q.order.length ? at(q, p + 1) : null;
  return at(q, (p + 1) % q.order.length);
};

/* What happens when a track plays to the end. */
export const advanceOnEnd = (q: QueueState): QueueState | 'restart' | null => {
  if (isWave(q)) return next(q);
  if (q.repeat === 'one') return 'restart';
  const p = pos(q);
  if (p === q.order.length - 1 && q.repeat === 'off') return null;
  return at(q, (p + 1) % q.order.length);
};

export const prev = (q: QueueState, elapsedSec: number): { q: QueueState; restart: boolean } => {
  if (elapsedSec > 3) return { q, restart: true };
  const p = pos(q);
  if (isWave(q)) return p > 0 ? { q: at(q, p - 1), restart: false } : { q, restart: true };
  return { q: at(q, (p - 1 + q.order.length) % q.order.length), restart: false };
};

export const upcoming = (q: QueueState): Track[] => {
  const p = pos(q);
  const after = q.order.slice(p + 1);
  const ids = !isWave(q) && q.repeat === 'all' ? [...after, ...q.order.slice(0, p)] : after;
  return ids.map((i) => q.tracks[i]);
};

export const setShuffle = (q: QueueState, on: boolean, rand: () => number = Math.random): QueueState => {
  if (isWave(q)) return q;
  if (!on) return { ...q, shuffle: false, order: identity(q.tracks.length) };
  const rest = identity(q.tracks.length).filter((i) => i !== q.index);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return { ...q, shuffle: true, order: [q.index, ...rest] };
};

export const setRepeat = (q: QueueState, repeat: QueueState['repeat']): QueueState => (isWave(q) ? q : { ...q, repeat });

export const appendWave = (q: QueueState, tracks: Track[], batchId: string): QueueState => {
  if (q.context.kind !== 'wave') return q;
  const known = new Set(q.tracks.map((t) => t.id));
  const fresh = tracks.filter((t) => !known.has(t.id));
  const all = [...q.tracks, ...fresh];
  // keep the order as it is (tracks may have been put next): the new ones go last
  const order = [...q.order, ...fresh.map((_, i) => q.tracks.length + i)];
  return { ...q, context: { ...q.context, batchId }, tracks: all, order };
};

/** Put tracks right after the current one ('next') or after everything ('end'). */
export const insertTracks = (q: QueueState, tracks: Track[], where: 'next' | 'end'): QueueState => {
  if (!tracks.length) return q;
  const added = tracks.map((_, i) => q.tracks.length + i);
  const p = pos(q);
  const order = where === 'next' ? [...q.order.slice(0, p + 1), ...added, ...q.order.slice(p + 1)] : [...q.order, ...added];
  return { ...q, tracks: [...q.tracks, ...tracks], order };
};

export const needsMoreWave = (q: QueueState): boolean => isWave(q) && q.order.length - 1 - pos(q) <= 2;
