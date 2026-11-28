/* The "Waves" visual: a pixel sea seen from the side. (The beach seen from above, "Shore", is
   ocean.ts.) Every beat raises a crest at the right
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

/* ───────────── Spiky surfs ─────────────
   Dropped over the sea it lands on its board and paddles out to the right, lying down. When a
   crest comes near it pops up and rides it: standing on the front face, carried towards the
   beach, the board tilting with the water. Before the crest breaks on the sand it kicks out and
   paddles back out for the next one. */

export type SwimMode = 'out' | 'held' | 'falling' | 'paddle' | 'ride';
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

const PADDLE_SPEED = 52; // px/s
const GRAVITY = 2400; // px/s²
/** A crest this close in front (plus its half-width) is caught. */
const CATCH_AHEAD = 60;
/** Too small a crest is not worth standing up for, px. */
const MIN_RIDE_HEIGHT = 6;
/** Where it stands on a crest: this share of the half-width in front of the top. */
const FACE = 0.5;
const STIR_PADDLE = 0.2;
const STIR_RIDE = 0.05;

export class Swimmer {
  mode: SwimMode = 'out';
  x = 0;
  y = 0;
  /** Paddling it faces right (+1); riding, towards the beach (−1). */
  dir = 1;
  /** The board's tilt with the water, degrees (positive: clockwise on screen). */
  lean = 0;
  /** 0 lying on the board … 1 standing up on it. */
  stand = 0;
  private vy = 0;
  private stirIn = 0;
  private paddle = 0;

  grab(x: number, y: number) {
    this.mode = 'held';
    this.x = x;
    this.y = y;
    this.vy = 0;
    this.stand = 0;
    this.lean = 0;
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
    this.stand = 0;
  }

  /** The paddling rhythm, 0…1, for the pose. */
  get stroke() {
    return this.paddle;
  }

  get wet() {
    return this.mode === 'paddle' || this.mode === 'ride';
  }

  /** The crest it rides: the one whose front face is under it. */
  private riding(world: SwimWorld) {
    let best: CrestPx | null = null;
    let bestD = Infinity;
    for (const c of world.crests) {
      const d = Math.abs(c.x - c.half * FACE - this.x);
      if (d < c.half * 1.3 + 20 && d < bestD) {
        best = c;
        bestD = d;
      }
    }
    return best;
  }

  step(dt: number, world: SwimWorld): SwimEvent[] {
    const events: SwimEvent[] = [];
    if (this.mode === 'falling') {
      this.vy += GRAVITY * dt;
      this.y += this.vy * dt;
      const s = world.surfaceY(this.x);
      if (this.y >= s) {
        this.y = s;
        this.mode = 'paddle';
        this.dir = 1;
        events.push({ kind: 'plop', x: this.x });
      }
      return events;
    }
    if (!this.wet) return events;

    if (this.mode === 'paddle') {
      // a crest coming at it: pop up and catch it
      const wave = world.crests.find((c) => {
        const ahead = c.x - this.x;
        return ahead > -c.half * 0.3 && ahead < c.half + CATCH_AHEAD && c.height >= MIN_RIDE_HEIGHT;
      });
      if (wave) this.mode = 'ride';
    }
    if (this.mode === 'ride') {
      const c = this.riding(world);
      // no crest under it any more, or the beach is near: kick out and paddle back
      if (!c || c.height < MIN_RIDE_HEIGHT * 0.6 || c.x - c.half < world.left + 24) {
        this.mode = 'paddle';
        this.dir = 1;
      } else {
        const face = c.x - c.half * FACE;
        this.x += (face - this.x) * (1 - Math.exp(-dt / 0.08));
        this.dir = -1;
      }
    }
    if (this.mode === 'paddle') {
      this.paddle = (this.paddle + dt * 1.7) % 1;
      this.x += PADDLE_SPEED * dt * this.dir;
    }
    this.x = Math.min(world.right - 24, Math.max(world.left + 18, this.x));
    this.y = world.surfaceY(this.x);
    // the board lies along the water
    const slope = (world.surfaceY(this.x + 6) - world.surfaceY(this.x - 6)) / 12;
    this.lean = Math.max(-35, Math.min(35, (Math.atan(slope) * 180) / Math.PI));
    const target = this.mode === 'ride' ? 1 : 0;
    this.stand += Math.sign(target - this.stand) * Math.min(Math.abs(target - this.stand), dt / 0.22);

    this.stirIn -= dt;
    if (this.stirIn <= 0) {
      this.stirIn = this.mode === 'ride' ? STIR_RIDE : STIR_PADDLE;
      // foam behind it: to the left paddling out, a trail of spray to the right riding in
      events.push({ kind: 'stir', x: this.x - 16 * this.dir });
    }
    return events;
  }
}
