import { describe, expect, test } from 'vitest';
import { Dancer, rasterSpiky, REST, SPIKY_GRID } from './mascot';

const noBlink = () => 0.99;

describe('rasterSpiky', () => {
  const { w, h } = SPIKY_GRID;
  const count = (px: Uint8ClampedArray, pred: (r: number, g: number, b: number) => boolean) => {
    let n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] && pred(px[i], px[i + 1], px[i + 2])) n++;
    return n;
  };
  const ink = (r: number) => r < 0x40;

  test('draws an orange ball with a face, flat at the bottom', () => {
    const px = rasterSpiky(REST);
    expect(count(px, (r) => r > 0x80)).toBeGreaterThan(150);
    expect(count(px, ink)).toBeGreaterThanOrEqual(10);
    const lastRow = Array.from({ length: w }, (_, x) => px[((h - 1) * w + x) * 4 + 3]);
    expect(lastRow.every((a) => a === 0)).toBe(true);
  });

  test('the face turns away with the ball', () => {
    expect(count(rasterSpiky({ ...REST, yaw: Math.PI }), ink)).toBe(0);
  });

  test('shut eyes leave less ink than open ones', () => {
    expect(count(rasterSpiky({ ...REST, blink: 1 }), ink)).toBeLessThan(count(rasterSpiky(REST), ink));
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
    expect(mid.y).toBeLessThan(-0.12);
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
