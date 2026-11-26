import { describe, expect, test } from 'vitest';
import { Dancer, spikyPath } from './mascot';

const noBlink = () => 0.99;

describe('spikyPath', () => {
  test('is the same every time and stays inside the view', () => {
    const p = spikyPath();
    expect(spikyPath()).toBe(p);
    const nums = p.replace(/[MLZ]/g, ' ').trim().split(/\s+/).map(Number);
    for (let i = 0; i < nums.length; i += 2) {
      expect(nums[i]).toBeGreaterThan(0);
      expect(nums[i]).toBeLessThan(64);
      expect(nums[i + 1]).toBeGreaterThan(0);
      expect(nums[i + 1]).toBeLessThanOrEqual(44);
    }
  });
});

describe('Dancer', () => {
  test('squashes on the beat and hops between beats', () => {
    const d = new Dancer(noBlink);
    const beat = { t: 10, amp: 1, n: 1, prevT: 9.5 };
    const on = d.step(1 / 30, { playing: true, vt: 10, beat });
    expect(on.sy).toBeLessThan(0.9);
    expect(on.sx).toBeGreaterThan(1.1);
    const mid = d.step(1 / 30, { playing: true, vt: 10.25, beat });
    expect(mid.y).toBeLessThan(-2);
    expect(mid.sy).toBeCloseTo(1, 1);
  });

  test('leans to alternate sides beat by beat', () => {
    const d = new Dancer(noBlink);
    let p = d.step(0, { playing: true, vt: 0, beat: null });
    for (let i = 0; i < 15; i++) p = d.step(1 / 30, { playing: true, vt: 10.2, beat: { t: 10, amp: 1, n: 1, prevT: 9.5 } });
    expect(p.tilt).toBeGreaterThan(5);
    for (let i = 0; i < 15; i++) p = d.step(1 / 30, { playing: true, vt: 10.7, beat: { t: 10.5, amp: 1, n: 2, prevT: 10 } });
    expect(p.tilt).toBeLessThan(-5);
  });

  test('squints on the first beat of a bar', () => {
    const d = new Dancer(noBlink);
    expect(d.step(1 / 30, { playing: true, vt: 10.1, beat: { t: 10, amp: 1, n: 0, prevT: 9.5 } }).happy).toBe(true);
    expect(d.step(1 / 30, { playing: true, vt: 10.1, beat: { t: 10, amp: 1, n: 1, prevT: 9.5 } }).happy).toBe(false);
  });

  test('stands still (only breathing) while paused, and blinks now and then', () => {
    const d = new Dancer(() => 0);
    let blinked = false;
    for (let i = 0; i < 30 * 6; i++) {
      const p = d.step(1 / 30, { playing: false, vt: 0, beat: { t: 0, amp: 1, n: 0, prevT: null } });
      expect(p.y).toBe(0);
      expect(Math.abs(p.tilt)).toBeLessThan(0.01);
      if (p.blink > 0.5) blinked = true;
    }
    expect(blinked).toBe(true);
  });
});
