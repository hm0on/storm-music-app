import { describe, expect, test } from 'vitest';
import { BREAK_S, crestAt, crestLineAt, Sea, shoreCrestAt, shoreLineAt, surfaceAt, Swimmer, TRAVEL_S, type SwimWorld } from './sea';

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

describe('the shore from above', () => {
  const c = { born: 0, strength: 0.6, k: 1, seed: 0.37 };

  test('a crest starts past the right edge with its own bends and lands on the waterline', () => {
    const far = shoreCrestAt(c, 0.1, layout);
    expect(crestLineAt(50, far, layout.shore)).toBeGreaterThan(layout.cols);
    // far out its outline is its own, not the beach's
    const offs = [10, 60, 110, 160].map((y) => crestLineAt(y, far, layout.shore) - shoreLineAt(y, layout.shore));
    expect(Math.max(...offs) - Math.min(...offs)).toBeGreaterThan(2);
    // at the beach its front follows the waterline exactly
    const there = shoreCrestAt(c, TRAVEL_S, layout);
    for (const y of [10, 60, 110, 160]) expect(crestLineAt(y, there, layout.shore)).toBeCloseTo(shoreLineAt(y, layout.shore), 5);
  });

  test('it gets foamier on the way in and dissolves on the sand', () => {
    expect(shoreCrestAt(c, 3, layout).foam).toBeGreaterThan(shoreCrestAt(c, 0.3, layout).foam);
    expect(shoreCrestAt(c, TRAVEL_S, layout).fade).toBe(1);
    expect(shoreCrestAt(c, TRAVEL_S + BREAK_S, layout).fade).toBe(0);
    const sea = new Sea();
    sea.spawn(0, 1, 1, 0.5);
    expect(sea.shoreFrame(1, layout, false, 1 / 30).crests).toHaveLength(1);
    expect(sea.shoreFrame(TRAVEL_S + BREAK_S + 0.1, layout, false, 1 / 30).crests).toHaveLength(0);
  });
});

describe('Spiky at sea', () => {
  const flat = (crests: SwimWorld['crests'] = []): SwimWorld => ({ surfaceY: () => 500, crests, left: 60, right: 1200 });

  test('dropped over the water it falls in with a plop and paddles right, leaving a wake', () => {
    const s = new Swimmer();
    s.grab(400, 200);
    s.release(flat(), false);
    const events = [];
    for (let i = 0; i < 60; i++) events.push(...s.step(1 / 30, flat()));
    expect(events.filter((e) => e.kind === 'plop')).toHaveLength(1);
    expect(s.mode).toBe('swim');
    expect(s.x).toBeGreaterThan(400);
    expect(s.y).toBeCloseTo(500, 0);
    expect(events.some((e) => e.kind === 'stir' && e.x < s.x)).toBe(true);
  });

  test('ducks under a passing crest, is carried a little left, then swims on', () => {
    const s = new Swimmer();
    s.grab(600, 300);
    s.release(flat(), false);
    for (let i = 0; i < 40; i++) s.step(1 / 30, flat());
    const before = s.x;
    // a crest comes in from the right at 350 px/s and passes over it
    let crestX = before + 300;
    let deepest = 0;
    let leftmost = Infinity;
    for (let i = 0; i < 60; i++) {
      crestX -= 350 / 30;
      s.step(1 / 30, flat([{ x: crestX, half: 40, height: 16 }]));
      deepest = Math.max(deepest, s.under);
      leftmost = Math.min(leftmost, s.x);
    }
    expect(deepest).toBe(1);
    expect(leftmost).toBeLessThan(before + 20); // pushed back from where it was paddling
    for (let i = 0; i < 30; i++) s.step(1 / 30, flat());
    expect(s.mode).toBe('swim');
    expect(s.under).toBe(0);
  });

  test('let go over its home it goes home', () => {
    const s = new Swimmer();
    s.grab(600, 300);
    s.release(flat(), true);
    expect(s.mode).toBe('out');
  });
});
