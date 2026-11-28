/* Two pixel seas driven by the beats. "Waves" (below) is seen from the side; "Shore" (further
   down) is seen from above: sand on the left, water on the right, curved crests of foam running
   in to the beach and taking on its outline as they come.

   The "Waves" visual: a pixel sea seen from the side. Every beat raises a crest at the right
   edge; it runs to the beach on the left in TRAVEL_S and breaks there in a wash of foam. A hard
   beat and a higher Intensity make a wider crest with more foam. Crests run on the wall clock,
   not the track: on pause the ones already up finish their run, then the sea calms down.
   The surface here is the same formula the GPU draws (CELL_FRAG in rippleGL.ts), so Spiky can
   float on exactly the water that is on screen. All lengths are grid cells; rows grow down. */

export const TRAVEL_S = 3.4;
/** After reaching the beach a crest breaks and its foam runs up the sand for this long. */
export const BREAK_S = 0.8;
export const MAX_CRESTS = 12;
export const MAX_WAKE = 10;
/** Where the calm surface lies, as a share of the window's height. */
export const SURFACE_AT = 0.68;
/** The beach takes this share of the stage's width, on its left. */
export const BEACH_SHARE = 0.07;
/** Seen from above the beach is wider. */
export const SHORE_SHARE = 0.24;
/** Intensity setting → how big the crests get. */
export const SEA_K = { calm: 0.72, normal: 1, vivid: 1.35 } as const;

export type SeaLayout = { cols: number; rows: number; surface: number; shore: number };
export type CrestFrame = { x: number; height: number; half: number; foam: number; brk: number };
export type WakeDot = { x: number; y: number; age: number };
export type Splash = { x: number; y: number; age: number; strength: number };
export type SeaFrame = {
  surface: number;
  shore: number;
  time: number;
  /** 0 (glassy calm) … 1 (the music is playing): how much the idle swell moves. */
  swell: number;
  crests: CrestFrame[];
  wake: WakeDot[];
  splash: Splash | null;
  /** Spiky under water: its column and how deep (rows); bubbles rise there. */
  diver: { x: number; y: number; depth: number } | null;
};

type Crest = { born: number; strength: number; k: number; seed: number };

/** The idle swell: two slow long waves, scaled by how lively the sea is. */
export const swellAt = (x: number, time: number, swell: number) =>
  swell * (0.55 * Math.sin(x * 0.071 + time * 0.9) + 0.35 * Math.sin(x * 0.023 - time * 0.55 + 1.3));

/** A crest's bump at column x: steep in front (towards the beach), long behind. */
export const bumpAt = (x: number, c: CrestFrame) => {
  const u = (x - c.x) / c.half;
  const s = u < 0 ? u * 1.7 : u * 0.85;
  return c.height * Math.exp(-s * s) * (1 - c.brk);
};

/** The water's surface row at column x (smaller = higher). */
export const surfaceAt = (x: number, f: Pick<SeaFrame, 'surface' | 'time' | 'swell' | 'crests'>) => {
  let lift = swellAt(x, f.time, f.swell);
  for (const c of f.crests) lift += bumpAt(x, c);
  return f.surface - lift;
};

export class Sea {
  private crests: Crest[] = [];
  private wake: { x: number; y: number; at: number }[] = [];
  private splash: { x: number; y: number; at: number; strength: number } | null = null;
  private swell = 0;

  /** A beat: a crest rises at the right edge. `strength` 0…1, `k` from the Intensity setting. */
  spawn(now: number, strength: number, k = 1, seed = Math.random()) {
    this.crests.push({ born: now, strength: Math.min(1, Math.max(0, strength)), k, seed });
    if (this.crests.length > MAX_CRESTS) this.crests.shift();
  }

  /** Spiky's wake: a fleck of foam where it just paddled. */
  stir(now: number, x: number, y = 0) {
    this.wake.push({ x, y, at: now });
    if (this.wake.length > MAX_WAKE) this.wake.shift();
  }

  plop(now: number, x: number, strength = 1, y = 0) {
    this.splash = { x, y, at: now, strength };
  }

  /** Something still moves (a crest, a wash, foam, a splash): keep drawing. */
  busy(now: number) {
    return this.crests.length > 0 || this.wake.length > 0 || (this.splash !== null && now - this.splash.at < 1) || this.swell > 0.02;
  }

  clear() {
    this.crests = [];
    this.wake = [];
    this.splash = null;
  }

  private age(now: number, playing: boolean, dt: number) {
    this.swell += ((playing ? 1 : 0) - this.swell) * (1 - Math.exp(-dt / (playing ? 0.8 : 2.2)));
    if (this.swell < 0.005) this.swell = 0;
    this.crests = this.crests.filter((c) => now - c.born < TRAVEL_S + BREAK_S);
    this.wake = this.wake.filter((w) => now - w.at < 1.4);
    if (this.splash && now - this.splash.at > 1) this.splash = null;
  }

