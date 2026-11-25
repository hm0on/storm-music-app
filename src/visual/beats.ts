/* Rhythm from the live audio.
   1. spectralFlux: how much the spectrum (in dB) rose since the last frame → an onset envelope.
   2. BeatTracker: finds the tempo by autocorrelating the last few seconds of that envelope,
      finds the beat phase that best fits the onsets, then emits a beat on every grid point.
   Beats keep coming through quiet bars, and a soft hit still lands on the grid. */

export type Beat = { time: number; strength: number };

/** Sum of dB increases between two spectra over bins [lo, hi). Silence (-Infinity) counts as -100 dB. */
export const spectralFlux = (prev: Float32Array, cur: Float32Array, lo: number, hi: number) => {
  let sum = 0;
  for (let i = lo; i < hi; i++) {
    const a = Math.max(-100, prev[i]);
    const b = Math.max(-100, cur[i]);
    if (b > a) sum += b - a;
  }
  return sum;
};

const STEP = 0.01; // envelope grid, seconds
const WINDOW = 6; // seconds of envelope the tempo is estimated from
const MIN_DATA = 3; // seconds before the first estimate
const UPDATE = 0.5; // re-estimate tempo and phase this often
const MIN_PERIOD = 0.3; // 200 bpm
const MAX_PERIOD = 1.0; // 60 bpm
const MIN_CONFIDENCE = 0.2; // normalised autocorrelation needed to trust a tempo (noise stays ~0.1)
const KEEP_PHASE = 0.8; // stay on the current grid unless a new phase fits clearly better

export class BeatTracker {
  private samples: { t: number; v: number }[] = [];
  private priorPeriod = 0.5;
  private priorWidth = 0.6; // octaves (log2), narrower when the tempo is known
  private lastUpdate = -Infinity;
  private period = 0;
  private gridOrigin = 0; // one beat time on the current grid
  private locked = false;
  private candidate = 0; // last estimate; a tempo must repeat before it is trusted
  private nextBeat = Infinity;
  private lastEmitted = -Infinity;

  /** A known tempo (e.g. from the track's metadata) to prefer among half/double-time readings. */
  setPrior(bpm: number | null) {
    if (bpm && bpm > 40 && bpm < 250) {
      this.priorPeriod = 60 / bpm;
      while (this.priorPeriod < MIN_PERIOD) this.priorPeriod *= 2;
      while (this.priorPeriod > MAX_PERIOD) this.priorPeriod /= 2;
      this.priorWidth = 0.25;
    } else {
      this.priorPeriod = 0.5;
      this.priorWidth = 0.6;
    }
  }

  reset() {
    this.samples = [];
    this.lastUpdate = -Infinity;
    this.locked = false;
    this.candidate = 0;
    this.nextBeat = Infinity;
    this.lastEmitted = -Infinity;
  }

  /** Feed one envelope value at audio time `t` (call ~100×/s); returns beats that fell due. */
  push(v: number, t: number): Beat[] {
    const last = this.samples[this.samples.length - 1];
    if (last && t < last.t) this.reset(); // seeked backwards
    this.samples.push({ t, v });
    while (this.samples.length && t - this.samples[0].t > WINDOW) this.samples.shift();

    if (t - this.lastUpdate >= UPDATE && t - this.samples[0].t >= MIN_DATA) {
      this.lastUpdate = t;
      this.estimate(t);
    }

    const out: Beat[] = [];
    while (this.locked && t >= this.nextBeat) {
      out.push({ time: this.nextBeat, strength: this.strengthAt(this.nextBeat) });
      this.lastEmitted = this.nextBeat;
      this.nextBeat += this.period;
    }
    return out;
  }

  /* The envelope on a uniform grid (max per cell). Cells no sample landed in carry the previous
     value: real timers jitter, and empty cells would add a fake periodic pattern. */
  private grid(now: number) {
    const start = now - WINDOW;
    const n = Math.round(WINDOW / STEP);
    const g = new Float32Array(n).fill(-1);
    for (const s of this.samples) {
      const i = Math.round((s.t - start) / STEP);
      if (i >= 0 && i < n && s.v > g[i]) g[i] = s.v;
    }
    let prev = 0;
    for (let i = 0; i < n; i++) {
      if (g[i] < 0) g[i] = prev;
      else prev = g[i];
    }
    return { g, start };
  }

