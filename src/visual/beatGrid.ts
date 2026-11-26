/* Whole-track beat grid (runs in a Web Worker on the decoded track):
   1. onsetEnvelope: log-magnitude spectral flux, ~100 frames per second, normalised.
   2. estimatePeriod: tempo from the autocorrelation of the whole envelope, with a prior around
      the track's known bpm (or 120 bpm) so half/double-time readings lose.
   3. beatGrid: dynamic-programming beat tracking (Ellis 2007): beats sit on strong onsets while
      keeping a steady spacing, so the grid holds through breaks and soft passages. */

const HOP_S = 0.01;
const WIN_S = 0.046;
const BAND_HZ: [number, number] = [30, 8000];
const MIN_PERIOD = 0.3; // 200 bpm
const MAX_PERIOD = 1.2; // 50 bpm
const TIGHTNESS = 400; // how strongly spacing may not drift from the tempo

/* In-place iterative radix-2 FFT. */
const fft = (re: Float32Array, im: Float32Array) => {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
};

export type Envelope = { env: Float32Array; fps: number; offset: number; loud: Float32Array };

export const onsetEnvelope = (mono: Float32Array, sampleRate: number): Envelope => {
  const hop = Math.max(1, Math.round(sampleRate * HOP_S));
  let n = 1;
  while (n < sampleRate * WIN_S) n <<= 1;
  const frames = Math.max(0, Math.floor((mono.length - n) / hop) + 1);
  const hann = new Float32Array(n);
  for (let i = 0; i < n; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  const lo = Math.max(1, Math.floor((BAND_HZ[0] * n) / sampleRate));
  const hi = Math.min(n / 2, Math.ceil((BAND_HZ[1] * n) / sampleRate));

  const re = new Float32Array(n);
  const im = new Float32Array(n);
  let prev = new Float32Array(hi - lo);
  let cur = new Float32Array(hi - lo);
  const flux = new Float32Array(frames);
  const loud = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const s = f * hop;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const x = mono[s + i];
      energy += x * x;
      re[i] = x * hann[i];
      im[i] = 0;
    }
    loud[f] = Math.sqrt(energy / n);
    fft(re, im);
    let sum = 0;
    for (let k = lo; k < hi; k++) {
      const v = Math.log1p(1000 * Math.hypot(re[k], im[k]));
      cur[k - lo] = v;
      if (f > 0 && v > prev[k - lo]) sum += v - prev[k - lo];
    }
    flux[f] = sum;
    [prev, cur] = [cur, prev];
  }

  // remove the slow trend, keep the rises, scale to unit spread
  const fps = sampleRate / hop;
  const half = Math.round(0.25 * fps);
  const env = new Float32Array(frames);
  let acc = 0;
  for (let i = 0; i < Math.min(frames, half); i++) acc += flux[i];
  let count = Math.min(frames, half);
  for (let i = 0; i < frames; i++) {
    const add = i + half;
    if (add < frames) { acc += flux[add]; count++; }
    const drop = i - half - 1;
    if (drop >= 0) { acc -= flux[drop]; count--; }
    env[i] = Math.max(0, flux[i] - acc / count);
  }
  let sq = 0;
  for (let i = 0; i < frames; i++) sq += env[i] * env[i];
  const std = Math.sqrt(sq / Math.max(1, frames)) || 1;
  for (let i = 0; i < frames; i++) env[i] /= std;
  // a frame's onset belongs to the middle of its window
  return { env, fps, offset: n / 2 / sampleRate, loud };
};