  private marks(now: number) {
    return {
      wake: this.wake.map((w) => ({ x: w.x, y: w.y, age: (now - w.at) / 1.4 })),
      splash: this.splash ? { x: this.splash.x, y: this.splash.y, age: now - this.splash.at, strength: this.splash.strength } : null,
    };
  }

  /** The beach seen from above at `now`. */
  shoreFrame(now: number, layout: SeaLayout, playing: boolean, dt: number, diver: ShoreFrame['diver'] = null): ShoreFrame {
    this.age(now, playing, dt);
    return { shore: layout.shore, time: now, crests: this.crests.map((c) => shoreCrestAt(c, now, layout)), ...this.marks(now), diver };
  }

  /** The sea at `now` (seconds of wall time). `playing` sets how lively the idle swell is. */
  frame(now: number, layout: SeaLayout, playing: boolean, dt: number, diver: SeaFrame['diver'] = null): SeaFrame {
    this.age(now, playing, dt);
    const crests = this.crests.map((c) => crestAt(c, now, layout));
    return {
      surface: layout.surface,
      shore: layout.shore,
      time: now,
      swell: 0.25 + 0.75 * this.swell,
      crests,
      ...this.marks(now),
      diver,
    };
  }
}

/** Where a crest is and how it looks: born just past the right edge, at the beach after TRAVEL_S. */
export const crestAt = (c: Crest, now: number, { cols, rows, shore }: SeaLayout): CrestFrame => {
  const age = now - c.born;
  const scale = Math.max(0.6, rows / 200); // the same look on a small and a large window
  const half = (6 + 14 * c.strength) * c.k * scale;
  const height = (2.5 + 7 * c.strength) * c.k * scale;
  const foam = Math.min(1, (0.25 + 0.75 * c.strength) * c.k);
  const from = cols + half * 1.2;
  const run = Math.min(1, age / TRAVEL_S);
  // a touch of ease: it gathers at the start and slows a little as the water gets shallow
  const p = run * run * (3 - 2 * run) * 0.35 + run * 0.65;
  const x = from + (shore - from) * p;
  const brk = age > TRAVEL_S ? Math.min(1, (age - TRAVEL_S) / BREAK_S) : 0;
  return { x, height, half, foam, brk };
};

/* ───────────── "Shore": the beach seen from above ─────────────
   The waterline wanders down the screen; each crest is a line of foam with its own bends that
   runs from the right edge to the beach, its front taking on the waterline's shape the closer it
   gets, with flecks of foam showing ahead of it; on the sand it thins out and is gone. The same
   formulas run in the shader (CELL_FRAG, style 2). */

export type ShoreCrest = {
  /** Where it is, as a distance from the waterline's mean column. */
  x: number;
  /** Foam band width, cells. */
  width: number;
  foam: number;
  /** 0 just born … 1 at the beach. */
  p: number;
  seed: number;
  /** 1 … 0 as it dissolves on the sand. */
  fade: number;
};
export type ShoreFrame = {
  shore: number;
  time: number;
  crests: ShoreCrest[];
  wake: WakeDot[];
  splash: Splash | null;
  diver: { x: number; y: number; depth: number } | null;
};

/** The waterline's column at row y: a few slow bends down the screen. */
export const shoreLineAt = (y: number, shore: number) =>
  shore + 3 * Math.sin(y * 0.045 + 1.3) + 2 * Math.sin(y * 0.11 + 0.4) + 1.2 * Math.sin(y * 0.23 + 2.0);

/** A crest's column at row y: its own bends far out, the waterline's outline near the beach. */
export const crestLineAt = (y: number, c: ShoreCrest, shore: number) => {
  const s = c.seed * 6.2832;
  const bend = 6 * Math.sin(y * 0.05 + s) + 3.5 * Math.sin(y * 0.13 + s * 2.7) + 1.8 * Math.sin(y * 0.27 + s * 4.9);
  const t = Math.min(1, Math.max(0, (c.p - 0.2) / 0.8));
  const k = t * t * (3 - 2 * t);
  return shore + c.x + bend * (1 - k) + (shoreLineAt(y, shore) - shore) * k;
};

export const shoreCrestAt = (c: Crest, now: number, { cols, rows, shore }: SeaLayout): ShoreCrest => {
  const age = now - c.born;
  const scale = Math.max(0.6, rows / 200);
  const width = (3 + 4 * c.strength) * c.k * scale;
  const run = Math.min(1, age / TRAVEL_S);
  const p = run * run * (3 - 2 * run) * 0.35 + run * 0.65;
  const from = cols - shore + 14; // just past the right edge
  const over = age > TRAVEL_S ? (age - TRAVEL_S) / BREAK_S : 0;
  // at the beach it runs a few cells up the sand while it dissolves
  const x = from * (1 - p) - Math.min(1, over) * (3 + 3 * c.strength);
  // it gets foamier on the way in, and fades out on the sand
  const foam = Math.min(1, (0.3 + 0.7 * c.strength) * c.k) * (0.55 + 0.45 * p);
  return { x, width, foam, p, seed: c.seed, fade: 1 - Math.min(1, over) };
};

