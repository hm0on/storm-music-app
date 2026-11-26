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

describe('Spiky reactions', () => {
  const idle = { playing: false, vt: 0, beat: null };

  test('poked five times it jumps high and spins round once', () => {
    const d = new Dancer(() => 0.99);
    d.step(0, idle);
    d.react('jump');
    let top = 0;
    let p = d.step(0, idle);
    for (let i = 0; i < 30; i++) { p = d.step(1 / 30, idle); top = Math.min(top, p.y); }
    expect(top).toBeLessThan(-0.4);
    expect(p.happy).toBe(true);
    for (let i = 0; i < 60; i++) p = d.step(1 / 30, idle);
    expect(p.y).toBeCloseTo(0, 1);
  });

  test('falls asleep after a long pause, and wakes up when the music comes back', () => {
    const d = new Dancer(() => 0.99);
    let p = d.step(0, idle);
    for (let i = 0; i < 30 * 25; i++) p = d.step(1 / 30, idle);
    expect(p.zzz).toBeGreaterThanOrEqual(0);
    expect(p.blink).toBe(1);
    p = d.step(1 / 30, { playing: true, vt: 0, beat: null });
    expect(p.zzz).toBe(-1);
  });

  test('a like makes it happy, bouncy and shows a heart', () => {
    const d = new Dancer(() => 0.99);
    d.step(0, idle);
    d.react('like');
    let p = d.step(0.2, idle);
    expect(p.happy).toBe(true);
    expect(p.heart).toBeGreaterThan(0);
    expect(p.y).toBeLessThan(0);
    for (let i = 0; i < 60; i++) p = d.step(1 / 30, idle);
    expect(p.heart).toBe(-1);
  });

  test('a dislike shakes its head', () => {
    const d = new Dancer(() => 0.99);
    d.step(0, idle);
    d.react('dislike');
    const yaws: number[] = [];
    for (let i = 0; i < 18; i++) yaws.push(d.step(1 / 30, idle).yaw);
    expect(Math.max(...yaws)).toBeGreaterThan(0.2);
    expect(Math.min(...yaws)).toBeLessThan(-0.2);
  });

  test('a new track startles it: a jump with wide eyes', () => {
    const d = new Dancer(() => 0.99);
    d.step(0, idle);
    d.react('track');
    const p = d.step(0.12, idle);
    expect(p.wide).toBe(true);
    expect(p.y).toBeLessThan(-0.1);
  });

  test('looks towards the pointer while it is not dancing', () => {
    const d = new Dancer(() => 0.99);
    let p = d.step(0, { ...idle, look: 1 });
    for (let i = 0; i < 30; i++) p = d.step(1 / 30, { ...idle, look: 1 });
    expect(p.yaw).toBeGreaterThan(0.3);
  });

  test('draws its z-s and the heart in their own colours', () => {
    const px = rasterSpiky({ ...REST, blink: 1, zzz: 0.2, heart: 0.3 });
    let light = 0;
    let pink = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (!px[i + 3]) continue;
      if (px[i] > 0xd0 && px[i + 1] > 0xd0) light++;
      if (px[i] === 0xff && px[i + 1] === 0x5c) pink++;
    }
    expect(light).toBeGreaterThan(3);
    expect(pink).toBeGreaterThan(5);
  });

  test('can wear the interface colour', () => {
    const blue = rasterSpiky(REST, undefined, [[10, 20, 80], [20, 40, 140], [40, 80, 200], [90, 140, 240]]);
    let bluish = 0;
    for (let i = 0; i < blue.length; i += 4) if (blue[i + 3] && blue[i + 2] > blue[i] + 60) bluish++;
    expect(bluish).toBeGreaterThan(150);
  });
});
