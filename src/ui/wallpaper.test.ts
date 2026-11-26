import { expect, test } from 'vitest';
import { coverRect } from './wallpaper';

test('a wallpaper covers the window without stretching, centred', () => {
  // a wide picture in a tall window: as tall as the window, overflowing left and right equally
  expect(coverRect(2000, 1000, 800, 800)).toEqual({ x: -400, y: 0, w: 1600, h: 800 });
  // a tall picture in a wide window: as wide as the window
  expect(coverRect(1000, 2000, 1200, 600)).toEqual({ x: 0, y: -900, w: 1200, h: 2400 });
});
