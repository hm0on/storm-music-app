/* Rhythm of a whole track (runs in a Web Worker on the decoded audio).

   1. Spectrogram in 96 log-spaced bands up to ~11 kHz (10 ms hop).
   2. HPSS: sustained sound (vocals, pads, bass notes — horizontal in the spectrogram) is
      separated from percussive hits (vertical); only the percussive part is used.
   3. Hits per group (low / mid / high): a fast rise that also falls away quickly.
   4. Rhythm activity in sliding 6 s windows: how regular and dense the hits are, per group.
      The groups that carry the rhythm in a window (kick, snare, or just hi-hats) drive it.
   5. Tempo per 10 s window (so tempo changes are followed), then beats by dynamic programming.
   6. A beat becomes a ring only where a real hit lands on it and the rhythm is active;
      the first beat of each bar is marked from where the low end hits hardest. */
import { fft } from './fft';

export type HitKind = 'low' | 'mid' | 'high';

export type Rhythm = {
  times: number[];
  strengths: number[];
  kinds: HitKind[];
  downbeats: boolean[];
  /** Rhythm activity 0…1, one value per `activityHop` seconds. */
  activity: Float32Array;
  activityHop: number;
};

const HOP_S = 0.01;
const WIN_S = 0.046;
const BANDS = 96;
const F_MIN = 30;
const F_MAX = 11000;
const GROUPS: { kind: HitKind; lo: number; hi: number; prior: number }[] = [
  { kind: 'low', lo: 30, hi: 200, prior: 1 },
  { kind: 'mid', lo: 200, hi: 3000, prior: 0.8 },
  { kind: 'high', lo: 3000, hi: 11000, prior: 0.5 },
];
const ACT_WIN_S = 6;
const ACT_HOP_S = 0.5;
const TEMPO_WIN_S = 10;
const TEMPO_HOP_S = 2;
const MIN_PERIOD_S = 0.3;
const MAX_PERIOD_S = 1.2;
const TIGHTNESS = 300;
const SNAP_S = 0.05;
const ACTIVE = 0.35;

const median = (a: Float32Array | number[]) => {
  const s = Array.from(a).sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : 0;
};

