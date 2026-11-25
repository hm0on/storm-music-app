/* Kick detection on the live spectrum: spectral flux in the bass band against an adaptive
   threshold (recent mean + k·std). Feed it one analyser frame per animation frame. */

export type Beat = { time: number; strength: number };

const BAND_HZ: [number, number] = [40, 160];
const WINDOW_S = 1.5; // history the threshold adapts over
const K = 1.6; // how far above the recent flux a hit must be
const MIN_GAP_S = 0.28; // refractory period: at most ~214 hits per minute
const MIN_FLUX = 4; // ignore tiny wiggles on near-silent passages
const MIN_RISE = 0.15; // a hit must lift the bass by at least 15 % of its recent level

export class BeatDetector {
  private prev: number | null = null;
  private history: { t: number; flux: number; energy: number }[] = [];
  private lastBeat = -Infinity;

  reset() {
    this.prev = null;
    this.history = [];
    this.lastBeat = -Infinity;
  }

  /** `bins`: byte magnitudes (AnalyserNode.getByteFrequencyData); `binHz`: sampleRate / fftSize. */
  push(bins: Uint8Array, time: number, binHz: number): Beat | null {
    const lo = Math.max(1, Math.floor(BAND_HZ[0] / binHz));
    const hi = Math.min(bins.length - 1, Math.ceil(BAND_HZ[1] / binHz));
    let energy = 0;
    for (let i = lo; i <= hi; i++) energy += bins[i];
    energy /= hi - lo + 1;

    const flux = this.prev === null ? 0 : Math.max(0, energy - this.prev);
    this.prev = energy;

    while (this.history.length && time - this.history[0].t > WINDOW_S) this.history.shift();
    const n = this.history.length;
    let mean = 0;
    let level = 0;
    for (const h of this.history) {
      mean += h.flux;
      level += h.energy;
    }
    mean = n ? mean / n : 0;
    level = n ? level / n : energy;
    let variance = 0;
    for (const h of this.history) variance += (h.flux - mean) ** 2;
    const std = n ? Math.sqrt(variance / n) : 0;
    this.history.push({ t: time, flux, energy });

    // wait for a little history before trusting the threshold
    if (n < 20) return null;
    const threshold = mean + K * std;
    if (flux < Math.max(MIN_FLUX, MIN_RISE * level) || flux <= threshold || time - this.lastBeat < MIN_GAP_S) return null;
    this.lastBeat = time;
    // relative to the track's own bass level, so loud and quiet masters read alike
    return { time, strength: Math.min(1, 0.45 + 0.35 * (flux / (level + 1))) };
  }
}
