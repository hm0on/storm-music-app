/* Spiky — the little orange creature on the "My Wave" button.
   It is a 3D urchin (a ball with spikes all round, sitting sunk into the floor) drawn by a tiny
   software rasteriser straight into a pixel grid, shaded with ordered dithering — so it reads
   as pixel art. `Dancer` turns the beats the rings are drawn from into a pose every frame:
   a squash on the beat, a hop between beats, a lean and a turn that swap sides each beat,
   squinting on the first beat of a bar, and blinks now and then. */

export type Pose = {
  /** lift, in body radii (negative = up) */
  y: number;
  /** lean in degrees, around the middle of the floor */
  tilt: number;
  /** turn around the vertical axis, radians (positive = face to the right) */
  yaw: number;
  sx: number;
  sy: number;
  /** how far the spikes puff out (1 = rest) */
  bristle: number;
  /** 0 = eyes open, 1 = shut */
  blink: number;
  /** squinting "^ ^" */
  happy: boolean;
  /** eyes wide open (startled) */
  wide?: boolean;
  /** asleep: the "z" drifting up, 0…1 through its rise; -1 awake */
  zzz?: number;
  /** a heart floating up after a like, 0…1; -1 none */
  heart?: number;
};

export type Reaction = 'track' | 'like' | 'dislike' | 'jump';
export type Rgb = [number, number, number];
/** Four body shades, darkest to lightest. */
export type BodyColors = [Rgb, Rgb, Rgb, Rgb];

export type BeatInput = { t: number; amp: number; n: number; prevT: number | null };
export type DanceInput = {
  playing: boolean;
  vt: number;
  beat: BeatInput | null;
  still?: boolean;
  /** Where the pointer is, -1 (far left) … 1 (far right): it looks there when not dancing. */
  look?: number;
};

export const REST: Pose = { y: 0, tilt: 0, yaw: 0, sx: 1, sy: 1, bristle: 1, blink: 0, happy: false, wide: false, zzz: -1, heart: -1 };
const SLEEP_AFTER_S = 20;
const REACTION_S: Record<Reaction, number> = { track: 0.45, like: 1.3, dislike: 0.65, jump: 1 };
const BLINK_S = 0.14;

export class Dancer {
  private tilt = 0;
  private yaw = 0;
  private clock = 0;
  private nextBlink: number;
  private blinkAt = -Infinity;
  private pausedFor = 0;
  private reaction: { kind: Reaction; at: number } | null = null;

  /** Something happened: a new track, a like, a dislike, five taps on it. */
  react(kind: Reaction) {
    // a dislike also changes the track: let the head shake finish instead of a startle
    const r = this.reaction;
    if (kind === 'track' && r?.kind === 'dislike' && this.clock - r.at < REACTION_S.dislike) return;
    this.reaction = { kind, at: this.clock };
  }

  constructor(private rnd: () => number = Math.random) {
    this.nextBlink = 1.5 + rnd() * 3;
  }