/* 1. power per log-spaced band, per frame */
export const bandSpectrogram = (mono: Float32Array, sr: number) => {
  const hop = Math.max(1, Math.round(sr * HOP_S));
  let n = 1;
  while (n < sr * WIN_S) n <<= 1;
  const frames = Math.max(0, Math.floor((mono.length - n) / hop) + 1);
  const fMax = Math.min(F_MAX, sr / 2 - 1);
  const bandOf = new Int16Array(n / 2).fill(-1);
  const bandHz = new Float32Array(BANDS);
  for (let b = 0; b < BANDS; b++) bandHz[b] = F_MIN * (fMax / F_MIN) ** ((b + 0.5) / BANDS);
  for (let k = 1; k < n / 2; k++) {
    const f = (k * sr) / n;
    if (f < F_MIN || f > fMax) continue;
    bandOf[k] = Math.min(BANDS - 1, Math.floor((Math.log(f / F_MIN) / Math.log(fMax / F_MIN)) * BANDS));
  }
  const hann = new Float32Array(n);
  for (let i = 0; i < n; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  const spec = new Float32Array(frames * BANDS);
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  for (let f = 0; f < frames; f++) {
    const s = f * hop;
    for (let i = 0; i < n; i++) {
      re[i] = mono[s + i] * hann[i];
      im[i] = 0;
    }
    fft(re, im);
    const row = f * BANDS;
    for (let k = 1; k < n / 2; k++) {
      const b = bandOf[k];
      if (b >= 0) spec[row + b] += re[k] * re[k] + im[k] * im[k];
    }
  }
  return { spec, frames, fps: sr / hop, offset: n / 2 / sr, bandHz };
};

/* 2. keep the percussive part: Wiener-style mask from a time median (harmonic) and a band median (percussive) */
export const percussive = (spec: Float32Array, frames: number) => {
  const H = new Float32Array(spec.length);
  const P = new Float32Array(spec.length);
  const tk = 8; // ±80 ms along time
  const fk = 4; // ±4 bands across frequency
  const buf: number[] = [];
  for (let b = 0; b < BANDS; b++) {
    for (let f = 0; f < frames; f++) {
      buf.length = 0;
      for (let j = Math.max(0, f - tk); j <= Math.min(frames - 1, f + tk); j++) buf.push(spec[j * BANDS + b]);
      buf.sort((x, y) => x - y);
      H[f * BANDS + b] = buf[buf.length >> 1];
    }
  }
  for (let f = 0; f < frames; f++) {
    const row = f * BANDS;
    for (let b = 0; b < BANDS; b++) {
      buf.length = 0;
      for (let j = Math.max(0, b - fk); j <= Math.min(BANDS - 1, b + fk); j++) buf.push(spec[row + j]);
      buf.sort((x, y) => x - y);
      P[row + b] = buf[buf.length >> 1];
    }
  }
  const out = new Float32Array(spec.length);
  for (let i = 0; i < spec.length; i++) {
    const p2 = P[i] * P[i];
    const h2 = H[i] * H[i];
    out[i] = p2 + h2 > 0 ? (spec[i] * p2) / (p2 + h2) : 0;
  }
  return out;
};

/** `level`: pink-weighted percussive power of the group at the hit, comparable across groups. */
type Hit = { f: number; strength: number; level: number };

/* 3. hits in one group: a sharp rise that decays soon after */
export const groupHits = (perc: Float32Array, frames: number, bandHz: Float32Array, lo: number, hi: number, floor: number) => {
  const e = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let b = 0; b < BANDS; b++) if (bandHz[b] >= lo && bandHz[b] < hi) sum += perc[f * BANDS + b];
    e[f] = sum;
  }
  // floor: leakage and rounding noise in a nearly empty group must not count as hits
  const ref = Math.max(median(e.filter((x) => x > 0)), floor, 1e-12);
  for (let f = 0; f < frames; f++) e[f] = Math.log1p(e[f] / ref);
  const o = new Float32Array(frames);
  for (let f = 2; f < frames; f++) o[f] = Math.max(0, e[f] - Math.max(e[f - 1], e[f - 2]));
  // adaptive threshold: local mean + spread over ±1.5 s
  const W = 150;
  const hits: Hit[] = [];
  let acc = 0;
  let acc2 = 0;
  let lo2 = 0;
  let hi2 = -1;
  for (let f = 0; f < frames; f++) {
    while (hi2 < Math.min(frames - 1, f + W)) { hi2++; acc += o[hi2]; acc2 += o[hi2] * o[hi2]; }
    while (lo2 < f - W) { acc -= o[lo2]; acc2 -= o[lo2] * o[lo2]; lo2++; }
    const cnt = hi2 - lo2 + 1;
    const mean = acc / cnt;
    const sd = Math.sqrt(Math.max(0, acc2 / cnt - mean * mean));
    const v = o[f];
    if (v < 0.25 || v < mean + 1.4 * sd) continue;
    let peak = true;
    for (let j = Math.max(0, f - 3); j <= Math.min(frames - 1, f + 3); j++) if (o[j] > v || (o[j] === v && j < f)) peak = false;
    if (!peak) continue;
    // a hit dies away: 100–200 ms later the level is well below the attack
    let later = 0;
    let n = 0;
    for (let j = f + 10; j <= Math.min(frames - 1, f + 20); j++) { later += e[j]; n++; }
    if (n && e[f] - later / n < 0.35 * v) continue;
    let level = 0;
    let nb = 0;
    for (let b = 0; b < BANDS; b++) if (bandHz[b] >= lo && bandHz[b] < hi) { level += perc[f * BANDS + b] / bandHz[b]; nb++; }
    hits.push({ f, strength: v, level: nb ? level / nb : 0 });
  }
  const peaks = hits.map((h) => h.strength).sort((a, b) => a - b);
  const top = peaks[Math.floor(peaks.length * 0.9)] || 1;
  for (const h of hits) h.strength = Math.min(1, h.strength / top);
  return hits;
};

