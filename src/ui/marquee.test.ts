import { expect, test } from 'vitest';
import { marquee } from './marquee';

test('a title that fits does not scroll', () => {
  expect(marquee(400, 500)).toEqual({ overflow: false, shift: 0, duration: 0 });
});

test('an overflowing title scrolls by the hidden part, at a calm reading speed', () => {
  const m = marquee(900, 500);
  expect(m.overflow).toBe(true);
  expect(m.shift).toBe(400 + 24); // the hidden part plus a little air past the fade
  expect(m.duration).toBeGreaterThan(4); // ~70 px/s plus pauses at both ends
  expect(m.duration).toBeLessThan(12);
});

test('very long titles are capped so the scroll does not drag on', () => {
  expect(marquee(5000, 500).duration).toBeLessThanOrEqual(20);
});
