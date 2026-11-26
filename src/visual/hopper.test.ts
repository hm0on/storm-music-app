import { describe, expect, test } from 'vitest';
import { Hopper, type HopInput } from './hopper';

const home = { x: 900, y: 40 };
const line = (key: string, top = 400, left = 300, right = 700) => ({ key, left, right, top });
const beat = (t: number, n = 1) => ({ t, n, period: 0.5 });

/* run the hopper at 60 fps from `from` to `to` seconds with a fixed input */
const run = (h: Hopper, from: number, to: number, input: Omit<HopInput, 'now'>) => {
  let out = h.step({ ...input, now: from });
  for (let t = from; t <= to; t += 1 / 60) out = h.step({ ...input, now: t });
  return out;
};

describe('Hopper', () => {
  test('sits on its button while the lyrics are closed', () => {
    const h = new Hopper();
    const out = run(h, 0, 2, { lyrics: false, home, line: null, beat: null });
    expect(out.home).toBe(true);
    expect(out).toMatchObject({ x: home.x, y: home.y });
  });

  test('falls onto the current line when the lyrics open, then hops along it on the beat', () => {
    const h = new Hopper();
    let out = run(h, 0, 0.3, { lyrics: true, home, line: line('a'), beat: null });
    expect(out.home).toBe(false);
    expect(out.air).toBeGreaterThan(0); // on its way down
    out = run(h, 0.3, 1.5, { lyrics: true, home, line: line('a'), beat: null });
    expect(out.air).toBe(-1);
    expect(out.y).toBeCloseTo(400);
    expect(out.x).toBeGreaterThanOrEqual(300);
    expect(out.x).toBeLessThanOrEqual(700);

    const before = out.x;
    out = run(h, 1.5, 1.55, { lyrics: true, home, line: line('a'), beat: beat(1.5) });
    expect(out.air).toBe(-1); // on the beat it crouches…
    expect(out.squash).toBeGreaterThan(0);
    out = run(h, 1.55, 1.75, { lyrics: true, home, line: line('a'), beat: beat(1.5) });
    expect(out.air).toBeGreaterThan(0); // …then takes off
    expect(out.y).toBeLessThan(out.ground);
    out = run(h, 1.75, 2.2, { lyrics: true, home, line: line('a'), beat: beat(1.5) });
    expect(out.air).toBe(-1);
    expect(Math.abs(out.x - before)).toBeGreaterThan(10);
    expect(out.y).toBeCloseTo(400);
  });

  test('stays inside the line, turning back at its ends', () => {
    const h = new Hopper();
    run(h, 0, 1.5, { lyrics: true, home, line: line('a', 400, 300, 420), beat: null });
    let t = 1.5;
    for (let i = 0; i < 12; i++, t += 0.6) {
      const out = run(h, t, t + 0.59, { lyrics: true, home, line: line('a', 400, 300, 420), beat: beat(t) });
      expect(out.x).toBeGreaterThanOrEqual(300);
      expect(out.x).toBeLessThanOrEqual(420);
    }
  });

  test('jumps to the next line when the singing moves on, and follows it as it scrolls', () => {
    const h = new Hopper();
    run(h, 0, 1.5, { lyrics: true, home, line: line('a', 400), beat: null });
    let out = run(h, 1.5, 2.5, { lyrics: true, home, line: line('b', 450, 200, 600), beat: beat(1.6) });
    expect(out.y).toBeCloseTo(450);
    expect(out.x).toBeGreaterThanOrEqual(200);
    out = run(h, 2.5, 2.7, { lyrics: true, home, line: line('b', 380, 200, 600), beat: beat(1.6) });
    expect(out.y).toBeCloseTo(380);
  });

  test('goes home when the lyrics close and sits there again', () => {
    const h = new Hopper();
    run(h, 0, 1.5, { lyrics: true, home, line: line('a'), beat: null });
    let out = run(h, 1.5, 1.7, { lyrics: false, home, line: null, beat: null });
    expect(out.home).toBe(false);
    expect(out.air).toBeGreaterThan(0);
    out = run(h, 1.7, 3, { lyrics: false, home, line: null, beat: null });
    expect(out.home).toBe(true);
    expect(out).toMatchObject({ x: home.x, y: home.y });
  });

  test('goes home when the line it stood on is gone for a while, and comes back with the next one', () => {
    const h = new Hopper();
    run(h, 0, 1.5, { lyrics: true, home, line: line('a'), beat: null });
    let out = run(h, 1.5, 2.5, { lyrics: true, home, line: null, beat: null });
    expect(out.home).toBe(false); // a short gap: it waits on the spot
    out = run(h, 2.5, 6, { lyrics: true, home, line: null, beat: null });
    expect(out.home).toBe(true);
    out = run(h, 6, 7.5, { lyrics: true, home, line: line('b'), beat: null });
    expect(out.home).toBe(false);
    expect(out.y).toBeCloseTo(400);
  });

  test('waits on its button until a line is being sung', () => {
    const h = new Hopper();
    const out = run(h, 0, 2, { lyrics: true, home, line: null, beat: beat(1) });
    expect(out.home).toBe(true);
  });
});

