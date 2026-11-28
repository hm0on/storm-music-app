/* Pixel ripple, ported 1:1 from prototype/js/ripple.js.
   RippleModel holds the grid, the text mask and the rings of a frame; RippleField draws it with
   canvas 2D (fallback), RippleGL (rippleGL.ts) draws the same model on the GPU.
   The frame is a pure function of (preset, t), so pausing the clock freezes the exact frame
   and seeking re-renders the matching moment. Everything is computed on a coarse cell grid and
   drawn as crisp squares. Ring bands are solid so each wave reads as one unbroken line; only the
   soft afterglow behind a ring is ordered-dithered. */
import type { Palette } from './palette';
import type { SeaFrame, ShoreFrame } from './sea';

export type RipplePreset = {
  seed: number;
  bpm: number;
  life: number;
  speed: number;
  reach: number;
  thick: number[];
  amp: number[];
  segs: [number, number];
  gap: number;
  tail: number;
  offbeat: number;
  every?: number;
};

export type RippleLayout = {
  width: number;
  height: number;
  dpr: number;
  cell: number;
  gap: number;
  centerX: number;
  centerY: number;
  coreRadius?: number;
};

export type MaskRect = { x: number; y: number; w: number; h: number };

/** `age`: 0 at the ring's birth → 1 at the end of its life. */
export type Ring = { r: number; amp: number; thick: number; tail: number; reach: number; lead: number; round: number; age: number };

/** A ring's start: when it was emitted (seconds of track time), how bright, and its index (cycles thick/amp). */
export type Birth = { t: number; amp: number; n: number };

type Geometry = { R: number; r0: number; scale: number };

/* The prototype's clock: one ring every `every` beats from t = 0. */
export const periodicBirths = (p: RipplePreset, t: number): Birth[] => {
  const beat = 60 / p.bpm;
  const period = beat * (p.every || (p.bpm >= 100 ? 3 : 2));
  const life = p.life * beat;
  const nNow = Math.max(0, Math.floor(t / period + 1e-9));
  const span = Math.ceil(life / period) + 1;
  const out: Birth[] = [];
  for (let n = nNow; n >= Math.max(0, nNow - span); n--) out.push({ t: n * period, amp: p.amp[n % p.amp.length], n });
  return out;
};

/* Rings alive at `t` for the given births, with the preset's shape. */
export const ringsAt = (p: RipplePreset, births: Birth[], t: number, { R, r0, scale }: Geometry, sway = 0): Ring[] => {
  const life = p.life * (60 / p.bpm);
  const rings: Ring[] = [];
  for (const b of births) {
    const age = t - b.t;
    if (age < 0 || age >= life) continue;
    const a = age / life;
    const thick = p.thick[b.n % p.thick.length] * (1 + a * 0.9) * scale;
    const tail = Math.min(p.tail, 8) * 0.28 * (0.5 + a) * scale;
    rings.push({
      r: Math.max(0.5, r0 + 0.5 + (R - r0) * (1 - Math.pow(1 - a, p.speed)) + sway * 4.5 * scale * (0.6 + 0.4 * a)),
      amp: b.amp * Math.pow(1 - a, 0.6) * (1 + 0.06 * sway),
      thick,
      tail,
      reach: thick + tail * 3,
      lead: Math.max(1, 1.25 * scale),
      // 0 = square (at the cover's edge) → 1 = circle, as the ring travels outward
      round: r0 > 1 ? Math.min(1, a / 0.45) ** 0.7 : 1,
      age: a,
    });
  }
  return rings;
};

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const DEFAULT_PALETTE: Palette = {
  levels: ['', '#4b2a0c', '#94520f', '#e4841a', '#ffc45e'],
  rgb: [null, [0x4b, 0x2a, 0x0c], [0x94, 0x52, 0x0f], [0xe4, 0x84, 0x1a], [0xff, 0xc4, 0x5e]],
  glow: [null, null, null, [228, 132, 26, 64], [255, 184, 82, 150]],
};

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** One frame of the visual: the rings (pixel style), plus time, beat pulse and energy (gradient style). */
export type FrameState = { rings: Ring[]; maxR: number; coreR: number; pulse: number; gain: number; t: number; energy: number };

