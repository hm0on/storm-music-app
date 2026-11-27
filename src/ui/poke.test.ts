import { describe, expect, test } from 'vitest';
import { createTapCounter } from './poke';

describe('five taps', () => {
  test('fires on the fifth quick tap, then starts counting again', () => {
    const tap = createTapCounter(5, 450);
    expect([0, 200, 400, 600, 800].map((t) => tap(t))).toEqual([false, false, false, false, true]);
    expect([1000, 1200, 1400, 1600].map((t) => tap(t))).toEqual([false, false, false, false]);
    expect(tap(1800)).toBe(true);
  });

  test('a pause between taps starts over', () => {
    const tap = createTapCounter(5, 450);
    for (const t of [0, 200, 400, 600]) tap(t);
    expect(tap(1500)).toBe(false);
  });
});
