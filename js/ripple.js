/* Pixel ripple renderer.
   The frame is a pure function of (preset, t), so pausing the clock freezes the exact frame
   and seeking re-renders the matching moment. Everything is computed on a coarse cell grid and
   drawn as crisp squares; an ordered (Bayer) dither turns falling intensity into scattered pixels. */
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
  const PALETTE = ['', '#4b2a0c', '#94520f', '#e4841a', '#ffc45e'];
  const GLOW = [null, null, null, [228, 132, 26, 64], [255, 184, 82, 150]];

  const hash = (a, b, c) => {
    let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x3c6ef372, 0x165667b1) ^ Math.imul((c | 0) + 0x6a09e667, 0x9e3779b1);
    h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };

  const smoothstep = (e0, e1, x) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  class RippleField {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.glow = document.createElement('canvas');
      this.gctx = this.glow.getContext('2d');
      this.preset = null;
      this.counts = new Int32Array(5);
    }

    configure({ width, height, dpr, cell, gap, centerX, centerY, scanlines = true }) {
      const cw = Math.max(1, Math.round(width * dpr));
      const ch = Math.max(1, Math.round(height * dpr));
      if (this.canvas.width !== cw) this.canvas.width = cw;
      if (this.canvas.height !== ch) this.canvas.height = ch;

      const csd = Math.max(2, Math.round(cell * dpr));
      const gapd = Math.max(1, Math.round(gap * dpr));
      const cols = Math.ceil(cw / csd);
      const rows = Math.ceil(ch / csd);
      const oxd = Math.floor((cw - cols * csd) / 2);
      const oyd = Math.floor((ch - rows * csd) / 2);
      const ccx = Math.floor((centerX * dpr - oxd) / csd);
      const ccy = Math.floor((centerY * dpr - oyd) / csd);
      Object.assign(this, { dpr, cw, ch, csd, gapd, cols, rows, oxd, oyd, ccx, ccy });

      const n = cols * rows;
      this.dist = new Float32Array(n);
      this.ang = new Float32Array(n);
      this.dith = new Float32Array(n);
      this.mask = new Float32Array(n).fill(1);
      this.levels = new Uint8Array(n);
      this.buckets = [null, new Int32Array(n), new Int32Array(n), new Int32Array(n), new Int32Array(n)];
      this.rowGain = new Float32Array(rows);

      for (let y = 0; y < rows; y++) this.rowGain[y] = scanlines && y % 3 === 2 ? 0.8 : 1;
      for (let y = 0, i = 0; y < rows; y++) {
        const dy = y - ccy;
        for (let x = 0; x < cols; x++, i++) {
          const dx = x - ccx;
          this.dist[i] = Math.sqrt(dx * dx + dy * dy);
          this.ang[i] = (Math.atan2(dy, dx) / TAU + 1) % 1;
          this.dith[i] = BAYER[(y & 3) * 4 + (x & 3)];
        }
      }

      this.R = Math.min(cols * 0.5, rows * 0.62);
      this.glow.width = cols;
      this.glow.height = rows;
      this.glowData = this.gctx.createImageData(cols, rows);
    }

    /* Rects in CSS px (canvas space). Cells under / near them are dimmed so text stays readable. */
    setMask(rects, { floor = 0.1, inner = 8, outer = 110 } = {}) {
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
    }

    setPreset(preset) { this.preset = preset; }

    /* sway (-1..1): nudges every existing ring outward/inward by a few cells without changing
       which rings exist, so a paused frame can ebb and return without emitting new rings. */
    compute(t, sway = 0) {
      const p = this.preset;
      const { dist, ang, dith, mask, levels, rows, cols, rowGain, buckets, counts } = this;
      const beat = 60 / p.bpm;
      const life = p.life * beat;
      const R = this.R * (p.reach || 1);
      const scale = Math.max(0.3, R / 110);
      const kNow = Math.max(0, Math.floor(t / beat + 1e-9));
      const span = Math.ceil(life / beat) + 1;
      const rings = [];

      const addRing = (k, tk, sub) => {
        const age = t - tk;
        if (age < 0 || age >= life) return;
        const a = age / life;
        const id = k * 2 + (sub ? 1 : 0);
        const segs = p.segs[0] + Math.floor(hash(k, p.seed, sub ? 7 : 3) * (p.segs[1] - p.segs[0] + 1));
        const gap = Math.min(0.85, p.gap * (0.15 + a * 1.4));
        const keep = new Uint8Array(segs);
        for (let s = 0; s < segs; s++) keep[s] = hash(id, s, p.seed) >= gap ? 1 : 0;
        const thick = (sub ? 0.8 : p.thick[k % p.thick.length]) * (1 + a * 0.9) * scale;
        const tail = p.tail * (0.45 + a) * scale;
        rings.push({
          id,
          r: Math.max(0.5, 0.5 + R * (1 - Math.pow(1 - a, p.speed)) + sway * 4.5 * scale * (0.6 + 0.4 * a)),
          amp: (sub ? p.offbeat : p.amp[k % p.amp.length]) * Math.pow(1 - a, 0.8) * (1 + 0.06 * sway),
          thick,
          tail,
          reach: thick + tail * 3,
          segs,
          keep,
          rot: hash(k, p.seed, 5),
          sparse: a * a * 0.8,
          lead: Math.max(1, 1.25 * scale),
        });
      };
      for (let k = kNow; k >= Math.max(0, kNow - span); k--) {
        addRing(k, k * beat, false);
        if (p.offbeat) addRing(k, k * beat + beat / 2, true);
      }

      let maxR = 0;
      for (const g of rings) maxR = Math.max(maxR, g.r + 1);
      const pulse = Math.max(0, 1 - (t - kNow * beat) / (beat * 0.45));
      const coreR = (1.2 + pulse * 2.6) * Math.max(0.5, scale);

      counts.fill(0);
      for (let y = 0, i = 0; y < rows; y++) {
        const rg = rowGain[y];
        for (let x = 0; x < cols; x++, i++) {
          const d = dist[i];
          let v = 0;

          if (d < maxR) {
            for (let q = 0; q < rings.length; q++) {
              const g = rings[q];
              const e = g.r - d;
              if (e < -0.6 || e > g.reach) continue;
              let s = ((ang[i] + g.rot) * g.segs) | 0;
              if (s >= g.segs) s -= g.segs;
              const open = g.keep[s] === 1;
              let val = 0;
              if (e <= g.thick) {
                // the band: bright leading edge, softer body, broken arcs keep a little dust
                if (open) {
                  if (hash(i, g.id, 17) >= g.sparse) val = g.amp * (e < g.lead ? 1 : 0.6);
                } else if (hash(i, g.id, 13) < 0.05) {
                  val = g.amp * 0.45;
                }
              } else {
                // the trail: pixels left behind dim and scatter
                const f = Math.exp(-(e - g.thick) / g.tail);
                if (hash(i, g.id, 23) < f * (open ? 0.46 : 0.12)) val = g.amp * (0.1 + 0.48 * f);
              }
              if (val > v) v = val;
            }
          }

          if (d <= coreR) {
            const cv = d < 1.05
              ? 0.5 + 0.5 * pulse
              : hash(i, kNow, 41) < 0.45 + 0.5 * pulse ? 0.25 + 0.75 * pulse : 0;
            if (cv > v) v = cv;
          }

          v *= mask[i] * rg;
          let lv = (v * 4 + dith[i]) | 0;
          if (lv > 4) lv = 4;
          levels[i] = lv;
          if (lv) buckets[lv][counts[lv]++] = i;
        }
      }
    }

    draw() {
      const { ctx, cw, ch, csd, gapd, oxd, oyd, cols, rows, buckets, counts } = this;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, cw, ch);

      // a tight halo: the bright cells, upscaled with smoothing, sit under the crisp squares
      const gd = this.glowData.data;
      gd.fill(0);
      for (let lv = 3; lv <= 4; lv++) {
        const [r, g, b, a] = GLOW[lv];
        const list = buckets[lv];
        for (let j = 0, c = counts[lv]; j < c; j++) {
          const o = list[j] * 4;
          gd[o] = r; gd[o + 1] = g; gd[o + 2] = b; gd[o + 3] = a;
        }
      }
      this.gctx.putImageData(this.glowData, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.glow, oxd, oyd, cols * csd, rows * csd);

      const ps = csd - gapd;
      for (let lv = 1; lv <= 4; lv++) {
        const c = counts[lv];
        if (!c) continue;
        const list = buckets[lv];
        ctx.fillStyle = PALETTE[lv];
        ctx.beginPath();
        for (let j = 0; j < c; j++) {
          const idx = list[j];
          const y = (idx / cols) | 0;
          const x = idx - y * cols;
          ctx.rect(oxd + x * csd, oyd + y * csd, ps, ps);
        }
        ctx.fill();
      }
    }

    render(t, sway = 0) {
      if (!this.preset || !this.cols) return;
      this.compute(t, sway);
      this.draw();
    }
  }

  /* A representative still of a preset, used as locally generated cover art in search. */
  const makeThumb = (preset, size = 40) => {
    const canvas = document.createElement('canvas');
    const field = new RippleField(canvas);
    field.configure({ width: size, height: size, dpr: 2, cell: 2, gap: 0.5, centerX: size / 2, centerY: size / 2, scanlines: false });
    field.setPreset(preset);
    const beat = 60 / preset.bpm;
    field.render(beat * preset.life * 0.62 + beat * 0.08);
    return canvas.toDataURL('image/png');
  };

  /* The still used under prefers-reduced-motion. */
  const staticTime = (preset) => {
    const beat = 60 / preset.bpm;
    return beat * (Math.ceil(preset.life) + 1) + beat * 0.3;
  };

  window.NocturneRipple = { RippleField, makeThumb, staticTime };
})();
