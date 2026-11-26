/* Where Spiky is while the lyrics are open: it drops from its button onto the line being sung,
   hops left and right along that line in time with the beat (one hop per beat: crouch on the
   beat, fly, land on the next one), jumps over when the singing moves to the next line, and
   hops back home when the lyrics close or run out.
   Positions are screen pixels of Spiky's feet; `now` is wall-clock seconds. */

export type Pt = { x: number; y: number };
/** The line being sung: its text's left/right edges, its top, an id that changes with the line,
    and (when known) the centres of its words and how far through the line the singing is (0…1). */
export type HopLine = { key: string; left: number; right: number; top: number; words?: number[]; progress?: number; wordSec?: number };

/** The centre of the word being sung, from how far the line has got (lyrics carry no word times). */
export const wordX = (l: HopLine): number | null => {
  const n = l.words?.length ?? 0;
  if (!n) return null;
  return l.words![Math.min(n - 1, Math.max(0, Math.floor((l.progress ?? 0) * n)))];
};
export type HopInput = {
  /** Lyrics open and still going: Spiky should be out on them. */
  lyrics: boolean;
  home: Pt;
  line: HopLine | null;
  /** The latest beat (track time of its start, index in the bar, beat period), while playing. */
  beat: { t: number; n: number; period: number } | null;
  now: number;
};
export type HopOutput = {
  x: number;
  y: number;
  /** The ground under it (for the shadow). */
  ground: number;
  /** Sitting on the button (the button draws it then). */
  home: boolean;
  /** Progress through the flight, 0…1, or -1 on the ground (crouching or standing). */
  air: number;
  /** How squashed it is on the ground: >0 squashed, <0 a little stretched (the wobble). */
  squash: number;
  /** Which way it faces: 1 right, -1 left. */
  dir: number;
};

type Hop = { from: Pt; to: Pt; start: number; dur: number; height: number; crouch: number; fall: boolean; lineKey: string | null };

const EDGE = 16; // keep the feet this far inside the text
const DROP_S = 0.75;
const BACK_S = 0.75;
const CROUCH = 0.2; // share of a beat hop spent crouching before take-off
const LINE_SWITCH_WAIT_S = 0.7; // without a beat, move to a new line after this long anyway
const LOST_LINE_S = 3; // no line to stand on for this long: go home and wait there
const IDLE_HOP_S = 1.3; // on a long word with no beat, a small hop on the spot this often

const easeInOut = (u: number) => 0.5 - 0.5 * Math.cos(Math.PI * u);
/** A landing: a squash that springs back with a little overshoot, gone in ~0.35 s. */
const wobble = (t: number) => (t < 0 ? 0 : Math.exp(-t / 0.09) * Math.cos(t * 28));

export class Hopper {
  private mode: 'home' | 'out' | 'lyrics' | 'back' = 'home';
  private pos: Pt = { x: 0, y: 0 };
  private hop: Hop | null = null;
  private lineKey = '';
  private pendingKey = ''; // a line the singing moved to, and since when
  private pendingSince = 0;
  private lastBeat = Number.NaN;
  private lineSince = 0; // when it last had a line under it
  private beatAt = -Infinity; // wall time of the last beat it hopped on
  private dir = 1;
  private landedAt = -Infinity;

