import { expect, test } from 'vitest';
import { periodicBirths, ringsAt, staticTime, type RipplePreset } from './ripple';

const P: RipplePreset = { seed: 1, bpm: 60, life: 5, speed: 1.5, reach: 1, thick: [2], amp: [1], segs: [4, 8], gap: 0.3, tail: 6, offbeat: 0 };

test('staticTime lands just after the first ring generation', () => {
  expect(staticTime({ ...P, bpm: 60, life: 5 })).toBeCloseTo(6.3);
});

const GEOM = { R: 100, r0: 10, scale: 1 };

test('a ring appears right after a beat and is gone after its life', () => {
  const births = [{ t: 2, amp: 1, n: 0 }];
  expect(ringsAt(P, births, 1.99, GEOM)).toHaveLength(0);
  expect(ringsAt(P, births, 2.05, GEOM)).toHaveLength(1);
  const life = P.life * (60 / P.bpm);
  expect(ringsAt(P, births, 2 + life + 0.01, GEOM)).toHaveLength(0);
});

test('a stronger beat makes a brighter ring', () => {
  const [soft] = ringsAt(P, [{ t: 0, amp: 0.5, n: 0 }], 0.2, GEOM);
  const [hard] = ringsAt(P, [{ t: 0, amp: 1, n: 0 }], 0.2, GEOM);
  expect(hard.amp).toBeGreaterThan(soft.amp);
});

test('periodic births reproduce the prototype timing', () => {
  // bpm 60, every 2 beats → one ring every 2 s
  const births = periodicBirths({ ...P, bpm: 60 }, 7);
  expect(births.map((b) => b.t)).toEqual(expect.arrayContaining([6, 4]));
  expect(births.every((b) => b.t <= 7)).toBe(true);
});

import { RippleModel } from './ripple';

test('a frame carries its time and how hard the music is hitting right now', () => {
  const m = new RippleModel();
  m.configure({ width: 400, height: 300, dpr: 1, cell: 5, gap: 1, centerX: 200, centerY: 150, coreRadius: 40 });
  m.setPreset({ ...P, bpm: 120, life: 4 });
  m.births = [{ t: 1, amp: 0.9, n: 0 }];
  const fresh = m.frame(1.05);
  const old = m.frame(2.6);
  expect(fresh.t).toBe(1.05);
  expect(fresh.energy).toBeGreaterThan(old.energy);
  expect(m.frame(0.5).energy).toBe(0);
});

test('rings carry their age so the echo style can scale and fade covers by it', () => {
  const m = new RippleModel();
  m.configure({ width: 400, height: 300, dpr: 1, cell: 5, gap: 1, centerX: 200, centerY: 150, coreRadius: 40 });
  m.setPreset({ ...P, bpm: 60, life: 4 }); // a ring lives 4 s
  m.births = [{ t: 1, amp: 1, n: 0 }, { t: 3, amp: 0.5, n: 1 }];
  const ages = m.frame(4).rings.map((r) => r.age);
  expect(ages).toEqual(expect.arrayContaining([0.75, 0.25]));
});