export type VisualStyle = 'pixels' | 'blob' | 'liquid' | 'echo' | 'waves' | 'shore';

/** Everything about the ripple except how it is drawn. */
export class RippleModel {
  preset: RipplePreset | null = null;
  /** Beat-driven ring starts; null = the preset's steady clock. */
  births: Birth[] | null = null;
  palette: Palette = DEFAULT_PALETTE;
  gain = 1; // overall intensity (visualizer setting)
  r0 = 0; // rings are born at this radius (the cover's edge), in cells
  style: VisualStyle = 'pixels';
  /** Wall-clock seconds: the gradient keeps morphing slowly even while paused. */
  wall = 0;
  /** The cover image, for the echo style. */
  cover: HTMLImageElement | null = null;
  /** The sea, for the waves style (it runs on the wall clock, so it is set from outside). */
  sea: SeaFrame | ShoreFrame | null = null;
  /** Colours of the beach seen from above: deep water, shallow water, sand, foam. */
  shoreColors: Palette | null = null;

  dpr = 1; cw = 0; ch = 0; csd = 0; gapd = 0; cols = 0; rows = 0; oxd = 0; oyd = 0; ccx = 0; ccy = 0; R = 0;
  /** Per-cell brightness multiplier (1 = free, low near text). */
  mask = new Float32Array(0);
  /** Bumped when the grid or the mask changes, so GPU copies know to re-upload. */
  version = 0;

  configure({ width, height, dpr, cell, gap, centerX, centerY, coreRadius = 0 }: RippleLayout) {
    const cw = Math.max(1, Math.round(width * dpr));
    const ch = Math.max(1, Math.round(height * dpr));
    const csd = Math.max(2, Math.round(cell * dpr));
    const gapd = Math.max(1, Math.round(gap * dpr));
    const cols = Math.ceil(cw / csd);
    const rows = Math.ceil(ch / csd);
    const oxd = Math.floor((cw - cols * csd) / 2);
    const oyd = Math.floor((ch - rows * csd) / 2);
    const ccx = Math.floor((centerX * dpr - oxd) / csd);
    const ccy = Math.floor((centerY * dpr - oyd) / csd);
    Object.assign(this, { dpr, cw, ch, csd, gapd, cols, rows, oxd, oyd, ccx, ccy });
    this.mask = new Float32Array(cols * rows).fill(1);
    this.R = Math.min(cols * 0.5, rows * 0.62);
    this.r0 = (coreRadius * dpr) / csd;
    this.version++;
  }

  /* Rects in CSS px (canvas space). Cells under / near them are dimmed so text stays readable. */
  setMask(rects: MaskRect[], { floor = 0.1, inner = 8, outer = 110 } = {}) {
    const { cols, rows, csd, oxd, oyd, dpr, mask } = this;
    const rs = rects.map((r) => ({ l: r.x * dpr, t: r.y * dpr, r: (r.x + r.w) * dpr, b: (r.y + r.h) * dpr }));
    const innerD = inner * dpr;
    const outerD = outer * dpr;
    for (let y = 0, i = 0; y < rows; y++) {
      const py = oyd + (y + 0.5) * csd;
      for (let x = 0; x < cols; x++, i++) {
        const px = oxd + (x + 0.5) * csd;
        let best = Infinity;
        for (const q of rs) {
          const dx = Math.max(q.l - px, 0, px - q.r);
          const dy = Math.max(q.t - py, 0, py - q.b);
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < best) best = d;
        }
        mask[i] = rs.length ? floor + (1 - floor) * smoothstep(innerD, outerD, best) : 1;
      }
    }
    this.version++;
  }

  setPreset(preset: RipplePreset) { this.preset = preset; }

  setPalette(palette: Palette) { this.palette = palette; }

  /* sway (-1..1): nudges every existing ring outward/inward by a few cells without changing
     which rings exist, so a paused frame can ebb and return without emitting new rings. */
  frame(t: number, sway = 0): FrameState {
    const p = this.preset!;
    const beat = 60 / p.bpm;
    const R = this.R * (p.reach || 1);
    const r0 = Math.min(this.r0, R * 0.5);
    const scale = Math.max(0.3, R / 110);
    const births = this.births ?? periodicBirths(p, t);
    const rings = ringsAt(p, births, t, { R, r0, scale }, sway);
    let lastBirth = -Infinity;
    for (const b of births) if (b.t <= t && b.t > lastBirth) lastBirth = b.t;
    let maxR = 0;
    for (const g of rings) maxR = Math.max(maxR, g.r + 1);
    const pulse = Math.max(0, 1 - (t - lastBirth) / (beat * 0.45));
    // with a cover in the middle the source cluster is hidden behind it
    const coreR = r0 > 1 ? -1 : (1.2 + pulse * 2.6) * Math.max(0.5, scale);
    // how hard the music is hitting right now: the brightest ring still near its start
    let energy = 0;
    for (const g of rings) energy = Math.max(energy, g.amp);
    return { rings, maxR, coreR, pulse, gain: this.gain, t, energy };
  }
}

