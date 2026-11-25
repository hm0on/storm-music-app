import { expect, test } from 'vitest';
import { staticTime, type RipplePreset } from './ripple';

const P: RipplePreset = { seed: 1, bpm: 60, life: 5, speed: 1.5, reach: 1, thick: [2], amp: [1], segs: [4, 8], gap: 0.3, tail: 6, offbeat: 0 };

test('staticTime lands just after the first ring generation', () => {
  expect(staticTime({ ...P, bpm: 60, life: 5 })).toBeCloseTo(6.3);
});