/* a smoothed impulse train of hits, for autocorrelation */
const train = (hits: Hit[], frames: number) => {
  const env = new Float32Array(frames);
  for (const h of hits) {
    for (let d = -2; d <= 2; d++) {
      const j = h.f + d;
      if (j >= 0 && j < frames) env[j] = Math.max(env[j], h.strength * Math.exp(-(d * d) / 2));
    }
  }
  return env;
};

const autocorr = (env: Float32Array, from: number, to: number, minLag: number, maxLag: number) => {
  let mean = 0;
  for (let i = from; i < to; i++) mean += env[i];
  mean /= Math.max(1, to - from);
  let ac0 = 0;
  for (let i = from; i < to; i++) ac0 += (env[i] - mean) ** 2;
  const ac = new Float32Array(maxLag + 2);
  if (ac0 <= 1e-9) return { ac, ac0: 0 };
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = from; i + lag < to; i++) s += (env[i] - mean) * (env[i + lag] - mean);
    ac[lag] = s / ac0;
  }
  return { ac, ac0 };
};

export const analyseRhythm = (mono: Float32Array, sr: number, priorBpm: number | null): Rhythm => {
  const empty: Rhythm = { times: [], strengths: [], kinds: [], downbeats: [], activity: new Float32Array(0), activityHop: ACT_HOP_S };
  const { spec, frames, fps, offset, bandHz } = bandSpectrogram(mono, sr);
  if (frames < fps * 3) return empty;
  const perc = percussive(spec, frames);
  let total = 0;
  for (let i = 0; i < spec.length; i++) total += spec[i];
  const floor = (total / frames) * 3e-3;
  const hits = GROUPS.map((g) => groupHits(perc, frames, bandHz, g.lo, g.hi, floor));
  const trains = hits.map((h) => train(h, frames));

  // 4. activity and which groups carry the rhythm, per window
  const minLag = Math.round(0.25 * fps);
  const maxLag = Math.round(1.5 * fps);
  const actWin = Math.round(ACT_WIN_S * fps);
  const actHop = Math.round(ACT_HOP_S * fps);
  const nAct = Math.ceil(frames / actHop);
  const activity = new Float32Array(nAct);
  const weights: Float32Array[] = GROUPS.map(() => new Float32Array(nAct));
  for (let w = 0; w < nAct; w++) {
    const c = w * actHop;
    const from = Math.max(0, c - (actWin >> 1));
    const to = Math.min(frames, c + (actWin >> 1));
    let best = 0;
    const scores = GROUPS.map((_, g) => {
      const { ac, ac0 } = autocorr(trains[g], from, to, minLag, maxLag);
      if (!ac0) return 0;
      let per = 0;
      for (let lag = minLag; lag <= maxLag; lag++) per = Math.max(per, ac[lag]);
      const count = hits[g].filter((h) => h.f >= from && h.f < to).length;
      const density = Math.min(1, count / ((to - from) / fps) / 1.2);
      return Math.max(0, per) * density;
    });
    for (const sc of scores) best = Math.max(best, sc);
    activity[w] = Math.min(1, best * 1.6);
    GROUPS.forEach((g, gi) => { weights[gi][w] = best > 0 && scores[gi] >= 0.5 * best ? g.prior * (scores[gi] / best) : 0; });
  }
  const actAt = (f: number) => activity[Math.min(nAct - 1, Math.round(f / actHop))];
  const weightAt = (g: number, f: number) => weights[g][Math.min(nAct - 1, Math.round(f / actHop))];

  // combined envelope of the groups that carry the rhythm
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let g = 0; g < GROUPS.length; g++) s += weightAt(g, f) * trains[g][f];
    env[f] = s;
  }

  // 5. tempo per window, with a prior that resolves half/double time
  let prior = priorBpm ? 60 / priorBpm : 0.5;
  while (prior < MIN_PERIOD_S) prior *= 2;
  while (prior > MAX_PERIOD_S) prior /= 2;
  const width = priorBpm ? 0.35 : 0.9;
  const tWin = Math.round(TEMPO_WIN_S * fps);
  const tHop = Math.round(TEMPO_HOP_S * fps);
  const nT = Math.max(1, Math.ceil(frames / tHop));
  const periods = new Float32Array(nT);
  const pMin = Math.round(MIN_PERIOD_S * fps);
  const pMax = Math.round(MAX_PERIOD_S * fps);
  for (let w = 0; w < nT; w++) {
    const c = w * tHop;
    const { ac, ac0 } = autocorr(env, Math.max(0, c - (tWin >> 1)), Math.min(frames, c + (tWin >> 1)), pMin, pMax);
    if (!ac0) { periods[w] = NaN; continue; }
    let bestLag = 0;
    let bestScore = -Infinity;
    for (let lag = pMin; lag <= pMax; lag++) {
      const oct = Math.log2(lag / fps / prior);
      const sc = ac[lag] * Math.exp(-0.5 * (oct / width) ** 2);
      if (sc > bestScore) { bestScore = sc; bestLag = lag; }
    }
    periods[w] = bestLag;
  }
  // fill silent windows from neighbours, then smooth out single-window outliers
  const known = Array.from(periods).filter((p) => !Number.isNaN(p));
  if (!known.length) return { ...empty, activity, activityHop: ACT_HOP_S };
  const fallback = median(known);
  for (let w = 0; w < nT; w++) if (Number.isNaN(periods[w])) periods[w] = fallback;
  const smooth = Float32Array.from(periods, (_, w) => median([periods[Math.max(0, w - 1)], periods[w], periods[Math.min(nT - 1, w + 1)]]));
  const periodAt = (f: number) => smooth[Math.min(nT - 1, Math.round(f / tHop))];

  // dynamic programming with a locally varying period
  const score = new Float32Array(frames);
  const back = new Int32Array(frames).fill(-1);
  for (let t = 0; t < frames; t++) {
    const P = periodAt(t);
    let best = 0;
    let arg = -1;
    for (let tau = Math.max(0, t - Math.round(2 * P)); tau <= t - Math.round(P / 2); tau++) {
      const pen = Math.log((t - tau) / P);
      const v = score[tau] - TIGHTNESS * pen * pen;
      if (arg < 0 || v > best) { best = v; arg = tau; }
    }
    score[t] = env[t] + (arg >= 0 ? best : 0);
    back[t] = arg;
  }
  let end = frames - 1;
  for (let t = Math.max(0, frames - Math.round(periodAt(frames - 1))); t < frames; t++) if (score[t] > score[end]) end = t;
  const path: number[] = [];
  for (let t = end; t >= 0; t = back[t]) path.push(t);
  path.reverse();

  // 6. keep beats that land on a real hit while the rhythm is active
  const snap = Math.round(SNAP_S * fps);
  type Beat = { f: number; strength: number; kind: HitKind; low: number };
  const beats: Beat[] = [];
  for (const f of path) {
    if (actAt(f) < ACTIVE) continue;
    let best: { f: number; s: number; g: number } | null = null;
    let kind = -1;
    let kindLevel = 0;
    let low = 0;
    for (let g = 0; g < GROUPS.length; g++) {
      if (weightAt(g, f) <= 0) continue;
      for (const h of hits[g]) {
        if (h.f < f - snap) continue;
        if (h.f > f + snap) break;
        const s = h.strength * GROUPS[g].prior;
        if (g === 0) low = Math.max(low, h.strength);
        if (!best || s > best.s) best = { f: h.f, s, g };
        if (h.level * GROUPS[g].prior > kindLevel) { kindLevel = h.level * GROUPS[g].prior; kind = g; }
      }
    }
    if (!best) continue;
    beats.push({ f: best.f, strength: Math.min(1, (best.s / GROUPS[best.g].prior) * (0.5 + 0.5 * actAt(f))), kind: GROUPS[kind].kind, low });
  }

  // 7. bars: in each run of beats, the phase (of 4) where the low end hits hardest is beat one
  const downbeats = new Array<boolean>(beats.length).fill(false);
  let runStart = 0;
  for (let i = 1; i <= beats.length; i++) {
    const gap = i < beats.length ? beats[i].f - beats[i - 1].f : Infinity;
    if (gap < 2.5 * periodAt(beats[i - 1].f)) continue;
    const sums = [0, 0, 0, 0];
    for (let k = runStart; k < i; k++) sums[(k - runStart) % 4] += beats[k].low;
    const phase = sums.indexOf(Math.max(...sums));
    if (sums[phase] > 0) for (let k = runStart + phase; k < i; k += 4) downbeats[k] = true;
    runStart = i;
  }

  return {
    times: beats.map((b) => b.f / fps + offset),
    strengths: beats.map((b) => b.strength),
    kinds: beats.map((b) => b.kind),
    downbeats,
    activity,
    activityHop: ACT_HOP_S,
  };
};