  step(dt: number, { playing, vt, beat, still, look }: DanceInput): Pose {
    if (still) return REST;
    this.clock += dt;
    this.pausedFor = playing ? 0 : this.pausedFor + dt;
    if (this.clock >= this.nextBlink) {
      this.blinkAt = this.clock;
      this.nextBlink = this.clock + 2.5 + this.rnd() * 3.5;
    }
    const bp = (this.clock - this.blinkAt) / BLINK_S;
    const blink = bp >= 0 && bp <= 1 ? 1 - Math.abs(bp * 2 - 1) : 0;

    let tilt = 0;
    let yaw = 0.12 * Math.sin(this.clock * 0.5); // a slow look around
    let pose: Omit<Pose, 'tilt' | 'yaw' | 'blink'>;
    const since = beat ? vt - beat.t : Infinity;
    if (playing && beat && since >= 0 && since < 1.5) {
      // dancing: squash on the beat, hop until the next one, lean and turn to alternate sides
      const period = beat.prevT !== null ? Math.min(1, Math.max(0.3, beat.t - beat.prevT)) : 0.5;
      const squash = beat.amp * Math.exp(-since / 0.08);
      const u = Math.min(1, since / period);
      const side = beat.n % 2 ? 1 : -1;
      tilt = side * 9 * (0.6 + 0.4 * beat.amp);
      yaw = side * 0.38 * (0.6 + 0.4 * beat.amp);
      pose = {
        y: -Math.sin(Math.PI * u) * 0.16 * beat.amp,
        sx: 1 + 0.12 * squash,
        sy: 1 - 0.14 * squash,
        bristle: 1 + 0.25 * squash,
        happy: beat.n === 0 && since < 0.35,
      };
    } else if (playing) {
      // music without a beat right now: a slow sway
      tilt = 5 * Math.sin(this.clock * 1.6);
      yaw = 0.25 * Math.sin(this.clock * 0.8);
      pose = { y: -Math.abs(Math.sin(this.clock * 1.6)) * 0.05, sx: 1, sy: 1, bristle: 1, happy: false };
    } else if (this.pausedFor > SLEEP_AFTER_S) {
      // a long pause: it dozes off, slumped, breathing slowly, the z-s drifting up
      const b = Math.sin(this.clock * 1.1);
      tilt = 6;
      yaw = 0;
      pose = { y: 0, sx: 1 + 0.02 * b, sy: 0.95 + 0.035 * b, bristle: 0.94, happy: false, zzz: (this.clock * 0.45) % 1 };
    } else {
      // paused: just breathing
      const b = Math.sin(this.clock * 1.8);
      pose = { y: 0, sx: 1 - 0.015 * b, sy: 1 + 0.025 * b, bristle: 1, happy: false };
    }
    // not dancing: it turns to look at the pointer
    const dancing = playing && beat && since >= 0 && since < 1.5;
    if (!dancing && look !== undefined && (pose.zzz ?? -1) < 0) yaw = Math.max(-1, Math.min(1, look)) * 0.55;

    // reactions play over whatever it is doing
    let heart = -1;
    let wide = false;
    let shake = 0;
    let eyes = blink;
    const r = this.reaction;
    if (r) {
      const t = this.clock - r.at;
      const u = t / REACTION_S[r.kind];
      if (u >= 1) this.reaction = null;
      else if (r.kind === 'track') {
        // startled: a quick jump with wide eyes, spikes up
        pose = { ...pose, y: pose.y - Math.sin(Math.PI * u) * 0.32, bristle: pose.bristle + 0.25 * (1 - u), zzz: -1 };
        wide = u < 0.85;
        eyes = 0;
      } else if (r.kind === 'jump') {
        // poked: crouch, a big jump with a full turn in the air, a little bounce on landing
        const air = Math.min(1, Math.max(0, (u - 0.12) / 0.7));
        const crouch = u < 0.12 ? Math.sin((u / 0.12) * Math.PI) : u > 0.82 ? Math.sin(((u - 0.82) / 0.18) * Math.PI) * 0.6 : 0;
        const turn = air * air * (3 - 2 * air);
        pose = { ...pose, y: -Math.sin(Math.PI * air) * 0.5, sx: 1 + 0.14 * crouch, sy: 1 - 0.16 * crouch + 0.08 * Math.sin(Math.PI * air), bristle: 1 + 0.35 * Math.sin(Math.PI * air), happy: true, zzz: -1 };
        shake = turn * 2 * Math.PI;
      } else if (r.kind === 'like') {
        // delighted: two bounces, happy eyes and a heart floating up
        pose = { ...pose, y: pose.y - Math.abs(Math.sin(2 * Math.PI * Math.min(1, u * 1.6))) * 0.2, happy: true, zzz: -1 };
        heart = u;
      } else {
        // no: a head shake that dies down, eyes half shut
        shake = Math.sin(u * Math.PI * 6) * 0.7 * (1 - u);
        eyes = Math.max(eyes, 0.55);
        pose = { ...pose, zzz: -1 };
      }
    }
    if (pose.zzz !== undefined && pose.zzz >= 0) eyes = 1;

    const k = 1 - Math.exp(-dt / 0.09);
    this.tilt += (tilt - this.tilt) * k;
    this.yaw += (yaw - this.yaw) * (1 - Math.exp(-dt / 0.16));
    return { zzz: -1, ...pose, tilt: this.tilt, yaw: this.yaw + shake, blink: eyes, wide, heart };
  }
}

/* ── the pixel urchin ── */

/** Size of the pixel grid; the canvas is shown a little larger, pixelated. */
export const SPIKY_GRID = { w: 38, h: 30 };
/** Where the feet are, as a share of the canvas height (the floor is 3 pixels up). */
export const SPIKY_FEET = (SPIKY_GRID.h - 3) / SPIKY_GRID.h;

