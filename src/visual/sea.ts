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
   crest comes near it pops up and rides it: crouched on the front face, carving up and down it
   as it is carried towards the beach, a plume of spray off the tail. Before the crest breaks on
   the sand it launches off the top, flies back over it, splashes down and paddles out again. */

export type SwimMode = 'out' | 'held' | 'falling' | 'paddle' | 'ride' | 'air';
/** The crests as Spiky sees them, in CSS px: centre, half-width, height. */
export type CrestPx = { x: number; half: number; height: number };
export type SwimWorld = {
  /** The water's surface (CSS px, y down) at x. */
  surfaceY: (x: number) => number;
  crests: CrestPx[];
  /** The water between the beach and the right edge of the app's stage, CSS px. */
  left: number;
  right: number;
  /** The top of the app's stage: it never flies above it. */
  top?: number;
};
/** Spiky's centre keeps this far from the edges of the app, px (about half its width). */
export const EDGE = 30;
/** plop: it hit the water; stir: foam on the surface; spray: water thrown up (0…1 how much). */
export type SwimEvent = { kind: 'plop' | 'stir' | 'spray'; x: number; strength?: number };

const PADDLE_SPEED = 52; // px/s
const GRAVITY = 2400; // px/s²
/** A crest this close in front (plus its half-width) is caught. */
const CATCH_AHEAD = 60;
/** Too small a crest is not worth standing up for, px. */
const MIN_RIDE_HEIGHT = 6;
/** Where it rides on a crest: this share of the half-width in front of the top, give or take the carve. */
const FACE = 0.5;
const CARVE = 0.28;
const STIR_PADDLE = 0.2;
const STIR_RIDE = 0.05;

export class Swimmer {
  mode: SwimMode = 'out';
  x = 0;
  y = 0;
  /** Paddling it faces right (+1); riding, towards the beach (−1). */
  dir = 1;
  /** The water's tilt under the board, degrees (positive: clockwise on screen). */
  lean = 0;
  /** 0 lying on the board … 1 standing up on it. */
  stand = 0;
  /** Where it is in its carve up and down the face, radians. */
  carve = 0;
  /** In the air after launching off a crest: 0 … 1 through the flight. */
  flight = 0;
  private vx = 0;
  private vy = 0;
  private stirIn = 0;
  private paddle = 0;
  private airTime = 0;

  grab(x: number, y: number) {
    this.mode = 'held';
    this.x = x;
    this.y = y;
    this.vy = 0;
    this.stand = 0;
    this.lean = 0;
  }

  drag(x: number, y: number, world?: SwimWorld) {
    if (this.mode === 'held') {
      this.x = world ? Math.min(world.right - EDGE, Math.max(world.left - 200, x)) : x;
      this.y = world?.top !== undefined ? Math.max(world.top + EDGE, y) : y;
    }
  }

  /** Inside the app, whatever moved it (a resize, a throw, a wave). */
  private keepIn(world: SwimWorld) {
    this.x = Math.min(world.right - EDGE, Math.max(world.left + EDGE * 0.6, this.x));
    if (world.top !== undefined) this.y = Math.max(world.top + EDGE, this.y);
  }

  /** Let go: over the water it falls in; `home` puts it back on its button. */
  release(world: SwimWorld, home: boolean) {
    if (this.mode !== 'held') return;
    if (home) {
      this.mode = 'out';
      return;
    }
    this.x = Math.min(world.right - EDGE, Math.max(world.left + EDGE * 0.6, this.x));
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

  /** On the water (or just above it, between a launch and the splash). */
  get wet() {
    return this.mode === 'paddle' || this.mode === 'ride' || this.mode === 'air';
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

  private land(world: SwimWorld, events: SwimEvent[]) {
    this.y = world.surfaceY(this.x);
    this.mode = 'paddle';
    this.dir = 1;
    this.flight = 0;
    events.push({ kind: 'plop', x: this.x }, { kind: 'spray', x: this.x, strength: 1 });
  }

  step(dt: number, world: SwimWorld): SwimEvent[] {
    const events: SwimEvent[] = [];
    if (this.mode === 'falling') {
      this.vy += GRAVITY * dt;
      this.y += this.vy * dt;
      this.keepIn(world);
      if (this.y >= world.surfaceY(this.x)) this.land(world, events);
      return events;
    }
    if (this.mode === 'air') {
      // launched off the top, back over the crest
      this.airTime += dt;
      this.vy += GRAVITY * 0.55 * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.keepIn(world);
      this.flight = Math.min(1, this.airTime / 0.7);
      this.lean += dt * 520; // a full turn in the air
      if (this.vy > 0 && this.y >= world.surfaceY(this.x)) this.land(world, events);
      return events;
    }
    if (!this.wet) return events;

    if (this.mode === 'paddle') {
      // a crest coming at it: pop up and catch it
      const wave = world.crests.find((c) => {
        const ahead = c.x - this.x;
        return ahead > -c.half * 0.3 && ahead < c.half + CATCH_AHEAD && c.height >= MIN_RIDE_HEIGHT;
      });
      if (wave) {
        this.mode = 'ride';
        this.carve = 0;
        events.push({ kind: 'spray', x: this.x, strength: 0.7 });
      }
    }
    if (this.mode === 'ride') {
      const c = this.riding(world);
      if (!c || c.height < MIN_RIDE_HEIGHT * 0.6) {
        this.mode = 'paddle'; // the wave went flat under it
        this.dir = 1;
      } else if (c.x - c.half < world.left + 40) {
        // the beach is near: launch off the top and fly back over the crest
        this.mode = 'air';
        this.airTime = 0;
        this.vx = 150 + c.height * 4;
        this.vy = -380 - c.height * 10;
        events.push({ kind: 'spray', x: this.x, strength: 1 });
        return events;
      } else {
        // carving: up the face towards the lip and back down, in a steady rhythm
        this.carve += dt * 4.2;
        const face = c.x - c.half * (FACE + CARVE * Math.sin(this.carve));
        this.x += (face - this.x) * (1 - Math.exp(-dt / 0.07));
        this.dir = -1;
      }
    }
    if (this.mode === 'paddle') {
      this.paddle = (this.paddle + dt * 1.7) % 1;
      this.x += PADDLE_SPEED * dt * this.dir;
    }
    this.keepIn(world);
    this.y = world.surfaceY(this.x);
    // the board lies along the water
    const slope = (world.surfaceY(this.x + 6) - world.surfaceY(this.x - 6)) / 12;
    this.lean = Math.max(-40, Math.min(40, (Math.atan(slope) * 180) / Math.PI));
    const target = this.mode === 'ride' ? 1 : 0;
    this.stand += Math.sign(target - this.stand) * Math.min(Math.abs(target - this.stand), dt / 0.18);

    this.stirIn -= dt;
    if (this.stirIn <= 0) {
      this.stirIn = this.mode === 'ride' ? STIR_RIDE : STIR_PADDLE;
      // foam behind it: to the left paddling out, a trail to the right riding in
      events.push({ kind: 'stir', x: this.x - 16 * this.dir });
      // riding throws a plume off the tail, harder at the bottom of each turn
      if (this.mode === 'ride') events.push({ kind: 'spray', x: this.x, strength: 0.35 + 0.35 * Math.max(0, -Math.cos(this.carve)) });
    }
    return events;
  }
}
