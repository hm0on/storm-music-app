import { describe, expect, test } from 'vitest';
import { beatGrid, estimatePeriod, onsetEnvelope } from './beatGrid';

const SR = 11025;

/* A drum-machine stand-in: a decaying noise burst on every beat (some skipped), quiet hiss between. */
const clicks = (seconds: number, bpm: number, { offset = 0.21, skip = (_i: number): boolean => false } = {}) => {
  const out = new Float32Array(Math.round(seconds * SR));
  let seed = 3;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < out.length; i++) out[i] = rand() * 0.01;
  const period = 60 / bpm;
  for (let k = 0, t = offset; t < seconds; k++, t += period) {
    if (skip(k)) continue;
    const start = Math.round(t * SR);
    for (let j = 0; j < 0.06 * SR && start + j < out.length; j++) out[start + j] += rand() * Math.exp(-j / (0.012 * SR));
  }
  return out;
};

const worstError = (beats: number[], bpm: number, offset: number) => {
  const p = 60 / bpm;
  return Math.max(...beats.map((b) => {
    const d = (((b - offset) % p) + p) % p;
    return Math.min(d, p - d);
  }));
};

describe('onsetEnvelope', () => {
  test('peaks where the hits are', () => {
    const { env, fps } = onsetEnvelope(clicks(4, 120), SR);
    const peak = (t: number) => Math.max(...env.slice(Math.round((t - 0.03) * fps), Math.round((t + 0.03) * fps)));
    const between = (t: number) => Math.max(...env.slice(Math.round((t + 0.1) * fps), Math.round((t + 0.35) * fps)));
    expect(peak(1.21)).toBeGreaterThan(between(1.21) * 3);
  });
});

describe('estimatePeriod', () => {
  test.each([[90], [120], [140]])('finds %i bpm', (bpm) => {
    const { env, fps } = onsetEnvelope(clicks(20, bpm), SR);
    expect(60 / estimatePeriod(env, fps)).toBeCloseTo(bpm, -1);
  });
});

describe('beatGrid', () => {
  test('beats land on every hit of a steady track', () => {
    const beats = beatGrid(clicks(30, 120), SR);
    expect(beats.length).toBeGreaterThanOrEqual(56);
    expect(beats.length).toBeLessThanOrEqual(61);
    expect(worstError(beats.filter((b) => b > 1), 120, 0.21)).toBeLessThan(0.025);
  });

  test('keeps the grid through missing hits (a break)', () => {
    const beats = beatGrid(clicks(30, 100, { skip: (k) => k >= 20 && k < 28 }), SR);
    const inBreak = beats.filter((b) => b > 0.21 + 20 * 0.6 && b < 0.21 + 27 * 0.6);
    expect(inBreak.length).toBeGreaterThanOrEqual(6);
    expect(worstError(inBreak, 100, 0.21)).toBeLessThan(0.04);
  });

  test('a known tempo picks the right octave', () => {
    // hits every eighth note at 120 bpm (240 per minute), metadata says 120
    const beats = beatGrid(clicks(20, 240), SR, 120);
    const gaps = beats.slice(1).map((b, i) => b - beats[i]);
    const median = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
    expect(median).toBeCloseTo(0.5, 1);
  });
});

import { ringsFromGrid } from './beatGrid';

describe('ringsFromGrid', () => {
  const times = [0.5, 1, 1.5, 2, 2.5, 3];
  const strengths = [1, 0.2, 0.6, 0.2, 1, 0.2];

  test('rings are the beats of the last `life` seconds, wherever playback jumped', () => {
    const births = ringsFromGrid({ times, strengths }, 2.2, 1, 0);
    expect(births.map((b) => b.t)).toEqual([1.5, 2]);
  });

  test('louder beats make brighter rings', () => {
    const [a, b] = ringsFromGrid({ times, strengths }, 1.55, 1, 0);
    expect(a.t).toBe(1);
    expect(b.amp).toBeGreaterThan(a.amp);
  });

  test('fast songs ring on every other beat', () => {
    const fast = { times: [0, 0.3, 0.6, 0.9, 1.2], strengths: [1, 1, 1, 1, 1] };
    expect(ringsFromGrid(fast, 1.25, 2, 0.4).map((b) => b.t)).toEqual([0, 0.6, 1.2]);
  });
});

describe('ringsFromGrid start', () => {
  test('rings only begin at `from`: no full-grown rings appear at once', () => {
    const grid = { times: [0.5, 1, 1.5, 2, 2.5, 3], strengths: [1, 1, 1, 1, 1, 1] };
    expect(ringsFromGrid(grid, 2.2, 3, 0, 1.8).map((b) => b.t)).toEqual([2]);
  });
});
