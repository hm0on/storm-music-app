import { describe, expect, test } from 'vitest';
import { AMBER, extractHue, mixPalette, ripplePalette } from './palette';

const solidImageData = (w: number, h: number, [r, g, b]: [number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { data, width: w, height: h } as ImageData;
};

describe('extractHue', () => {
  test('finds the dominant saturated hue', () => {
    const hc = extractHue(solidImageData(32, 32, [230, 60, 40]));
    expect(hc).not.toBeNull();
    expect(hc!.h).toBeGreaterThan(15);
    expect(hc!.h).toBeLessThan(45);
  });

  test('returns null for a grey image', () => {
    expect(extractHue(solidImageData(32, 32, [153, 153, 153]))).toBeNull();
  });
});

describe('palettes', () => {
  test('mixPalette returns the endpoints at 0 and 1', () => {
    const a = ripplePalette({ h: 30, c: 0.15 });
    const b = ripplePalette({ h: 200, c: 0.15 });
    expect(mixPalette(a, b, 0).levels).toEqual(a.levels);
    expect(mixPalette(a, b, 1).levels).toEqual(b.levels);
  });

  test('AMBER keeps the prototype colours', () => {
    expect(AMBER.levels).toEqual(['', '#4b2a0c', '#94520f', '#e4841a', '#ffc45e']);
  });
});
