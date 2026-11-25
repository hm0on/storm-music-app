import { describe, expect, test } from 'vitest';
import { BeatDetector } from './beats';

const FPS = 60;
const BIN_HZ = 21.5; // 44.1 kHz / fftSize 2048

/* A spectrum frame: `level` in the kick band (40–160 Hz), `rest` everywhere else. */
const frame = (level: number, rest = 40) => {
  const bins = new Uint8Array(256).fill(rest);
  for (let i = 2; i <= 7; i++) bins[i] = level;
  return bins;
};

/* Feed `seconds` of audio where a kick hits every `period` seconds. */
const run = (seconds: number, period: number | null, hit = 230, floor = 90) => {
  const d = new BeatDetector();
  const beats: number[] = [];
  for (let f = 0; f < seconds * FPS; f++) {
    const t = f / FPS;
    const phase = period ? t % period : 1;
    const level = period && phase < 0.05 ? hit : floor + ((f * 7919) % 11);
    const b = d.push(frame(level), t, BIN_HZ);
    if (b) beats.push(b.time);
  }
  return beats;
};

describe('BeatDetector', () => {
  test('finds a steady kick at 120 bpm', () => {
    const beats = run(8, 0.5);
    // after a second of warm-up, one beat per kick, on time
    const late = beats.filter((t) => t > 1);
    expect(late.length).toBeGreaterThanOrEqual(12);
    expect(late.length).toBeLessThanOrEqual(15);
    for (const t of late) expect(t % 0.5).toBeLessThan(0.06);
  });

  test('stays quiet on a flat signal', () => {
    expect(run(6, null)).toHaveLength(0);
  });

  test('never fires twice within the refractory gap', () => {
    const beats = run(6, 0.1); // 600 bpm: faster than the gap allows
    for (let i = 1; i < beats.length; i++) expect(beats[i] - beats[i - 1]).toBeGreaterThanOrEqual(0.28);
  });

  test('strength grows with the size of the hit', () => {
    const d1 = new BeatDetector();
    const d2 = new BeatDetector();
    let soft = 0;
    let hard = 0;
    for (let f = 0; f < 6 * FPS; f++) {
      const t = f / FPS;
      const on = t % 0.5 < 0.05;
      const s = d1.push(frame(on ? 150 : 90 + ((f * 7919) % 11)), t, BIN_HZ);
      const h = d2.push(frame(on ? 250 : 90 + ((f * 7919) % 11)), t, BIN_HZ);
      if (s && t > 2) soft = Math.max(soft, s.strength);
      if (h && t > 2) hard = Math.max(hard, h.strength);
    }
    expect(hard).toBeGreaterThan(soft);
    expect(hard).toBeLessThanOrEqual(1);
  });
});