  private estimate(now: number) {
    const { g, start } = this.grid(now);
    const n = g.length;
    let mean = 0;
    for (let i = 0; i < n; i++) mean += g[i];
    mean /= n;
    const c = g.map((x) => x - mean);
    let ac0 = 0;
    for (let i = 0; i < n; i++) ac0 += c[i] * c[i];
    if (ac0 <= 1e-9) {
      this.locked = false;
      return;
    }

    // tempo: best prior-weighted autocorrelation lag
    const minLag = Math.round(MIN_PERIOD / STEP);
    const maxLag = Math.round(MAX_PERIOD / STEP);
    const ac = new Float32Array(maxLag + 2);
    for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
      let s = 0;
      for (let i = 0; i + lag < n; i++) s += c[i] * c[i + lag];
      ac[lag] = s / ac0;
    }
    let best = -1;
    let bestScore = -Infinity;
    for (let lag = minLag; lag <= maxLag; lag++) {
      const octaves = Math.log2((lag * STEP) / this.priorPeriod);
      const score = ac[lag] * Math.exp(-0.5 * (octaves / this.priorWidth) ** 2);
      if (score > bestScore) {
        bestScore = score;
        best = lag;
      }
    }
    if (best < 0 || ac[best] < MIN_CONFIDENCE) {
      this.locked = false;
      this.candidate = 0;
      return;
    }
    // sub-step refinement (parabola through the peak)
    const y0 = ac[best - 1], y1 = ac[best], y2 = ac[best + 1];
    const denom = y0 - 2 * y1 + y2;
    const shift = denom < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom)) : 0;
    const period = (best + shift) * STEP;

    // phase: the offset whose grid points collect the most onset energy
    const steps = Math.max(1, Math.round(period / STEP));
    const fit = (phase: number) => {
      let sum = 0;
      for (let x = phase; x < WINDOW; x += period) {
        const i = Math.round(x / STEP);
        sum += Math.max(g[i - 1] ?? 0, g[i] ?? 0, g[i + 1] ?? 0);
      }
      return sum;
    };
    let bestPhase = 0;
    let bestSum = -Infinity;
    for (let p = 0; p < steps; p++) {
      const sum = fit(p * STEP);
      if (sum > bestSum) {
        bestSum = sum;
        bestPhase = p * STEP;
      }
    }
    // hysteresis: with a similar tempo, keep the running grid if it still fits well
    if (this.locked && Math.abs(period - this.period) < 0.05 * this.period) {
      const current = ((this.gridOrigin - start) % period + period) % period;
      if (fit(current) >= KEEP_PHASE * bestSum) bestPhase = current;
    }

    // a tempo has to show up in two estimates in a row (random noise never agrees with itself)
    const agrees = this.candidate > 0 && Math.abs(period - this.candidate) < 0.04 * period;
    this.candidate = period;
    if (!agrees && !this.locked) return;

    this.period = period;
    this.gridOrigin = start + bestPhase;
    this.locked = true;
    // next grid point after what was already emitted (and not before now)
    const after = Math.max(now - 0.5 * STEP, this.lastEmitted + 0.6 * period);
    this.nextBeat = this.gridOrigin + Math.ceil((after - this.gridOrigin) / period) * period;
  }

  /* 0.5…1: how strong the onset around a beat is, relative to the loudest recent one. */
  private strengthAt(time: number) {
    let peak = 0;
    let local = 0;
    for (const s of this.samples) {
      if (s.v > peak) peak = s.v;
      if (Math.abs(s.t - time) <= 0.04 && s.v > local) local = s.v;
    }
    return peak > 0 ? 0.5 + 0.5 * Math.min(1, local / peak) : 0.5;
  }
}