/** Rhythm activity (0…1) at `t` seconds. */
export const activityAt = (r: Pick<Rhythm, 'activity' | 'activityHop'>, t: number) => {
  if (!r.activity.length) return 0;
  return r.activity[Math.max(0, Math.min(r.activity.length - 1, Math.round(t / r.activityHop)))];
};

/** Rings to draw: beats thinned so no two start closer than `minGap`, decided once per track
    (so the choice never flickers while playing). `n` picks the ring shape: 0 = first beat of a bar. */
export type RingPlan = { times: number[]; amps: number[]; ns: number[] };

const KIND_AMP: Record<HitKind, number> = { low: 1, mid: 0.88, high: 0.72 };

export const planRings = (r: Rhythm, minGap: number): RingPlan => {
  const plan: RingPlan = { times: [], amps: [], ns: [] };
  const down: boolean[] = [];
  let other = 0;
  for (let i = 0; i < r.times.length; i++) {
    const last = plan.times.length - 1;
    if (last >= 0 && r.times[i] - plan.times[last] < minGap) {
      // too close: a bar's first beat wins over whatever came just before it
      if (!r.downbeats[i] || down[last]) continue;
      plan.times.pop(); plan.amps.pop(); plan.ns.pop(); down.pop();
    }
    const amp = (0.55 + 0.45 * r.strengths[i]) * KIND_AMP[r.kinds[i]] * (r.downbeats[i] ? 1.1 : 1);
    plan.times.push(r.times[i]);
    plan.amps.push(Math.min(1, amp));
    plan.ns.push(r.downbeats[i] ? 0 : 1 + (other++ % 3));
    down.push(r.downbeats[i]);
  }
  return plan;
};

/** Rings alive at `t`: planned beats in [max(t − life, from), t]. */
export const ringsFromPlan = (plan: RingPlan, t: number, life: number, from = -Infinity) => {
  const { times } = plan;
  let lo = 0;
  let hi = times.length;
  const start = Math.max(t - life, from);
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < start) lo = mid + 1;
    else hi = mid;
  }
  const out: { t: number; amp: number; n: number }[] = [];
  for (let i = lo; i < times.length && times[i] <= t; i++) out.push({ t: times[i], amp: plan.amps[i], n: plan.ns[i] });
  return out;
};
