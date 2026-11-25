import { describe, expect, test } from 'vitest';
import { BeatTracker, spectralFlux } from './beats';

const RATE = 100; // envelope samples per second

/* An onset envelope: a spike on every beat (some can be missing), a little noise between. */
const envelope = (seconds: number, period: number | null, { skip = (_t: number): boolean => false, phase = 0.13 } = {}) => {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const out: { t: number; v: number }[] = [];
  for (let i = 0; i < seconds * RATE; i++) {
    const t = i / RATE;
    const k = period ? Math.round((t - phase) / period) : 0;
    const onBeat = period !== null && t >= phase && Math.abs(t - (phase + k * period)) < 0.5 / RATE && !skip(t);
    out.push({ t, v: (onBeat ? 1 : 0) + rand() * 0.12 });
  }
  return out;
};

const run = (env: { t: number; v: number }[], prior?: number) => {
  const tracker = new BeatTracker();
  if (prior) tracker.setPrior(prior);
  const beats: number[] = [];
  for (const { t, v } of env) for (const b of tracker.push(v, t)) beats.push(b.time);
  return beats;
};

const phaseError = (beats: number[], period: number, phase: number) =>
  Math.max(...beats.map((b) => {
    const d = ((b - phase) % period + period) % period;
    return Math.min(d, period - d);
  }));

describe('BeatTracker', () => {
  test('locks onto 120 bpm and emits one beat per beat, on time', () => {
    const beats = run(envelope(12, 0.5)).filter((t) => t > 5);
    expect(beats.length).toBeGreaterThanOrEqual(13);
    expect(beats.length).toBeLessThanOrEqual(15);
    expect(phaseError(beats, 0.5, 0.13)).toBeLessThan(0.04);
  });

  test('handles 90 bpm', () => {
    const p = 60 / 90;
    const beats = run(envelope(14, p)).filter((t) => t > 6);
    for (let i = 1; i < beats.length; i++) expect(beats[i] - beats[i - 1]).toBeCloseTo(p, 1);
    expect(phaseError(beats, p, 0.13)).toBeLessThan(0.05);
  });

  test('keeps the rhythm through a quiet bar', () => {
    const beats = run(envelope(14, 0.5, { skip: (t) => t > 8 && t < 10 })).filter((t) => t > 8.2 && t < 9.8);
    expect(beats.length).toBeGreaterThanOrEqual(3);
    expect(phaseError(beats, 0.5, 0.13)).toBeLessThan(0.05);
  });

  test('stays quiet without a rhythm', () => {
    expect(run(envelope(10, null)).length).toBeLessThan(3);
  });

  test('a known tempo resolves half/double-time ambiguity', () => {
    // spikes every 0.25 s (hi-hats) but the song is 120 bpm
    const beats = run(envelope(12, 0.25), 120).filter((t) => t > 6);
    for (let i = 1; i < beats.length; i++) expect(beats[i] - beats[i - 1]).toBeCloseTo(0.5, 1);
  });
});

describe('spectralFlux', () => {
  test('counts only rising energy, in dB', () => {
    const prev = new Float32Array([-60, -40, -30]);
    const cur = new Float32Array([-50, -45, -30]);
    expect(spectralFlux(prev, cur, 0, 3)).toBeCloseTo(10);
  });
});
