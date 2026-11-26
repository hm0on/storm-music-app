/* Web Worker: decoded PCM in, the track's rhythm out. Keeps the heavy analysis off the UI thread. */
import { analyseRhythm } from './rhythm';

// enough bandwidth (up to ~11 kHz) to hear hi-hats, not just the kick
const TARGET_RATE = 22050;

type Request = { id: number; channels: Float32Array[]; sampleRate: number; priorBpm: number | null };

self.onmessage = (e: MessageEvent<Request>) => {
  const { id, channels, sampleRate, priorBpm } = e.data;
  // downmix and decimate (averaging doubles as a crude low-pass)
  const factor = Math.max(1, Math.floor(sampleRate / TARGET_RATE));
  const length = Math.floor(channels[0].length / factor);
  const mono = new Float32Array(length);
  const scale = 1 / (factor * channels.length);
  for (const ch of channels) {
    for (let i = 0, j = 0; i < length; i++) {
      let s = 0;
      for (let k = 0; k < factor; k++) s += ch[j++];
      mono[i] += s * scale;
    }
  }
  const rhythm = analyseRhythm(mono, sampleRate / factor, priorBpm);
  (self as unknown as Worker).postMessage({ id, rhythm }, [rhythm.activity.buffer]);
};