describe('Hopper on words', () => {
  const words = [320, 400, 480, 560, 640];
  const wline = (key: string, progress: number, top = 400) => ({ key, left: 300, right: 700, top, words, progress });

  test('lands on the first word of a new line', () => {
    const h = new Hopper();
    const out = run(h, 0, 1.5, { lyrics: true, home, line: wline('a', 0), beat: null });
    expect(out.x).toBeCloseTo(320);
  });

  test('on each beat it hops to the word being sung', () => {
    const h = new Hopper();
    run(h, 0, 1.5, { lyrics: true, home, line: wline('a', 0), beat: null });
    let out = run(h, 1.5, 2.2, { lyrics: true, home, line: wline('a', 0.5), beat: beat(1.5) });
    expect(out.x).toBeCloseTo(480);
    out = run(h, 2.2, 2.9, { lyrics: true, home, line: wline('a', 0.95), beat: beat(2.2) });
    expect(out.x).toBeCloseTo(640);
  });

  test('on the same word it just hops on the spot', () => {
    const h = new Hopper();
    run(h, 0, 1.5, { lyrics: true, home, line: wline('a', 0.05), beat: null });
    let out = run(h, 1.5, 1.75, { lyrics: true, home, line: wline('a', 0.1), beat: beat(1.5) });
    expect(out.air).toBeGreaterThan(0);
    out = run(h, 1.75, 2.2, { lyrics: true, home, line: wline('a', 0.1), beat: beat(1.5) });
    expect(out.x).toBeCloseTo(320);
  });

  test('follows the words even without a beat', () => {
    const h = new Hopper();
    run(h, 0, 1.5, { lyrics: true, home, line: wline('a', 0), beat: null });
    const out = run(h, 1.5, 3, { lyrics: true, home, line: wline('a', 0.7), beat: null });
    expect(out.x).toBeCloseTo(560);
  });
});

describe('Hopper led by the words', () => {
  const words = [320, 400, 480, 560, 640];
  const wline = (progress: number) => ({ key: 'a', left: 300, right: 700, top: 400, words, progress, wordSec: 0.4 });

  test('a new word is a hop right away, no beat needed', () => {
    const h = new Hopper();
    run(h, 0, 1.5, { lyrics: true, home, line: wline(0), beat: null });
    const out = run(h, 1.5, 2.0, { lyrics: true, home, line: wline(0.25), beat: null });
    expect(out.x).toBeCloseTo(400);
  });

  test('on a long word with no beat it still bounces now and then', () => {
    const h = new Hopper();
    run(h, 0, 1.5, { lyrics: true, home, line: wline(0), beat: null });
    let airborne = false;
    for (let t = 1.5; t < 4.5; t += 1 / 60) if (h.step({ lyrics: true, home, line: wline(0.05), beat: null, now: t }).air > 0) airborne = true;
    expect(airborne).toBe(true);
  });
});