/** Canvas 2D renderer (used when WebGL is unavailable). */
export class RippleField extends RippleModel {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  glow: HTMLCanvasElement;
  gctx: CanvasRenderingContext2D;
  counts = new Int32Array(5);
  dist = new Float32Array(0);
  cheb = new Float32Array(0); // square distance: newborn rings hug the square cover
  dith = new Float32Array(0);
  levels = new Uint8Array(0);
  buckets: (Int32Array | null)[] = [];
  glowData: ImageData | null = null;
  /* One pixel per cell, scaled up without smoothing, then the grid gaps are cut out: a few image
     copies per frame instead of thousands of rectangles (which WebKit replays shape by shape). */
  cells: HTMLCanvasElement;
  cctx: CanvasRenderingContext2D;
  cellData: ImageData | null = null;
  squares: HTMLCanvasElement;
  sctx: CanvasRenderingContext2D;
  gaps: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    super();
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.glow = document.createElement('canvas');
    this.gctx = this.glow.getContext('2d')!;
    this.cells = document.createElement('canvas');
    this.cctx = this.cells.getContext('2d')!;
    this.squares = document.createElement('canvas');
    this.sctx = this.squares.getContext('2d')!;
    this.gaps = document.createElement('canvas');
  }

  configure(layout: RippleLayout) {
    super.configure(layout);
    const { cw, ch, csd, gapd, cols, rows, oxd, oyd, ccx, ccy } = this;
    if (this.canvas.width !== cw) this.canvas.width = cw;
    if (this.canvas.height !== ch) this.canvas.height = ch;
    const n = cols * rows;
    this.dist = new Float32Array(n);
    this.cheb = new Float32Array(n);
    this.dith = new Float32Array(n);
    this.levels = new Uint8Array(n);
    this.buckets = [null, new Int32Array(n), new Int32Array(n), new Int32Array(n), new Int32Array(n)];
    for (let y = 0, i = 0; y < rows; y++) {
      const dy = y - ccy;
      for (let x = 0; x < cols; x++, i++) {
        const dx = x - ccx;
        this.dist[i] = Math.sqrt(dx * dx + dy * dy);
        this.cheb[i] = Math.max(Math.abs(dx), Math.abs(dy));
        this.dith[i] = BAYER[(y & 3) * 4 + (x & 3)];
      }
    }
    this.glow.width = cols;
    this.glow.height = rows;
    this.glowData = this.gctx.createImageData(cols, rows);
    this.cells.width = cols;
    this.cells.height = rows;
    this.cellData = this.cctx.createImageData(cols, rows);
    this.squares.width = cw;
    this.squares.height = ch;

    // the hairline gaps between cells, drawn once per layout
    this.gaps.width = cw;
    this.gaps.height = ch;
    const g = this.gaps.getContext('2d')!;
    g.fillStyle = '#000';
    const ps = csd - gapd;
    for (let x = 0; x <= cols; x++) g.fillRect(oxd + x * csd + ps, 0, gapd, ch);
    for (let y = 0; y <= rows; y++) g.fillRect(0, oyd + y * csd + ps, cw, gapd);
    if (oxd > 0) g.fillRect(0, 0, oxd, ch);
    if (oyd > 0) g.fillRect(0, 0, cw, oyd);
  }

  compute(t: number, sway = 0) {
    const { rings, maxR, coreR, pulse, gain } = this.frame(t, sway);
    const { dist, cheb, dith, mask, levels, rows, cols, buckets, counts } = this;
    counts.fill(0);
    for (let y = 0, i = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++, i++) {
        const d = dist[i];
        const dq = cheb[i];
        let band = 0;
        let glow = 0;

        if (dq < maxR) {
          for (let q = 0; q < rings.length; q++) {
            const g = rings[q];
            const e = g.r - (dq + (d - dq) * g.round);
            if (e < -0.6 || e > g.reach) continue;
            if (e <= g.thick) {
              const val = g.amp * (e < g.lead ? 1 : 0.64);
              if (val > band) band = val;
            } else {
              const val = g.amp * 0.32 * Math.exp(-(e - g.thick) / g.tail);
              if (val > glow) glow = val;
            }
          }
        }

        if (d <= coreR) {
          const cv = d < 1.05 ? 0.5 + 0.5 * pulse : 0.25 + 0.75 * pulse * (d < 2.5 ? 1 : 0.5);
          if (cv > band) band = cv;
        }

        const m = mask[i] * gain;
        let lv = 0;
        const bv = band * m;
        if (bv >= 0.1) {
          lv = Math.round(bv * 4);
          if (lv < 1) lv = 1;
          else if (lv > 4) lv = 4;
        }
        if (!lv && glow) {
          lv = (glow * m * 4 + dith[i]) | 0;
          if (lv > 1) lv = 1;
        }
        levels[i] = lv;
        if (lv) buckets[lv]![counts[lv]++] = i;
      }
    }
  }

  draw() {
    const { ctx, cw, ch, csd, oxd, oyd, cols, rows, buckets, counts } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, cw, ch);

    // a tight halo: the bright cells, upscaled with smoothing, sit under the crisp squares
    const gd = this.glowData!.data;
    gd.fill(0);
    for (let lv = 3; lv <= 4; lv++) {
      const [r, g, b, a] = this.palette.glow[lv]!;
      const list = buckets[lv]!;
      for (let j = 0, c = counts[lv]; j < c; j++) {
        const o = list[j] * 4;
        gd[o] = r; gd[o + 1] = g; gd[o + 2] = b; gd[o + 3] = a;
      }
    }
    this.gctx.putImageData(this.glowData!, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.glow, oxd, oyd, cols * csd, rows * csd);

    // squares: one coloured pixel per lit cell, scaled up crisp, gaps cut out
    const cd = this.cellData!.data;
    const { levels, palette } = this;
    for (let i = 0, o = 0; i < levels.length; i++, o += 4) {
      const lv = levels[i];
      if (lv) {
        const [r, g, b] = palette.rgb[lv]!;
        cd[o] = r; cd[o + 1] = g; cd[o + 2] = b; cd[o + 3] = 255;
      } else {
        cd[o + 3] = 0;
      }
    }
    this.cctx.putImageData(this.cellData!, 0, 0);
    const sq = this.sctx;
    sq.globalCompositeOperation = 'source-over';
    sq.clearRect(0, 0, cw, ch);
    sq.imageSmoothingEnabled = false;
    sq.drawImage(this.cells, oxd, oyd, cols * csd, rows * csd);
    sq.globalCompositeOperation = 'destination-out';
    sq.drawImage(this.gaps, 0, 0);
    sq.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.squares, 0, 0);
  }

  render(t: number, sway = 0) {
    if (!this.preset || !this.cols) return;
    this.compute(t, sway);
    this.draw();
  }
}

/* The still used under prefers-reduced-motion. */
export const staticTime = (preset: RipplePreset) => {
  const beat = 60 / preset.bpm;
  return beat * (Math.ceil(preset.life) + 1) + beat * 0.3;
};
