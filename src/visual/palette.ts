/* Ripple colour: OKLCH ramps, the dominant hue of a cover, and palette blending.
   Ported 1:1 from prototype/js/covers.js (the pixel-cover generator stays in the prototype). */

export type Rgb = [number, number, number];
export type HueChroma = { h: number; c: number };
export type Palette = {
  levels: string[];
  rgb: (Rgb | null)[];
  glow: (number[] | null)[];
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

const oklchToLinear = (L: number, C: number, h: number): Rgb => {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};

/* OKLCH → 8-bit sRGB, reducing chroma until the colour fits the gamut. */
export const oklch = (L: number, C: number, h: number): Rgb => {
  let c = C;
  let lin = oklchToLinear(L, c, h);
  while (c > 0 && lin.some((v) => v < -1e-4 || v > 1.0001)) {
    c = Math.max(0, c - 0.004);
    lin = oklchToLinear(L, c, h);
  }
  return lin.map((v) => Math.round(clamp01(toGamma(clamp01(v))) * 255)) as Rgb;
};

export const rgbToOklch = (r: number, g: number, b: number) => {
  const R = toLinear(r / 255);
  const G = toLinear(g / 255);
  const B = toLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * R + 0.5363137098 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(a, bb), h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 };
};

const hex = ([r, g, b]: Rgb) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/* Dominant saturated hue of an image, weighted by chroma × lightness.
   Returns null when nothing in the image is saturated enough (grey covers). */
export const extractHue = (img: ImageData): HueChroma | null => {
  const { data } = img;
  const bins = new Float32Array(36);
  const cx = new Float32Array(36);
  const cy = new Float32Array(36);
  const cc = new Float32Array(36);
  for (let i = 0; i < data.length; i += 4) {
    const { L, C, h } = rgbToOklch(data[i], data[i + 1], data[i + 2]);
    if (L < 0.3 || C < 0.04) continue;
    const w = C * L;
    const b = Math.floor(h / 10) % 36;
    bins[b] += w;
    cx[b] += Math.cos((h * Math.PI) / 180) * w;
    cy[b] += Math.sin((h * Math.PI) / 180) * w;
    cc[b] += C * w;
  }
  let best = 0;
  for (let b = 1; b < 36; b++) if (bins[b] > bins[best]) best = b;
  if (!bins[best]) return null;
  return { h: ((Math.atan2(cy[best], cx[best]) * 180) / Math.PI + 360) % 360, c: cc[best] / bins[best] };
};

/* Hue and chroma of a CSS hex colour, or null when it is (near) grey. */
export const hueOfHex = (value: string): HueChroma | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const { C, h } = rgbToOklch((n >> 16) & 255, (n >> 8) & 255, n & 255);
  return C < 0.04 ? null : { h, c: C };
};

/* Ripple palette from a hue: equal lightness steps for every colour so blue reads as well as amber. */
export const ripplePalette = ({ h, c }: HueChroma): Palette => {
  const k = Math.max(0.7, Math.min(1.2, c / 0.15));
  const steps: [number, number][] = [[0.32, 0.085], [0.5, 0.13], [0.7, 0.17], [0.91, 0.095]];
  const rgb = steps.map(([L, C]) => oklch(L, C * k, h));
  return {
    levels: ['', ...rgb.map(hex)],
    rgb: [null, ...rgb],
    glow: [null, null, null, [...rgb[2], 64], [...rgb[3], 150]],
  };
};

/* The original amber look, used when "colour from cover" is switched off. */
export const AMBER: Palette = (() => {
  const rgb: Rgb[] = [[0x4b, 0x2a, 0x0c], [0x94, 0x52, 0x0f], [0xe4, 0x84, 0x1a], [0xff, 0xc4, 0x5e]];
  return { levels: ['', ...rgb.map(hex)], rgb: [null, ...rgb], glow: [null, null, null, [228, 132, 26, 64], [255, 184, 82, 150]] };
})();

/* For covers without a dominant colour (black, white, grey): a clean white-on-black look. */
export const NEUTRAL: Palette = (() => {
  const rgb: Rgb[] = [[0x3a, 0x3a, 0x3a], [0x7a, 0x7a, 0x7a], [0xc8, 0xc8, 0xc8], [0xf4, 0xf4, 0xf4]];
  return { levels: ['', ...rgb.map(hex)], rgb: [null, ...rgb], glow: [null, null, null, [200, 200, 200, 56], [244, 244, 244, 130]] };
})();

/** The ripple palette for a cover: its dominant hue, or neutral white when it has none. */
export const paletteForCover = (hc: HueChroma | null): Palette => (hc ? ripplePalette(hc) : NEUTRAL);

/* Blend two palettes (0..1) — used for the cross-fade between tracks. */
export const mixPalette = (a: Palette, b: Palette, t: number): Palette => {
  const rgb: (Rgb | null)[] = [null];
  for (let i = 1; i <= 4; i++) {
    const from = a.rgb[i]!;
    const to = b.rgb[i]!;
    rgb.push(from.map((v, j) => Math.round(v + (to[j] - v) * t)) as Rgb);
  }
  const solid = rgb.slice(1) as Rgb[];
  return { levels: ['', ...solid.map(hex)], rgb, glow: [null, null, null, [...solid[2], 64], [...solid[3], 150]] };
};
