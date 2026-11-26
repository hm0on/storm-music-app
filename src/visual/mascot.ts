/* Spiky — the little orange creature on the "My Wave" button.
   Its outline is generated once (a spiky dome with a flat bottom); `Dancer` turns the beats the
   rings are drawn from into a pose every frame: a squash on the beat, a hop between beats, a lean
   that swaps sides each beat, squinting on the first beat of a bar, and blinks now and then. */

export const SPIKY_VIEW = { w: 64, h: 50, cx: 32, cy: 29, floor: 44 };
export const SPIKY_EYES = { y: 26, left: 27, right: 37.5 };

const mulberry = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** SVG path of the body: irregular spikes all round, cut flat (and a little ragged) at the floor. */
export const spikyPath = (seed = 7, spikes = 24) => {
  const rnd = mulberry(seed);
  const { cx, cy, floor } = SPIKY_VIEW;
  const rx = 22;
  const ry = 18;
  const pts: string[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const tip = i % 2 === 0;
    const a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2 + (tip ? (rnd() - 0.5) * 0.12 : 0);
    const r = tip ? 1.1 + rnd() * 0.24 : 0.87 + rnd() * 0.06;
    const x = cx + rx * r * Math.cos(a);
    let y = cy + ry * r * Math.sin(a);
    if (y > floor) y = floor - (tip ? 0 : 0.7);
    pts.push(`${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return `M${pts.join('L')}Z`;
};

export type Pose = {
  /** lift (negative = up), in view units */
  y: number;
  /** lean in degrees, around the middle of the floor */
  tilt: number;
  sx: number;
  sy: number;
  /** how far the spikes puff out (1 = rest) */
  bristle: number;
  /** 0 = eyes open, 1 = shut */
  blink: number;
  /** squinting "^ ^" */
  happy: boolean;
};

export type BeatInput = { t: number; amp: number; n: number; prevT: number | null };
export type DanceInput = { playing: boolean; vt: number; beat: BeatInput | null; still?: boolean };

const REST: Pose = { y: 0, tilt: 0, sx: 1, sy: 1, bristle: 1, blink: 0, happy: false };
const BLINK_S = 0.14;

export class Dancer {
  private tilt = 0;
  private clock = 0;
  private nextBlink: number;
  private blinkAt = -Infinity;

  constructor(private rnd: () => number = Math.random) {
    this.nextBlink = 1.5 + rnd() * 3;
  }

  step(dt: number, { playing, vt, beat, still }: DanceInput): Pose {
    if (still) return REST;
    this.clock += dt;
    if (this.clock >= this.nextBlink) {
      this.blinkAt = this.clock;
      this.nextBlink = this.clock + 2.5 + this.rnd() * 3.5;
    }
    const bp = (this.clock - this.blinkAt) / BLINK_S;
    const blink = bp >= 0 && bp <= 1 ? 1 - Math.abs(bp * 2 - 1) : 0;

    let target = 0;
    let pose: Omit<Pose, 'tilt' | 'blink'>;
    const since = beat ? vt - beat.t : Infinity;
    if (playing && beat && since >= 0 && since < 1.5) {
      // dancing: squash on the beat, hop until the next one, lean to alternate sides
      const period = beat.prevT !== null ? Math.min(1, Math.max(0.3, beat.t - beat.prevT)) : 0.5;
      const squash = beat.amp * Math.exp(-since / 0.08);
      const u = Math.min(1, since / period);
      target = (beat.n % 2 ? 1 : -1) * 9 * (0.6 + 0.4 * beat.amp);
      pose = {
        y: -Math.sin(Math.PI * u) * 2.6 * beat.amp,
        sx: 1 + 0.12 * squash,
        sy: 1 - 0.14 * squash,
        bristle: 1 + 0.1 * squash,
        happy: beat.n === 0 && since < 0.35,
      };
    } else if (playing) {
      // music without a beat right now: a slow sway
      target = 5 * Math.sin(this.clock * 1.6);
      pose = { y: -Math.abs(Math.sin(this.clock * 1.6)) * 0.8, sx: 1, sy: 1, bristle: 1, happy: false };
    } else {
      // paused: just breathing
      const b = Math.sin(this.clock * 1.8);
      pose = { y: 0, sx: 1 - 0.015 * b, sy: 1 + 0.025 * b, bristle: 1, happy: false };
    }
    this.tilt += (target - this.tilt) * (1 - Math.exp(-dt / 0.09));
    return { ...pose, tilt: this.tilt, blink };
  }
}
