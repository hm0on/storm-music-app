/* Generated pixel covers + colour extraction.
   Each cover is a 32×32 piece of pixel art drawn from a motif and an OKLCH hue ramp, ordered-
   dithered so it shares the ripple's raster texture. The ripple palette is then *extracted*
   from the cover's pixels (dominant saturated hue), so artwork and visualizer always agree. */
(function () {
  'use strict';

  const N = 32;
  const TAU = Math.PI * 2;
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  /* ── OKLCH ↔ sRGB ── */
  const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

  const oklchToLinear = (L, C, h) => {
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
  const oklch = (L, C, h) => {
    let c = C;
    let lin = oklchToLinear(L, c, h);
    while (c > 0 && lin.some((v) => v < -1e-4 || v > 1.0001)) {
      c = Math.max(0, c - 0.004);
      lin = oklchToLinear(L, c, h);
    }
    return lin.map((v) => Math.round(clamp01(toGamma(clamp01(v))) * 255));
  };

  const rgbToOklch = (r, g, b) => {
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

  const hex = ([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

  /* ── tiny deterministic noise ── */
  const hash = (x, y, s) => {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const vnoise = (x, y, s) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi, s);
    const b = hash(xi + 1, yi, s);
    const c = hash(xi, yi + 1, s);
    const d = hash(xi + 1, yi + 1, s);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const fbm = (x, y, s) => vnoise(x, y, s) * 0.6 + vnoise(x * 2, y * 2, s + 7) * 0.3 + vnoise(x * 4, y * 4, s + 13) * 0.1;

  /* ── motifs: (u, v, x, y, seed) → { v: 0..1 intensity, accent?: bool } ── */
  const MOTIFS = {
    // Low Signal — a striped sun sinking into a ruled sea
    horizon(u, v, x, y) {
      const hz = 0.66;
      let val = 0.05 + 0.42 * Math.pow(clamp01(1 - Math.abs(v - hz) * 2.4), 2);
      const d = Math.hypot(u - 0.5, v - 0.47);
      if (d < 0.25 && v < hz) {
        const cut = v > 0.46 && y % (v > 0.56 ? 2 : 3) === 0;
        if (!cut) val = 0.98 - (v - 0.22) * 0.75;
      }
      if (v >= hz) {
        const spread = 0.08 + (v - hz) * 0.9;
        val = y % 2 === 0 ? 0.06 + 0.55 * clamp01(1 - Math.abs(u - 0.5) / spread) : 0.03;
      }
      const star = v < 0.3 && hash(x, y, 3) < 0.035;
      return star ? { v: 0.8, accent: true } : { v: val };
    },
    // Sodium Hours — a street lamp pouring a cone of light
    sodium(u, v, x, y) {
      const lx = 0.64;
      const ly = 0.2;
      let val = 0.04 + 0.6 * Math.exp(-Math.hypot(u - lx, (v - ly) * 1.2) * 7);
      if (Math.abs(u - lx) < 0.018 && v > ly) val = Math.max(val, 0.42);
      if (Math.abs(u - lx) < 0.07 && Math.abs(v - ly) < 0.025) val = 1;
      const spread = (v - ly) * 0.52;
      if (v > ly + 0.03 && Math.abs(u - lx) < spread) val = Math.max(val, 0.62 * (1 - (v - ly) / 1.1) + 0.12);
      if (v > 0.86) val = Math.max(val * 0.85, 0.14) + (Math.abs(u - lx) < 0.3 ? 0.2 : 0);
      const rain = Math.abs(u - lx) < spread && (x + y * 2) % 7 === 0 && hash(x, y, 5) < 0.4 && v < 0.84;
      return rain ? { v: 0.75, accent: true } : { v: val };
    },
    // Afterglow Telemetry — oscilloscope traces over a grid
    telemetry(u, v, x, y) {
      let val = (x % 8 === 0 || y % 8 === 0) ? 0.16 : 0.04;
      const traces = [[0.5, 0.2, 1.1, 0.4, 1], [0.5, 0.13, 2.3, 1.9, 0.68], [0.52, 0.08, 4.2, 0.2, 0.46]];
      for (const [c, a, f, p, b] of traces) {
        const ty = c + a * Math.sin(u * TAU * f + p);
        if (Math.abs(v - ty) < 0.028) val = Math.max(val, b);
      }
      const blip = Math.abs(v - (0.5 + 0.2 * Math.sin(0.72 * TAU * 1.1 + 0.4))) < 0.05 && Math.abs(u - 0.72) < 0.05;
      return blip ? { v: 1, accent: true } : { v: val };
    },
    // Night Shift Cartography — contour lines and a dashed route
    contour(u, v, x, y, seed) {
      const n = fbm(u * 2.6, v * 2.6, seed);
      const lvl = n * 8;
      const frac = lvl - Math.floor(lvl);
      let val = frac < 0.16 ? 0.3 + 0.7 * n : 0.05 + 0.08 * n;
      const routeY = 0.85 - u * 0.62 + 0.06 * Math.sin(u * 9);
      const onRoute = Math.abs(v - routeY) < 0.03 && x % 4 < 2;
      if (onRoute) return { v: 0.95, accent: true };
      return { v: val };
    },
    // Static Lullaby — a crescent moon in TV static
    static(u, v, x, y, seed) {
      let val = hash(x, y, seed) * 0.28 * (y % 2 ? 0.6 : 1);
      const inMoon = Math.hypot(u - 0.48, v - 0.47) < 0.27;
      const bite = Math.hypot(u - 0.6, v - 0.39) < 0.23;
      if (inMoon && !bite) val = 0.72 + 0.26 * (1 - v);
      const star = !inMoon && hash(x, y, seed + 9) < 0.02;
      return star ? { v: 0.9, accent: true } : { v: val };
    },
    // Harbor Frequency — a lighthouse beam over ruled waves
    harbor(u, v, x, y) {
      let val = 0.05 + 0.1 * (1 - v);
      const bx = 0.22;
      const by = 0.4;
      const ang = Math.atan2(v - by, u - bx);
      if (u > bx && Math.abs(ang + 0.12) < 0.16) val = Math.max(val, 0.6 * (1 - (u - bx) * 0.9));
      if (Math.abs(u - bx) < 0.04 && v > by && v < 0.72) val = 0.55;
      if (Math.abs(u - bx) < 0.03 && Math.abs(v - by) < 0.03) val = 1;
      if (v > 0.72) {
        const crest = Math.sin(u * TAU * 2.2 + y * 1.7) > 0.55;
        if (crest) return { v: 0.5 + 0.3 * (1 - (v - 0.72) * 2), accent: y % 3 === 0 };
        val = 0.1;
      }
      return { v: val };
    },
    // Ember Protocol — nested diamonds over rising heat
    ember(u, v, x, y, seed) {
      const d = Math.abs(u - 0.5) + Math.abs(v - 0.45);
      let val = 0.04;
      const band = (d * 7) % 1;
      if (d < 0.5 && band < 0.34) val = 0.95 - d * 1.1;
      const heat = clamp01((v - 0.55) * 2.2) * (0.55 + 0.45 * vnoise(u * 6, v * 3 + 2, seed));
      val = Math.max(val, heat * 0.85);
      if (d < 0.06) return { v: 1, accent: true };
      return { v: val };
    },
    // Long Wave Goodnight — one slow wave under stars
    longwave(u, v, x, y, seed) {
      let val = 0.04 + 0.08 * v;
      const w1 = 0.6 + 0.17 * Math.sin(u * TAU * 0.85 + 1.1);
      const w2 = 0.66 + 0.1 * Math.sin(u * TAU * 1.4 + 2.6);
      if (Math.abs(v - w1) < 0.07) val = 0.9 - Math.abs(v - w1) * 5;
      else if (Math.abs(v - w2) < 0.025) val = 0.38;
      if (v > w1 + 0.07) val = Math.max(val, 0.12 + (y % 3 === 0 ? 0.1 : 0));
      const star = v < w1 - 0.15 && hash(x, y, seed) < 0.03;
      return star ? { v: 0.85, accent: true } : { v: val };
    },
  };

  /* ── palette ramps ── */
  const COVER_RAMP = [[0.13, 0.025], [0.24, 0.065], [0.38, 0.11], [0.55, 0.15], [0.72, 0.16], [0.9, 0.085]];

  /* Draw a cover onto a 32×32 canvas. */
  const makeCover = (track, index) => {
    const { motif, hue, hue2 } = track.cover;
    const ramp = COVER_RAMP.map(([L, C]) => oklch(L, C, hue));
    const accent = oklch(0.8, 0.15, hue2);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = N;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(N, N);
    const fn = MOTIFS[motif] || MOTIFS.horizon;
    const seed = 17 + index * 31;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = (x + 0.5) / N;
        const v = (y + 0.5) / N;
        const px = fn(u, v, x, y, seed);
        const vig = 1 - 0.28 * Math.pow(Math.hypot(u - 0.5, v - 0.5) * 1.4, 2);
        const o = (y * N + x) * 4;
        let rgb;
        if (px.accent) {
          rgb = accent;
        } else {
          const lv = Math.min(5, Math.floor(clamp01(px.v * vig) * 5 + BAYER[(y & 3) * 4 + (x & 3)]));
          rgb = ramp[lv];
        }
        img.data[o] = rgb[0];
        img.data[o + 1] = rgb[1];
        img.data[o + 2] = rgb[2];
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  };

  /* Dominant saturated hue of an image, weighted by chroma × lightness. */
  const extractHue = (canvas) => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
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
    if (!bins[best]) return { h: 62, c: 0.16 };
    return { h: ((Math.atan2(cy[best], cx[best]) * 180) / Math.PI + 360) % 360, c: cc[best] / bins[best] };
  };

  /* Ripple palette from a hue: equal lightness steps for every colour so blue reads as well as amber. */
  const ripplePalette = ({ h, c }) => {
    const k = Math.max(0.7, Math.min(1.2, c / 0.15));
    const steps = [[0.32, 0.085], [0.5, 0.13], [0.7, 0.17], [0.91, 0.095]];
    const rgb = steps.map(([L, C]) => oklch(L, C * k, h));
    return {
      levels: ['', ...rgb.map(hex)],
      rgb: [null, ...rgb],
      glow: [null, null, null, [...rgb[2], 64], [...rgb[3], 150]],
    };
  };

  /* The original amber look, used when "colour from cover" is switched off. */
  const AMBER = (() => {
    const rgb = [[0x4b, 0x2a, 0x0c], [0x94, 0x52, 0x0f], [0xe4, 0x84, 0x1a], [0xff, 0xc4, 0x5e]];
    return { levels: ['', ...rgb.map(hex)], rgb: [null, ...rgb], glow: [null, null, null, [228, 132, 26, 64], [255, 184, 82, 150]] };
  })();

  /* Blend two palettes (0..1) — used for the cross-fade between tracks. */
  const mixPalette = (a, b, t) => {
    const rgb = [null];
    for (let i = 1; i <= 4; i++) rgb.push(a.rgb[i].map((v, j) => Math.round(v + (b.rgb[i][j] - v) * t)));
    return { levels: ['', ...rgb.slice(1).map(hex)], rgb, glow: [null, null, null, [...rgb[3], 64], [...rgb[4], 150]] };
  };

  window.NocturneCovers = { makeCover, extractHue, ripplePalette, mixPalette, AMBER };
})();