type V3 = [number, number, number];
const norm = ([x, y, z]: V3): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const mulberry = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/* spikes spread evenly over the sphere (Fibonacci), with uneven lengths */
const SPIKES: { d: V3; len: number }[] = (() => {
  const rnd = mulberry(7);
  const n = 30;
  const out: { d: V3; len: number }[] = [];
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2;
    const r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5)) + (rnd() - 0.5) * 0.3;
    out.push({ d: norm([r * Math.cos(a), y, r * Math.sin(a)]), len: 0.38 + rnd() * 0.32 });
  }
  return out;
})();

const LIGHT = norm([-0.45, 0.6, 0.65]);
const EYE_L = norm([-0.34, 0.14, 0.93]);
const EYE_R = norm([0.34, 0.14, 0.93]);
const MOUTH = norm([0.07, -0.3, 0.95]);
const PITCH = 0.28; // we look at it a little from above

export const ORANGE: BodyColors = [[0x8f, 0x26, 0x0a], [0xc9, 0x3d, 0x14], [0xf0, 0x53, 0x1f], [0xff, 0x82, 0x45]];
const LIGHT_INK: Rgb = [0xec, 0xe6, 0xda];
const PINK: Rgb = [0xff, 0x5c, 0x8a];
const Z_GLYPH = ['####', '..#.', '.#..', '####'];
const HEART_GLYPH = ['.#.#.', '#####', '#####', '.###.', '..#..'];
const INK: [number, number, number] = [0x1b, 0x0c, 0x06];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/* per-frame scratch, allocated once: pixel material (0 empty, 1 body, 2 ink), shade, turned spikes */
const MAT = new Uint8Array(SPIKY_GRID.w * SPIKY_GRID.h);
const SHADE = new Float32Array(SPIKY_GRID.w * SPIKY_GRID.h);
const ROTATED: { d: V3; len: number }[] = SPIKES.map((s) => ({ d: s.d, len: s.len }));