/** Beat period in seconds. `priorBpm` (from metadata) narrows the choice between tempo octaves. */
export const estimatePeriod = (env: Float32Array, fps: number, priorBpm?: number | null): number => {
  const minLag = Math.max(1, Math.floor(MIN_PERIOD * fps));
  const maxLag = Math.min(env.length - 1, Math.ceil(MAX_PERIOD * fps));
  let prior = priorBpm ? 60 / priorBpm : 0.5;
  while (prior < MIN_PERIOD) prior *= 2;
  while (prior > MAX_PERIOD) prior /= 2;
  const width = priorBpm ? 0.3 : 0.9; // octaves
  const ac = new Float32Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1 && lag < env.length; lag++) {
    let s = 0;
    for (let i = 0; i + lag < env.length; i++) s += env[i] * env[i + lag];
    ac[lag] = s / (env.length - lag);
  }
  let best = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const oct = Math.log2(lag / fps / prior);
    const score = ac[lag] * Math.exp(-0.5 * (oct / width) ** 2);
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  const y0 = ac[best - 1], y1 = ac[best], y2 = ac[best + 1] ?? y1;
  const d = y0 - 2 * y1 + y2;
  const shift = d < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / d)) : 0;
  return (best + shift) / fps;
};

export type Grid = { times: number[]; strengths: number[] };

/** Beat times in seconds for a mono signal. Beats inside near-silence are dropped. */
export const beatGrid = (mono: Float32Array, sampleRate: number, priorBpm?: number | null): number[] =>
  analyseBeats(mono, sampleRate, priorBpm).times;

/** Beat times plus how hard each beat hits (0…1, relative to the track's strong onsets). */
export const analyseBeats = (mono: Float32Array, sampleRate: number, priorBpm?: number | null): Grid => {
  const { env, fps, offset, loud } = onsetEnvelope(mono, sampleRate);
  const n = env.length;
  if (n < fps * 2) return { times: [], strengths: [] };
  const period = estimatePeriod(env, fps, priorBpm) * fps; // in frames

  // dynamic programming: best chain of onsets with spacing close to `period`
  const score = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2);
  const hi = Math.round(period * 2);
  for (let t = 0; t < n; t++) {
    let best = 0;
    let arg = -1;
    for (let tau = t - hi; tau <= t - lo; tau++) {
      if (tau < 0) continue;
      const pen = Math.log((t - tau) / period);
      const v = score[tau] - TIGHTNESS * pen * pen;
      if (arg < 0 || v > best) {
        best = v;
        arg = tau;
      }
    }
    score[t] = env[t] + (arg >= 0 ? best : 0);
    back[t] = arg;
  }

  // end on the strongest frame of the last beat period, then walk back
  let end = n - 1;
  for (let t = Math.max(0, n - Math.round(period)); t < n; t++) if (score[t] > score[end]) end = t;
  const frames: number[] = [];
  for (let t = end; t >= 0; t = back[t]) frames.push(t);
  frames.reverse();

  // no rings over silence (intros, gaps between tracks)
  const sorted = Float32Array.from(loud).sort();
  const quiet = 0.1 * sorted[Math.floor(sorted.length / 2)];
  const kept = frames.filter((f) => loud[f] > quiet);
  const peakAt = (f: number) => Math.max(env[f - 1] ?? 0, env[f], env[f + 1] ?? 0);
  const peaks = kept.map(peakAt).sort((a, b) => a - b);
  const strong = peaks[Math.floor(peaks.length * 0.9)] || 1;
  return {
    times: kept.map((f) => f / fps + offset),
    strengths: kept.map((f) => Math.min(1, peakAt(f) / strong)),
  };
};

/** Births for the ripple at playback time `t`: the beats of the last `life` seconds. Stateless,
    so seeking and pausing need no bookkeeping. Beats closer than `minGap` keep every other one.
    Beats before `from` are skipped, so rings start from the centre when the grid arrives or
    after a seek instead of popping in already grown. */
export const ringsFromGrid = (grid: Grid, t: number, life: number, minGap: number, from = -Infinity) => {
  const { times, strengths } = grid;
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < Math.max(t - life, from)) lo = mid + 1;
    else hi = mid;
  }
  const spacing = times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : Infinity;
  const step = minGap > 0 && spacing < minGap ? Math.ceil(minGap / spacing) : 1;
  const out: { t: number; amp: number; n: number }[] = [];
  for (let i = lo; i < times.length && times[i] <= t; i++) {
    if (i % step) continue;
    out.push({ t: times[i], amp: 0.55 + 0.45 * strengths[i], n: i / step });
  }
  return out;
};
