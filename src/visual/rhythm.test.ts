import { describe, expect, test } from 'vitest';
import { activityAt, analyseRhythm, planRings, ringsFromPlan } from './rhythm';

const SR = 22050;

/* A tiny drum machine. Every part is mixed into one mono buffer. */
const buffer = (seconds: number) => new Float32Array(Math.round(seconds * SR));
let seed = 11;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

const kick = (out: Float32Array, t: number, gain = 1) => {
  const s = Math.round(t * SR);
  for (let i = 0; i < 0.18 * SR && s + i < out.length; i++) {
    const x = i / SR;
    out[s + i] += gain * Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-x * 40)) * x) * Math.exp(-x * 18);
  }
};
const snare = (out: Float32Array, t: number, gain = 0.6) => {
  const s = Math.round(t * SR);
  for (let i = 0; i < 0.12 * SR && s + i < out.length; i++) out[s + i] += gain * (rand() * 0.8 + 0.3 * Math.sin(2 * Math.PI * 190 * i / SR)) * Math.exp(-i / SR * 30);
};
/* high-passed noise: the difference of white noise has its energy up top */
const hat = (out: Float32Array, t: number, gain = 0.35) => {
  const s = Math.round(t * SR);
  let prev = 0;
  for (let i = 0; i < 0.04 * SR && s + i < out.length; i++) {
    const n = rand();
    out[s + i] += gain * (n - prev) * Math.exp(-i / SR * 90);
    prev = n;
  }
};
/* a sustained chord that swells in — loud, but no rhythm */
const pad = (out: Float32Array, from: number, to: number, gain = 0.5) => {
  for (let i = Math.round(from * SR); i < Math.round(to * SR) && i < out.length; i++) {
    const x = i / SR;
    const env = Math.min(1, (x - from) / 2) * (0.7 + 0.3 * Math.sin(x * 0.9));
    out[i] += gain * env * (Math.sin(2 * Math.PI * 220 * x) + Math.sin(2 * Math.PI * 277.2 * x) + Math.sin(2 * Math.PI * 329.6 * x)) / 3;
  }
};
const drums = (out: Float32Array, from: number, to: number, bpm: number, { downbeatBoost = 1 } = {}) => {
  const beat = 60 / bpm;
  for (let k = 0, t = from; t < to; k++, t += beat) {
    kick(out, t, k % 4 === 0 ? downbeatBoost : k % 2 === 0 ? 0.8 : 0);
    if (k % 2 === 1) snare(out, t);
    hat(out, t + beat / 2);
  }
};

const near = (times: number[], t: number, tol = 0.05) => times.some((x) => Math.abs(x - t) <= tol);

describe('analyseRhythm', () => {
  test('rings follow the drums and stay away from a drumless pad section', () => {
    const out = buffer(36);
    drums(out, 0.3, 12, 120);
    pad(out, 12, 24);
    drums(out, 24.3, 36, 120);
    const r = analyseRhythm(out, SR, null);
    const inDrums = r.times.filter((t) => t > 3 && t < 11);
    expect(inDrums.length).toBeGreaterThanOrEqual(13);
    for (const t of inDrums) expect(((t - 0.3) % 0.5 + 0.5) % 0.5 < 0.04 || ((t - 0.3) % 0.5 + 0.5) % 0.5 > 0.46).toBe(true);
    expect(r.times.filter((t) => t > 14 && t < 23)).toHaveLength(0);
    expect(activityAt(r, 18)).toBeLessThan(0.3);
    expect(activityAt(r, 6)).toBeGreaterThan(0.6);
    expect(r.times.filter((t) => t > 27 && t < 35).length).toBeGreaterThanOrEqual(13);
  });

  test('a rhythm carried only by hi-hats is caught too, and marked high', () => {
    const out = buffer(20);
    for (let t = 0.2; t < 20; t += 0.4) hat(out, t, 0.6);
    const r = analyseRhythm(out, SR, null);
    const mid = r.times.filter((t) => t > 4 && t < 16);
    expect(mid.length).toBeGreaterThanOrEqual(25);
    for (const t of mid) expect(near([...Array(60)].map((_, i) => 0.2 + i * 0.4), t)).toBe(true);
    const kinds = r.kinds.filter((_, i) => r.times[i] > 4 && r.times[i] < 16);
    expect(kinds.every((k) => k === 'high')).toBe(true);
  });

  test('a swelling chord alone gives no beats', () => {
    const out = buffer(16);
    pad(out, 0, 16, 0.8);
    expect(analyseRhythm(out, SR, null).times.length).toBeLessThan(3);
  });

  test('follows a tempo change', () => {
    const out = buffer(32);
    drums(out, 0.3, 16, 100);
    drums(out, 16.3, 32, 128);
    const r = analyseRhythm(out, SR, null);
    const gaps = (a: number, b: number) => {
      const ts = r.times.filter((t) => t > a && t < b);
      const g = ts.slice(1).map((t, i) => t - ts[i]).sort((x, y) => x - y);
      return g[g.length >> 1];
    };
    expect(gaps(3, 14)).toBeCloseTo(0.6, 1);
    expect(gaps(19, 30)).toBeCloseTo(60 / 128, 1);
  });

  test('marks the first beat of each bar', () => {
    const out = buffer(24);
    drums(out, 0.3, 24, 120, { downbeatBoost: 1.6 });
    const r = analyseRhythm(out, SR, 120);
    const downs = r.times.filter((t, i) => r.downbeats[i] && t > 3 && t < 21);
    expect(downs.length).toBeGreaterThanOrEqual(7);
    for (const t of downs) expect(near([...Array(12)].map((_, i) => 0.3 + i * 2), t, 0.05)).toBe(true);
  });
});

describe('planRings', () => {
  const r = (times: number[], downbeats: boolean[]) => ({
    times, strengths: times.map(() => 1), kinds: times.map(() => 'low' as const), downbeats,
    activity: new Float32Array(0), activityHop: 0.5,
  });

  test('keeps rings at least minGap apart, and a bar start wins a clash', () => {
    const p = planRings(r([0, 0.2, 0.4, 0.6, 0.8, 1.0], [false, true, false, false, false, true]), 0.35);
    expect(p.times).toEqual([0.2, 0.6, 1.0]);
    expect(p.ns[0]).toBe(0);
    expect(p.ns[2]).toBe(0);
    expect(p.ns[1]).not.toBe(0);
  });

  test('ringsFromPlan returns only the beats inside the window', () => {
    const p = planRings(r([1, 2, 3, 4], [true, false, false, false]), 0.3);
    expect(ringsFromPlan(p, 3.5, 2).map((b) => b.t)).toEqual([2, 3]);
    expect(ringsFromPlan(p, 3.5, 2, 2.5).map((b) => b.t)).toEqual([3]);
  });
});
