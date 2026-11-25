import { describe, expect, test } from 'vitest';
import { presetFor } from './preset';
import type { Track } from './types';

const T: Track = {
  id: '144703685', albumId: '40101544', title: 'will we be okay?', artists: ['Lovi'], artistIds: ['249296'], durationMs: 180000,
  coverUrl: null, accentColor: null, params: null, loudnessLufs: null, liked: false,
};

describe('presetFor', () => {
  test('placeholder params fall back to the id hash', () => {
    const a = presetFor({ ...T, id: '1', params: { bpm: 120, energy: 0.5, hue: 23 } });
    const b = presetFor({ ...T, id: '1', params: null });
    expect(a).toEqual(b);
    expect(a.bpm).toBeGreaterThanOrEqual(90);
    expect(a.bpm).toBeLessThanOrEqual(110);
  });

  test('real params drive bpm and energy', () => {
    const lo = presetFor({ ...T, params: { bpm: 135, energy: 0.1, hue: 74 } });
    const hi = presetFor({ ...T, params: { bpm: 135, energy: 0.97, hue: 74 } });
    expect(lo.bpm).toBe(135);
    expect(hi.speed).toBeGreaterThan(lo.speed);
    expect(hi.reach).toBeGreaterThanOrEqual(lo.reach);
    expect(hi.life).toBeGreaterThan(lo.life);
  });

  test('is deterministic', () => expect(presetFor(T)).toEqual(presetFor(T)));

  test('different ids get different shapes', () => {
    const seeds = new Set(['1', '2', '3', '4', '5'].map((id) => presetFor({ ...T, id }).seed));
    expect(seeds.size).toBe(5);
  });
});
