/* "Shore": the beach seen from above, drawn into its own small canvas (one pixel per cell,
   scaled up crisp). Ported from the friend's Storm-Sea build (StormOceanVisualizer).
   - The terrain is painted once per size or look: sand with grain, flecks, shelves and pebbles on
     the left, water with veins, channels and glints on the right, a coastline that wanders down
     the screen. With your wallpaper the sand and the sea take its dominant hues (sand from the
     left of what shows, sea from the right) and the photo shows through.
   - Every beat sends a crest from the right edge to the beach in TRAVEL_S: a band of foam over a
     shadowed swell, its front breaking into foam in patches, flecks ahead of it, its own bends
     giving way to the coastline's outline as it arrives, then it fades on the sand.
   - Crests follow the track's beats (age = track time − beat time); on pause the ones already
     running finish on the wall clock, and nothing new starts until the music does. */
import type { Birth } from './ripple';

export const TRAVEL_S = 3.4;

type Rgb = [number, number, number];
type Swatch = { hue: number; saturation: number; lightness: number };
type Geometry = { advance: number; arrival: number; swash: number };
type Wave = Birth & { age: number; startedAt?: number };
export type OceanCrest = { key: string; progress: number; strength: number; phase: number; geometry: Geometry };

const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** A stable pseudo-random value per (x, y, seed). */
export const noise = (x: number, y: number, seed = 0) => {
  let h = Math.imul(x + 6271, 197347) ^ Math.imul(y + 2411, 197401) ^ Math.imul(seed, 668265263);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

/** ABGR, as an ImageData pixel seen through a Uint32Array. */
const color = (r: number, g: number, b: number, a = 255) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;

const hueOf = (r: number, g: number, b: number, high: number, spread: number) => {
  if (!spread) return 0;
  const sector = high === r ? (g - b) / spread : high === g ? 2 + (b - r) / spread : 4 + (r - g) / spread;
  return (sector + 6) % 6;
};

const swatch = ([r, g, b]: number[]): Swatch => {
  const high = Math.max(r, g, b);
  const low = Math.min(r, g, b);
  const spread = high - low;
  return {
    hue: hueOf(r, g, b, high, spread),
    saturation: spread > 2 ? spread / (255 - Math.abs(high + low - 255)) : 0,
    lightness: (high + low) / 510,
  };
};

/** The swatch's hue at another lightness, its colour scaled by `tint`. */
const tone = (s: Swatch, lightness: number, tint: number) => {
  const light = clamp(lightness);
  const chroma = (1 - Math.abs(2 * light - 1)) * s.saturation * tint;
  const second = chroma * (1 - Math.abs((s.hue % 2) - 1));
  const offset = light - chroma / 2;
  const sector = Math.floor(s.hue);
  const r = sector === 0 || sector === 5 ? chroma : sector === 1 || sector === 4 ? second : 0;
  const g = sector === 1 || sector === 2 ? chroma : sector === 0 || sector === 3 ? second : 0;
  const b = sector === 3 || sector === 4 ? chroma : sector === 2 || sector === 5 ? second : 0;
  return color(Math.round((offset + r) * 255), Math.round((offset + g) * 255), Math.round((offset + b) * 255));
};

/** Paint `target` over `base` with `amount` of cover (alpha grows too). */
const blend = (base: number, target: number, amount: number) => {
  const baseAlpha = base >>> 24;
  const alpha = baseAlpha + (255 - baseAlpha) * amount;
  const w = (255 * amount) / alpha;
  const r = base & 255;
  const g = (base >>> 8) & 255;
  const b = (base >>> 16) & 255;
  return color(r + ((target & 255) - r) * w, g + (((target >>> 8) & 255) - g) * w, b + (((target >>> 16) & 255) - b) * w, alpha);
};

/** A crest's position along its run and how far it has arrived at the beach. */
export const crestGeometry = (progress: number, strength: number, width: number): Geometry => {
  const advance = progress ** 0.94;
  return { advance, arrival: clamp((advance - 0.55) / 0.45), swash: 3 + width * 0.026 * strength };
};

/** How hard a beat hits the beach: its strength and the Intensity setting. */
export const crestStrength = (amp: number, intensity: number) => clamp((amp - 0.24) * 1.27 * intensity + 0.15);

export type OceanLook = {
  /** The interface colour (its third level), for the sea without a wallpaper. */
  theme: Rgb | null;
  wallpaper: { image: CanvasImageSource & { width: number; height: number; naturalWidth?: number; naturalHeight?: number } } | null;
  /** The wallpaper's veil 0…1. */
  dim: number;
};

export class OceanView {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private styleDirty = true;
  private needsPaint = true;
  private hadWaves = false;
  private visible = false;
  width = 0;
  height = 0;
  /** The coastline's column at each row (canvas pixels). */
  shore = new Float32Array(0);
  private surf = new Float32Array(0);
  private image: ImageData | null = null;
  private pixels = new Uint32Array(0);
  private terrain = new Uint32Array(0);
  private background = '#050505';
  private look: OceanLook = { theme: null, wallpaper: null, dim: 0 };
  waveColors: Record<'shadow' | 'water' | 'shallow' | 'foam' | 'lace' | 'wash', number> | null = null;
  private active: Wave[] = [];
  private afterPause: Wave[] = [];
  private ignoreThrough = -Infinity;
  private playing = false;
  private lastTime: number | undefined;
  private lastWall = 0;
  private track: string | null = null;
  private visibleCrests: OceanCrest[] = [];

  constructor(after: HTMLCanvasElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'art storm-ocean';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.style.cssText = 'display:none;pointer-events:none;image-rendering:pixelated';
    after.after(this.canvas);
    this.ctx = this.canvas.getContext('2d');
  }

  show(visible: boolean) {
    if (visible === this.visible) return;
    this.visible = visible;
    this.canvas.style.display = visible ? 'block' : 'none';
    if (visible) this.needsPaint = true;
  }

  dispose() {
    this.canvas.remove();
  }

  /** The coastline at a screen row, in CSS px (for Spiky). */
  shoreAt(y: number) {
    if (!this.width) return innerWidth * 0.26;
    const row = Math.min(this.height - 1, Math.max(0, Math.round((y / innerHeight) * this.height)));
    return (this.shore[row] * innerWidth) / this.width;
  }

  private setLook(look: OceanLook) {
    const bg = getComputedStyle(this.canvas.parentElement ?? document.documentElement).getPropertyValue('--bg').trim() || '#050505';
    const prev = this.look;
    const themeChanged = (prev.theme ?? []).join() !== (look.theme ?? []).join();
    if (bg !== this.background || look.wallpaper?.image !== prev.wallpaper?.image || (look.wallpaper ? look.dim !== prev.dim : themeChanged)) this.styleDirty = true;
    this.background = bg;
    this.look = look;
  }

  /** The sand's and the sea's colours: from the wallpaper's dominant hues, else the interface colour. */
  private sampleBackdrop(cssWidth: number, cssHeight: number): { sand: number[]; sea: number[] } {
    const thumb = document.createElement('canvas');
    thumb.width = 48;
    thumb.height = 32;
    const ctx = thumb.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = this.background;
    ctx.fillRect(0, 0, thumb.width, thumb.height);
    const base = Array.from(ctx.getImageData(0, 0, 1, 1).data.subarray(0, 3));
    const wall = this.look.wallpaper?.image;
    if (wall) {
      const iw = wall.naturalWidth || wall.width;
      const ih = wall.naturalHeight || wall.height;
      const scale = Math.max(cssWidth / iw, cssHeight / ih);
      const cw = cssWidth / scale;
      const ch = cssHeight / scale;
      try {
        ctx.drawImage(wall, (iw - cw) / 2, (ih - ch) / 2, cw, ch, 0, 0, thumb.width, thumb.height);
        const data = ctx.getImageData(0, 0, thumb.width, thumb.height).data;
        const HUES = 24;
        const areas = Array.from({ length: 3 }, () => ({ count: 0, sum: [0, 0, 0], hues: Array.from({ length: HUES }, () => [0, 0, 0, 0]) }));
        for (let y = 0; y < thumb.height; y++) {
          for (let x = 0; x < thumb.width; x++) {
            const i = 4 * (y * thumb.width + x);
            const r = data[i], g = data[i + 1], b = data[i + 2];
            const high = Math.max(r, g, b);
            const spread = high - Math.min(r, g, b);
            const bucket = Math.round(hueOf(r, g, b, high, spread) * (HUES / 6)) % HUES;
            const weight = spread >= 13 && high >= 30 ? spread / 255 : 0;
            // sand from the left of the picture, sea from the right, and both together
            for (const area of [areas[x < thumb.width * 0.43 ? 0 : 1], areas[2]]) {
              area.count++;
              area.sum[0] += r; area.sum[1] += g; area.sum[2] += b;
              const v = area.hues[bucket];
              v[0] += r * weight; v[1] += g * weight; v[2] += b * weight; v[3] += weight;
            }
          }
        }
        const dominant = (area: (typeof areas)[number]) => {
          let best: number[] | null = null;
          let bestWeight = area.count * 0.043;
          for (let i = 0; i < HUES; i++) {
            const p = area.hues[(i + HUES - 1) % HUES], c = area.hues[i], n = area.hues[(i + 1) % HUES];
            const w = p[3] + c[3] + n[3];
            if (w <= bestWeight) continue;
            bestWeight = w;
            best = [0, 1, 2].map((k) => (p[k] + c[k] + n[k]) / w);
          }
          return best;
        };
        const common = dominant(areas[2]);
        const opacity = 0.88 - this.look.dim * 0.46;
        const [sand, sea] = areas.slice(0, 2).map((area) => {
          const source = dominant(area) ?? common ?? area.sum.map((v) => v / area.count);
          return source.map((v, i) => v * opacity + base[i] * (1 - opacity));
        });
        return { sand, sea };
      } catch { /* a picture that cannot be read: the interface colour below */ }
    }
    const theme = this.look.theme ?? base;
    const shade = base.map((v, i) => v * 0.37 + theme[i] * 0.63);
    return { sand: shade, sea: shade };
  }

  private resize(cssWidth: number, cssHeight: number) {
    const cell = Math.max(1.65, cssWidth / 545, cssHeight / 365);
    const width = Math.max(1, Math.round(cssWidth / cell));
    const height = Math.max(1, Math.round(cssHeight / cell));
    if (width === this.width && height === this.height && !this.styleDirty) return;
    if ((width !== this.width || height !== this.height) && this.ctx) {
      this.width = this.canvas.width = width;
      this.height = this.canvas.height = height;
      this.image = this.ctx.createImageData(width, height);
      this.pixels = new Uint32Array(this.image.data.buffer);
      this.terrain = new Uint32Array(width * height);
      this.shore = new Float32Array(height);
      this.surf = new Float32Array(height);
    }
    const backdrop = this.sampleBackdrop(cssWidth, cssHeight);
    const sand = swatch(backdrop.sand);
    const sea = swatch(backdrop.sea);
    const photo = Boolean(this.look.wallpaper);
    const sandLight = (sand.lightness - 0.38) * 0.1;
    const seaLight = (sea.lightness - 0.38) * 0.11;
    const sandRamp = new Uint32Array(256);
    const seaRamp = new Uint32Array(256);
    for (let level = 0; level < 256; level++) {
      sandRamp[level] = tone(sand, 0.095 + sandLight + (level / 255) * 0.87, 0.76) & 0xffffff;
      seaRamp[level] = tone(sea, 0.043 + seaLight + (level / 255) * 0.76, 0.94) & 0xffffff;
    }
    this.waveColors = {
      shadow: tone(sea, 0.095 + seaLight, 0.85), water: tone(sea, 0.36 + seaLight, 0.87), shallow: tone(sea, 0.48 + seaLight, 0.73),
      foam: tone(sea, 0.78 + seaLight, 0.52), lace: tone(sea, 0.65 + seaLight, 0.58), wash: tone(sea, 0.38 + seaLight, 0.76),
    };
    for (let y = 0; y < height; y++) {
      const row = y / height;
      const coast = width * (0.264 - 0.073 * row + 0.079 * row * row
        + 0.027 * Math.sin(row * 7.7 + 0.3) + 0.015 * Math.sin(row * 16 - 0.8)
        + 0.005 * Math.sin(row * 42 + 2.1) + 0.002 * Math.sin(row * 103));
      this.shore[y] = coast;
      this.surf[y] = Math.sin(row * 10.5) * 0.5 + Math.sin(row * 28.6 + 0.7) * 0.28;
      for (let x = 0; x < width; x++) {
        const distance = (x - coast) / width;
        const grain = (noise(x, y) - 0.5) * 6;
        const flecks = noise(x >> 1, y >> 1, 2) * 2.5 + noise(x >> 3, y >> 3, 4) * 4;
        const light = 0.77 + Math.sin(row * Math.PI) * 0.19;
        let level: number;
        let alpha = 255;
        if (distance < 0) {
          // sand: wetter by the water, low shelves, the odd pebble
          const damp = Math.exp(distance * 36);
          const shelf = 0.5 + 0.5 * Math.sin((x + 5 * Math.sin(y * 0.045)) * 0.185 + y * 0.034);
          const pebble = noise(x >> 1, y >> 1, 7) > 0.982 ? 12 : 0;
          level = (44 + damp * 33 + shelf * 6 + flecks + pebble) * light + grain;
          if (photo) alpha = 67 + damp * 27;
        } else {
          // water: lighter over the shoal, veins and channels of current, glints
          const shoal = Math.exp(-distance * 9.5);
          const vein = Math.sin(x * 0.12 + y * 0.062 + Math.sin(y * 0.055) * 1.8) * Math.sin(y * 0.064 - x * 0.029);
          const channel = clamp(0.57 + 0.43 * Math.sin(y * 0.067 + x * 0.023));
          const glint = noise(x >> 1, y >> 1, 5) > 0.966 ? 6 : 0;
          const ripple = (vein * 5 + flecks + glint) * (0.4 + 0.6 * channel);
          level = (27 + shoal * 46 + ripple) * light + grain * 0.75;
          if (photo) alpha = 86 + shoal * 26;
        }
        const ramp = distance < 0 ? sandRamp : seaRamp;
        this.terrain[y * width + x] = ((alpha << 24) | ramp[Math.max(0, Math.min(255, Math.floor(level)))]) >>> 0;
      }
    }
    this.styleDirty = false;
    this.needsPaint = true;
  }

  /** The crest's front column at row y. */
  crestEdge(y: number, phase: number, { advance, arrival, swash }: Geometry) {
    const row = y / this.height;
    const { width, shore, surf } = this;
    const shape = Math.sin(row * 9 + phase * 0.83) * width * 0.031
      + Math.sin(row * 24 + phase * 0.53) * width * 0.013
      + Math.sin(row * 62 - phase) * width * 0.004;
    const start = width * (0.99 + 0.095 * (row - 0.5));
    return start + (shore[y] - swash - start) * advance + shape * (1 - arrival * 0.83) + surf[y] * arrival * 4;
  }

  /** Crests passing near a screen point (CSS px), for Spiky. */
  crestsAt(x: number, y: number): OceanCrest[] {
    if (!this.visibleCrests.length || !this.width || !this.height) return [];
    const scale = this.width / innerWidth;
    const row = Math.min(this.height - 1, Math.max(0, Math.round((y * this.height) / innerHeight)));
    return this.visibleCrests.filter((c) => {
      if (c.progress < 0.035 || c.progress > 0.96) return false;
      return Math.abs(this.crestEdge(row, c.phase, c.geometry) - x * scale) < (12 + c.strength * 9) * scale;
    });
  }

  private drawCrest(progress: number, strength: number, phase: number, geometry: Geometry) {
    const { width, height, pixels } = this;
    const { shadow, water, shallow, foam } = this.waveColors!;
    const { arrival } = geometry;
    const envelope = clamp(progress * 7) * clamp((1 - progress) * 8);
    const opacity = envelope * (0.62 + strength * 0.38);
    const swell = Math.max(2, width * (0.008 + 0.035 * strength ** 1.4) * (0.57 + 0.43 * Math.sin(progress * 2.4)));
    const seed = Math.floor(phase);
    for (let y = 0; y < height; y++) {
      const row = y / height;
      const edge = this.crestEdge(y, phase, geometry);
      const patch = Math.sin(row * 13 + phase) * 0.22 + Math.sin(row * 47 - phase * 0.7) * 0.16;
      const thickness = swell * (0.72 + (patch + 0.4) * 0.49);
      const breaks = clamp(0.48 + patch + arrival * 0.38 + strength * 0.2) * opacity;
      const front = Math.max(0, Math.floor(edge - thickness * (0.45 + arrival * 0.48)));
      const back = Math.min(width - 1, Math.ceil(edge + thickness * 2.04));
      const rowStart = y * width;
      for (let x = front; x <= back; x++) {
        const pos = (x - edge) / thickness;
        const grit = noise(x >> 1, y >> 1, seed);
        const finer = noise(x, y, seed + 11);
        const i = rowStart + x;
        const base = pixels[i];
        if (pos >= 0.64) {
          // the swell's shadow behind it
          pixels[i] = blend(base, shadow, opacity * 0.66 * clamp(1 - Math.abs(pos - 1.15) / 0.82));
        } else if (pos >= 0.13) {
          pixels[i] = blend(base, water, opacity * (0.28 + 0.35 * grit) * (1 - pos));
        } else if (pos >= -0.22) {
          // the lip: foam where it breaks, shallow green-blue where it does not yet
          const breaking = grit + patch * 0.75 + strength * 0.24 + arrival * 0.26 > 0.51;
          const ridge = 1 - Math.min(0.8, Math.abs(pos) * 1.85);
          pixels[i] = blend(base, breaking ? foam : shallow, breaks * ridge * (0.72 + finer * 0.28));
        } else if (grit + finer * 0.35 + arrival * 0.28 > 1.02) {
          // flecks running ahead
          pixels[i] = blend(base, pos > -0.46 ? foam : shallow, breaks * Math.max(0, 1 + pos) * 0.72);
        }
      }
    }
  }

  /** The lace of foam that always lies along the waterline. */
  private drawShore() {
    const { width, height, shore, surf, pixels } = this;
    const { lace, wash } = this.waveColors!;
    for (let y = 0; y < height; y++) {
      const row = y / height;
      const edge = shore[y] + surf[y] * 3 + Math.sin(row * 13 + 1.4) * 2.8;
      for (let x = Math.max(0, Math.floor(edge - 4)); x < Math.min(width, edge + 8); x++) {
        const d = x - edge;
        const grit = noise(x, y, 19);
        const cut = clamp(1 - Math.abs(d) / (d < 0 ? 4.2 : 8));
        if (cut <= 0 || (d > 1 && grit < 0.44)) continue;
        const i = y * width + x;
        pixels[i] = blend(pixels[i], Math.abs(d) < 1.7 && grit > 0.36 ? lace : wash, cut * (0.21 + 0.45 * grit));
      }
    }
  }

  /** Which crests are running: the track's recent beats, plus (paused) the ones already under way. */
  updateWaves(wall: number, time: number, playing: boolean, reduced: boolean, births: Birth[] | null, track: string | null): Wave[] {
    const continuous = playing && this.playing ? wall - this.lastWall : 0;
    const jumped = this.lastTime !== undefined && Math.abs(time - this.lastTime - continuous) > 0.75;
    if (track !== this.track || jumped || reduced) {
      this.afterPause = [];
      this.ignoreThrough = -Infinity;
    } else if (!playing && this.playing) {
      // paused: the crests under way carry on by the wall clock
      this.afterPause = this.active.map((w) => ({ ...w, startedAt: this.lastWall - w.age }));
      this.ignoreThrough = Math.max(this.ignoreThrough, time, this.lastTime ?? time);
    }
    this.track = track;
    this.playing = playing;
    this.lastTime = time;
    this.lastWall = wall;
    this.afterPause = this.afterPause.filter((w) => wall - w.startedAt! < TRAVEL_S);
    const active: Wave[] = this.afterPause.map((w) => ({ ...w, age: wall - w.startedAt! }));
    if (playing && !reduced && births) {
      for (const b of births) {
        const age = time - b.t;
        if (b.t > this.ignoreThrough && age >= 0 && age < TRAVEL_S) active.push({ ...b, age });
      }
    }
    this.active = active;
    return active;
  }

  /** Draw a frame. `wall` seconds of wall time, `time` of the track (what is heard). */
  render(wall: number, time: number, playing: boolean, reduced: boolean, births: Birth[] | null, intensity: number, look: OceanLook, track: string | null) {
    if (!this.ctx) return;
    this.setLook(look);
    this.resize(innerWidth, innerHeight);
    const beats = this.updateWaves(wall, time, playing, reduced, births, track);
    if (!this.needsPaint && !this.hadWaves && !beats.length) return;
    this.needsPaint = false;
    this.hadWaves = beats.length > 0;
    this.pixels.set(this.terrain);
    this.drawShore();
    this.visibleCrests = [];
    for (const b of beats) {
      const strength = crestStrength(b.amp, intensity);
      const phase = ((b.n ?? Math.round(b.t * 5)) % 29) + 1;
      const progress = b.age / TRAVEL_S;
      const geometry = crestGeometry(progress, strength, this.width);
      this.visibleCrests.push({ key: `${track}:${b.t}:${b.n}`, progress, strength, phase, geometry });
      this.drawCrest(progress, strength, phase, geometry);
    }
    this.ctx.putImageData(this.image!, 0, 0);
  }
}
