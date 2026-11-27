/* Five quick taps on Spiky make it jump, with a short soft "boing". */

/** Counts quick taps: true on the `need`-th tap in a row, each within `gapMs` of the last. */
export const createTapCounter = (need = 5, gapMs = 450) => {
  let count = 0;
  let last = -Infinity;
  return (now: number) => {
    count = now - last <= gapMs ? count + 1 : 1;
    last = now;
    if (count < need) return false;
    count = 0;
    return true;
  };
};

const PEAK = 0.07; // quiet: well under the music
let ctx: AudioContext | null = null;

const tone = (c: AudioContext, at: number, from: number, to: number, len: number, gain: number, type: OscillatorType) => {
  const osc = c.createOscillator();
  const amp = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + len);
  amp.gain.setValueAtTime(0.0001, at);
  amp.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, at + len);
  osc.connect(amp).connect(c.destination);
  osc.start(at);
  osc.stop(at + len + 0.02);
};

/** A springy rising "boing" as it takes off and a soft thud when it lands (in time with the jump). */
export const playBoing = (volume: number) => {
  if (typeof AudioContext === 'undefined' || volume <= 0) return;
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    const g = PEAK * Math.min(1, 0.35 + volume);
    const now = ctx.currentTime + 0.01;
    tone(ctx, now + 0.1, 260, 780, 0.28, g, 'triangle');
    tone(ctx, now + 0.86, 180, 90, 0.12, g * 0.8, 'sine');
  } catch { /* no audio: the jump alone */ }
};