/** Draws Spiky in `pose` into an RGBA pixel buffer of SPIKY_GRID size (transparent background). */
export const rasterSpiky = (pose: Pose, out = new Uint8ClampedArray(SPIKY_GRID.w * SPIKY_GRID.h * 4), body: BodyColors = ORANGE) => {
  const { w, h } = SPIKY_GRID;
  const R = 9;
  const cx = w / 2;
  const floor = h - 3;
  const cy = floor - 0.72 * R + pose.y * R; // the ball sits sunk into the floor
  const mat = MAT.fill(0);
  const shade = SHADE;

  // model → screen: turn (yaw), look from above (pitch), lean (roll), squash about the floor
  const cyaw = Math.cos(pose.yaw);
  const syaw = Math.sin(pose.yaw);
  const cp = Math.cos(PITCH);
  const sp = Math.sin(PITCH);
  const roll = (pose.tilt * Math.PI) / 180;
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const rot = ([x, y, z]: V3): V3 => {
    const x1 = x * cyaw + z * syaw;
    const z1 = -x * syaw + z * cyaw;
    const y2 = y * cp + z1 * sp;
    const z2 = -y * sp + z1 * cp;
    return [x1 * cr + y2 * sr, -x1 * sr + y2 * cr, z2];
  };
  const toScreen = ([x, y]: V3): [number, number] => [cx + x * R * pose.sx, floor - (floor - (cy - y * R)) * pose.sy];

  const put = (x: number, y: number, m: number, s: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h || y >= floor) return;
    mat[y * w + x] = m;
    shade[y * w + x] = s;
  };
  const tri = (a: [number, number], b: [number, number], c: [number, number], s: number) => {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-6) return;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const e0 = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
        const e1 = (c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0]);
        const e2 = (a[0] - c[0]) * (py - c[1]) - (a[1] - c[1]) * (px - c[0]);
        if ((e0 >= 0 && e1 >= 0 && e2 >= 0) || (e0 <= 0 && e1 <= 0 && e2 <= 0)) put(x, y, 1, s);
      }
    }
  };
  const spike = (d: V3, len: number, back: boolean) => {
    const base = toScreen(d.map((v) => v * 0.9) as V3);
    const tip = toScreen(d.map((v) => v * (1 + len * pose.bristle)) as V3);
    let ux = tip[0] - base[0];
    let uy = tip[1] - base[1];
    const l = Math.hypot(ux, uy) || 1;
    ux /= l;
    uy /= l;
    const half = 0.3 * R;
    const lit = Math.max(0, dot(d, LIGHT));
    tri([base[0] - uy * half, base[1] + ux * half], [base[0] + uy * half, base[1] - ux * half], tip, (0.45 + 0.45 * lit) * (back ? 0.8 : 1));
  };

  SPIKES.forEach((s, i) => { ROTATED[i].d = rot(s.d); ROTATED[i].len = s.len; });
  const spikes = ROTATED.sort((a, b) => a.d[2] - b.d[2]);
  for (const s of spikes) if (s.d[2] < 0) spike(s.d, s.len, true);
  // the ball: lit like a sphere
  const [bx, by] = toScreen([0, 0, 0]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5 - bx) / (R * pose.sx);
      const ny = -(y + 0.5 - by) / (R * pose.sy);
      const r2 = nx * nx + ny * ny;
      if (r2 > 1) continue;
      const n: V3 = [nx, ny, Math.sqrt(1 - r2)];
      put(x, y, 1, 0.6 + 0.32 * Math.max(0, dot(n, LIGHT)));
    }
  }
  // spikes facing us read as facets on the ball
  for (const s of spikes) if (s.d[2] >= 0) spike(s.d, s.len, false);

  // face: painted on the sphere, so it slides and narrows as the ball turns
  const inkAt = (x: number, y: number) => put(Math.round(x), Math.round(y), 2, 0);
  for (const e of [EYE_L, EYE_R]) {
    const d = rot(e);
    if (d[2] < 0.25) continue;
    const [ex, ey] = toScreen(d);
    if (pose.happy) {
      inkAt(ex - 1, ey);
      inkAt(ex, ey - 1);
      inkAt(ex + 1, ey);
      continue;
    }
    const rx = d[2] > 0.75 ? (pose.wide ? 1.5 : 1) : 0.5; // two pixels wide face-on, one when turned away
    const ry = Math.max(0.5, (pose.wide ? 2.2 : 1.5) * (1 - 0.8 * pose.blink));
    for (let y = Math.round(ey - ry); y <= Math.round(ey + ry - 0.01); y++) {
      for (let x = Math.round(ex - rx); x <= Math.round(ex + rx - 0.01); x++) put(x, y, 2, 0);
    }
  }
  const m = rot(MOUTH);
  if (m[2] > 0.25) {
    const [mx, my] = toScreen(m);
    const x = Math.round(mx);
    const y = Math.round(my);
    for (const [dx, dy] of [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]]) put(x + dx, y + dy, 2, 0);
  }

  // above the head: z-s drifting up while asleep, a heart after a like (drawn over anything)
  const glyph = (rows: string[], x0: number, y0: number, m: number) => {
    rows.forEach((row, dy) => {
      for (let dx = 0; dx < row.length; dx++) {
        const x = x0 + dx;
        const y = y0 + dy;
        if (row[dx] === '#' && x >= 0 && y >= 0 && x < w && y < h) mat[y * w + x] = m;
      }
    });
  };
  if (pose.zzz !== undefined && pose.zzz >= 0 && pose.zzz < 0.85) {
    glyph(Z_GLYPH, Math.round(cx + 6 + pose.zzz * 4), Math.round(8 - pose.zzz * 8), 3);
  }
  if (pose.heart !== undefined && pose.heart >= 0 && pose.heart < 0.9) {
    glyph(HEART_GLYPH, Math.round(cx - 2), Math.round(7 - pose.heart * 7), 4);
  }

  // pixels: body shades by ordered dithering, ink flat
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (!mat[i]) {
      out[o + 3] = 0;
      continue;
    }
    let c = mat[i] === 3 ? LIGHT_INK : mat[i] === 4 ? PINK : INK;
    if (mat[i] === 1) {
      const b = BAYER[((i / w) & 3) * 4 + ((i % w) & 3)];
      c = body[Math.max(0, Math.min(3, Math.floor(shade[i] * 3 + b)))];
    }
    out[o] = c[0];
    out[o + 1] = c[1];
    out[o + 2] = c[2];
    out[o + 3] = 255;
  }
  return out;
};
