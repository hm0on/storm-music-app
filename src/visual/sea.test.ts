import { describe, expect, test } from 'vitest';
import { BREAK_S, crestAt, Sea, surfaceAt, Swimmer, TRAVEL_S, type SwimWorld } from './sea';

const layout = { cols: 300, rows: 200, surface: 136, shore: 20 };

describe('the sea', () => {
  test('a crest rises at the right edge and reaches the beach in 3.4 s', () => {
    const c = { born: 0, strength: 0.5, k: 1, seed: 0 };
    expect(crestAt(c, 0, layout).x).toBeGreaterThan(layout.cols);
    expect(crestAt(c, TRAVEL_S / 2, layout).x).toBeLessThan(layout.cols);
    expect(crestAt(c, TRAVEL_S, layout).x).toBeCloseTo(layout.shore, 5);
    expect(crestAt(c, TRAVEL_S, layout).brk).toBe(0);
    expect(crestAt(c, TRAVEL_S + BREAK_S, layout).brk).toBe(1);
  });

  test('a harder beat and a higher intensity make a wider crest with more foam', () => {
    const soft = crestAt({ born: 0, strength: 0.2, k: 1, seed: 0 }, 1, layout);
    const hard = crestAt({ born: 0, strength: 0.9, k: 1, seed: 0 }, 1, layout);
    const vivid = crestAt({ born: 0, strength: 0.2, k: 1.35, seed: 0 }, 1, layout);
    expect(hard.half).toBeGreaterThan(soft.half);
    expect(hard.foam).toBeGreaterThan(soft.foam);
    expect(vivid.half).toBeGreaterThan(soft.half);
    expect(vivid.foam).toBeGreaterThan(soft.foam);
  });

  test('on pause the crests already up finish their run, then the sea calms', () => {
    const sea = new Sea();
    sea.spawn(0, 1);
    let f = sea.frame(1, layout, false, 1 / 30);
    expect(f.crests).toHaveLength(1); // still running though nothing plays
    for (let t = 1; t < 12; t += 1 / 30) f = sea.frame(t, layout, false, 1 / 30);
    expect(f.crests).toHaveLength(0);
    expect(sea.busy(12)).toBe(false);
    expect(f.swell).toBeCloseTo(0.25, 2); // only a faint shimmer is left
  });

  test('the surface lifts under a crest', () => {
    const sea = new Sea();
    sea.spawn(0, 1);
    const f = sea.frame(1.5, layout, true, 1 / 30);
    const c = f.crests[0];
    expect(surfaceAt(c.x, f)).toBeLessThan(surfaceAt(c.x + c.half * 4, f) - c.height * 0.5);
  });
});

describe('Spiky surfs', () => {
  const flat = (crests: SwimWorld['crests'] = []): SwimWorld => ({ surfaceY: () => 500, crests, left: 60, right: 1200 });

  test('dropped over the water it lands on its board with a plop and paddles out right, leaving foam', () => {
    const s = new Swimmer();
    s.grab(400, 200);
    s.release(flat(), false);
    const events = [];
    for (let i = 0; i < 60; i++) events.push(...s.step(1 / 30, flat()));
    expect(events.filter((e) => e.kind === 'plop')).toHaveLength(1);
    expect(s.mode).toBe('paddle');
    expect(s.x).toBeGreaterThan(400);
    expect(s.y).toBeCloseTo(500, 0);
    expect(s.stand).toBe(0); // lying on the board
    expect(events.some((e) => e.kind === 'stir' && e.x < s.x)).toBe(true);
  });

  test('catches a crest, stands up and rides it towards the beach, then kicks out and paddles back', () => {
    const s = new Swimmer();
    s.grab(800, 300);
    s.release(flat(), false);
    for (let i = 0; i < 40; i++) s.step(1 / 30, flat());
    const start = s.x;
    let crestX = start + 150;
    let rode = false;
    let leftmost = Infinity;
    for (let i = 0; i < 90; i++) {
      crestX -= 350 / 30;
      s.step(1 / 30, flat([{ x: crestX, half: 40, height: 16 }]));
      if (s.mode === 'ride') rode = true;
      leftmost = Math.min(leftmost, s.x);
      if (s.mode === 'air') break;
    }
    expect(rode).toBe(true);
    expect(leftmost).toBeLessThan(start - 300); // carried a long way in, not sunk
    // before the beach it launched off the top and flies back over the crest…
    let flew = false;
    const events = [];
    for (let i = 0; i < 60 && s.mode !== 'paddle'; i++) {
      if (s.mode === 'air') flew = true;
      events.push(...s.step(1 / 30, flat()));
    }
    expect(flew).toBe(true);
    // …and splashes down, facing out again
    expect(s.mode).toBe('paddle');
    expect(s.dir).toBe(1);
    expect(events.some((e) => e.kind === 'plop')).toBe(true);
    for (let i = 0; i < 30; i++) s.step(1 / 30, flat());
    expect(s.stand).toBe(0);
  });

  test('riding throws spray off the tail; catching and launching splash harder', () => {
    const s = new Swimmer();
    s.grab(800, 300);
    s.release(flat(), false);
    for (let i = 0; i < 40; i++) s.step(1 / 30, flat());
    const events = [];
    let crestX = s.x + 120;
    for (let i = 0; i < 20; i++) {
      crestX -= 350 / 30;
      events.push(...s.step(1 / 30, flat([{ x: crestX, half: 40, height: 16 }])));
    }
    const spray = events.filter((e) => e.kind === 'spray');
    expect(spray.length).toBeGreaterThan(5);
    expect(Math.max(...spray.map((e) => e.strength ?? 0))).toBeGreaterThanOrEqual(0.7);
  });

  test('a ripple too small is not worth standing up for', () => {
    const s = new Swimmer();
    s.grab(600, 300);
    s.release(flat(), false);
    for (let i = 0; i < 40; i++) s.step(1 / 30, flat());
    s.step(1 / 30, flat([{ x: s.x + 30, half: 30, height: 3 }]));
    expect(s.mode).toBe('paddle');
  });

  test('it never leaves the app: paddling, riding, flying or after the window shrinks', () => {
    const s = new Swimmer();
    s.grab(1100, 300);
    s.release(flat(), false);
    for (let i = 0; i < 300; i++) s.step(1 / 30, flat());
    expect(s.x).toBeLessThanOrEqual(1200 - 30); // paddled to the right edge and stopped there
    // the app got narrower (window resized, sidebar opened)
    const narrow: SwimWorld = { surfaceY: () => 500, crests: [], left: 260, right: 700, top: 0 };
    s.step(1 / 30, narrow);
    expect(s.x).toBeLessThanOrEqual(700 - 30);
    expect(s.x).toBeGreaterThanOrEqual(260);
    // dragged far outside, it stays inside the stage's right edge and below its top
    s.grab(s.x, s.y);
    s.drag(5000, -400, narrow);
    expect(s.x).toBeLessThanOrEqual(700 - 30);
    expect(s.y).toBeGreaterThanOrEqual(30);
  });

  test('let go over its home it goes home', () => {
    const s = new Swimmer();
    s.grab(600, 300);
    s.release(flat(), true);
    expect(s.mode).toBe('out');
  });
});