  step({ lyrics, home, line, beat, now }: HopInput): HopOutput {
    // finish a jump that has landed
    if (this.hop && now - this.hop.start >= this.hop.dur) {
      this.pos = { ...this.hop.to };
      this.hop = null;
      this.landedAt = now;
      if (this.mode === 'back') this.mode = 'home';
      else if (this.mode === 'out') this.mode = 'lyrics';
    }
    if (this.mode === 'home') this.pos = { ...home };
    if (line || this.mode !== 'lyrics') this.lineSince = now;
    // the line it stood on is gone (an instrumental part, the lyrics scrolled away): go home
    const lost = this.mode === 'lyrics' && !line && now - this.lineSince > LOST_LINE_S;

    const spot = (l: HopLine, x: number): Pt => ({ x: Math.min(l.right - EDGE, Math.max(l.left + EDGE, x)), y: l.top });
    const jump = (to: Pt, dur: number, height: number, lineKey: string | null, { crouch = 0, fall = false } = {}) => {
      this.hop = { from: { ...this.pos }, to, start: now, dur, height, crouch, fall, lineKey };
    };
    const beatHop = (period: number) => Math.min(0.7, Math.max(0.28, period));

    if (!this.hop) {
      if (this.mode === 'home' && lyrics && line) {
        // a little hop off the button, then down onto the line
        this.mode = 'out';
        this.lineKey = line.key;
        this.dir = line.left + (line.right - line.left) / 2 >= home.x ? 1 : -1;
        jump(spot(line, wordX(line) ?? line.left + (line.right - line.left) * 0.25), DROP_S, 34, line.key, { fall: true });
      } else if ((this.mode === 'lyrics' || this.mode === 'out') && (!lyrics || lost)) {
        this.mode = 'back';
        jump({ ...home }, BACK_S, 90, null, { crouch: 0.15 });
      } else if (this.mode === 'lyrics' && line) {
        const newBeat = beat !== null && beat.t !== this.lastBeat;
        if (line.key !== this.lineKey) {
          if (this.pendingKey !== line.key) {
            this.pendingKey = line.key;
            this.pendingSince = now;
          }
          // the singing moved on: jump over on the next beat, or soon anyway
          if (newBeat || now - this.pendingSince > LINE_SWITCH_WAIT_S) {
            if (beat) this.lastBeat = beat.t;
            this.lineKey = line.key;
            const keep = this.pos.x < line.left + EDGE || this.pos.x > line.right - EDGE ? line.left + (line.right - line.left) / 2 : this.pos.x;
            jump(spot(line, wordX(line) ?? keep), beat ? beatHop(beat.period) : 0.45, 34, line.key, { crouch: CROUCH });
          }
        } else if (wordX(line) !== null) {
          // led by the words: the moment the next word is sung it hops onto it, as quick as the
          // singing; on a long word the beat adds bounces on the spot, or, with no beat, a small
          // hop now and then so it never just stands there
          const x = wordX(line)!;
          if (newBeat) this.lastBeat = beat.t;
          if (Math.abs(x - this.pos.x) > 4) {
            const dur = Math.min(0.5, Math.max(0.22, (line.wordSec ?? 0.4) * 0.9));
            jump(spot(line, x), dur, newBeat && beat.n === 0 ? 30 : 20, line.key, { crouch: CROUCH * 0.6 });
          } else if (newBeat) {
            this.beatAt = now;
            jump(spot(line, x), Math.min(0.4, beatHop(beat.period) * 0.8), beat.n === 0 ? 18 : 10, line.key, { crouch: CROUCH });
          } else if (now - Math.max(this.landedAt, this.beatAt) > IDLE_HOP_S) {
            jump(spot(line, x), 0.32, 8, line.key, { crouch: CROUCH });
          }
        } else if (newBeat) {
          // left and right along the line, a bigger leap on the first beat of a bar
          this.lastBeat = beat.t;
          const width = line.right - line.left - 2 * EDGE;
          const step = Math.min(110, Math.max(36, width / 3)) * (beat.n === 0 ? 1.3 : 1);
          if (width < 8) {
            jump(spot(line, this.pos.x), beatHop(beat.period), beat.n === 0 ? 30 : 18, line.key, { crouch: CROUCH });
          } else {
            let x = this.pos.x + this.dir * step;
            if (x > line.right - EDGE || x < line.left + EDGE) {
              this.dir = -this.dir;
              x = this.pos.x + this.dir * step;
            }
            jump(spot(line, x), beatHop(beat.period), beat.n === 0 ? 34 : 20, line.key, { crouch: CROUCH });
          }
        }
      }
    }

    // the target keeps moving: the lyrics scroll, the button can move
    if (this.hop) {
      if (this.mode === 'back') this.hop.to = { ...home };
      else if (line && this.hop.lineKey === line.key) this.hop.to = spot(line, this.hop.to.x);
    } else if (this.mode === 'lyrics' && line && line.key === this.lineKey) {
      this.pos = spot(line, this.pos.x);
    }

    if (this.hop) {
      const { from, to, height, crouch, fall } = this.hop;
      const u = Math.min(1, (now - this.hop.start) / this.hop.dur);
      const dir = to.x >= from.x ? 1 : -1;
      if (u < crouch) {
        // gathering for the jump: sink down (and finish the landing wobble)
        const k = u / crouch;
        return { x: from.x, y: from.y, ground: from.y, home: false, air: -1, squash: 0.22 * Math.sin(Math.PI * k * 0.9) + wobble(now - this.landedAt) * (1 - k), dir };
      }
      const a = (u - crouch) / (1 - crouch);
      // a fall accelerates downwards; a hop is a plain arc
      const yLine = fall ? from.y + (to.y - from.y) * a * a : from.y + (to.y - from.y) * easeInOut(a);
      return {
        x: from.x + (to.x - from.x) * (fall ? 1 - (1 - a) * (1 - a) : easeInOut(a)),
        y: yLine - height * 4 * a * (1 - a),
        ground: from.y + (to.y - from.y) * a,
        home: false,
        air: a,
        squash: 0,
        dir,
      };
    }
    const home_ = this.mode === 'home';
    return { x: this.pos.x, y: this.pos.y, ground: this.pos.y, home: home_, air: -1, squash: home_ ? 0 : 0.2 * wobble(now - this.landedAt), dir: this.dir };
  }
}