/* ───────────── Spiky at sea ───────────── */

export type SwimMode = 'out' | 'held' | 'falling' | 'swim' | 'dive';
/** The crests as Spiky sees them, in CSS px: centre, half-width, height. */
export type CrestPx = { x: number; half: number; height: number };
export type SwimWorld = {
  /** The water's surface (CSS px, y down) at x. */
  surfaceY: (x: number) => number;
  crests: CrestPx[];
  /** The water between the beach and the right edge, CSS px. */
  left: number;
  right: number;
};
export type SwimEvent = { kind: 'plop' | 'stir'; x: number };

const SWIM_SPEED = 46; // px/s
const GRAVITY = 2400; // px/s²
const DIVE_S = 0.22; // to go under, and to come back up
export const DIVE_DEPTH = 34; // px below the surface
/** A crest this close in front (plus its half-width) makes it dive. */
const DIVE_AHEAD = 70;
const STIR_EVERY = 0.16;

export class Swimmer {
  mode: SwimMode = 'out';
  x = 0;
  y = 0;
  /** 0 floating … 1 fully under. */
  under = 0;
  /** It paddles towards +1 (right) and faces this way. */
  dir = 1;
  private vy = 0;
  private push = 0; // what the crest overhead still pushes it left, px
  private stirIn = 0;
  private paddle = 0;

  grab(x: number, y: number) {
    this.mode = 'held';
    this.x = x;
    this.y = y;
    this.vy = 0;
    this.under = 0;
    this.push = 0;
  }

  drag(x: number, y: number) {
    if (this.mode === 'held') {
      this.x = x;
      this.y = y;
    }
  }

  /** Let go: over the water it falls in; `home` puts it back on its button. */
  release(world: SwimWorld, home: boolean) {
    if (this.mode !== 'held') return;
    if (home) {
      this.mode = 'out';
      return;
    }
    this.x = Math.min(world.right - 24, Math.max(world.left + 18, this.x));
    this.vy = -120; // a little hop out of the hand
    this.mode = 'falling';
  }

  goHome() {
    this.mode = 'out';
    this.under = 0;
  }

  /** The paddling rhythm, 0…1, for the pose. */
  get stroke() {
    return this.paddle;
  }

  step(dt: number, world: SwimWorld): SwimEvent[] {
    const events: SwimEvent[] = [];
    if (this.mode === 'falling') {
      this.vy += GRAVITY * dt;
      this.y += this.vy * dt;
      const s = world.surfaceY(this.x);
      if (this.y >= s) {
        this.y = s;
        this.mode = 'swim';
        events.push({ kind: 'plop', x: this.x });
      }
      return events;
    }
    if (this.mode !== 'swim' && this.mode !== 'dive') return events;

    // the nearest crest that is coming at it or passing over it
    let threat: CrestPx | null = null;
    for (const c of world.crests) {
      const ahead = c.x - this.x;
      if (ahead > -c.half * 0.8 && ahead < c.half + DIVE_AHEAD && c.height > 2 && (!threat || ahead < threat.x - this.x)) threat = c;
    }
    if (this.mode === 'swim' && threat) {
      this.mode = 'dive';
      this.push = 14 + threat.height * 1.6;
    } else if (this.mode === 'dive' && !threat) {
      this.mode = 'swim';
    }

    const target = this.mode === 'dive' ? 1 : 0;
    this.under += Math.sign(target - this.under) * Math.min(Math.abs(target - this.under), dt / DIVE_S);
    this.paddle = (this.paddle + dt * (this.mode === 'dive' ? 1.1 : 1.8)) % 1;
    if (this.mode === 'dive') {
      // carried back a little by the water passing over it
      const d = Math.min(this.push, dt * 90);
      this.x -= d;
      this.push -= d;
    } else {
      this.x += SWIM_SPEED * dt * this.dir;
    }
    this.x = Math.min(world.right - 24, Math.max(world.left + 18, this.x));
    this.y = world.surfaceY(this.x) + this.under * DIVE_DEPTH;

    if (this.mode === 'swim' && this.under < 0.2) {
      this.stirIn -= dt;
      if (this.stirIn <= 0) {
        this.stirIn = STIR_EVERY;
        events.push({ kind: 'stir', x: this.x - 14 * this.dir });
      }
    }
    return events;
  }
}
