/* Downloads a light copy of a track, decodes it and asks the worker for its beat grid.
   Results are cached per track, so going back to a song is instant. */
import type { Grid } from '../visual/beatGrid';

const CACHE_SIZE = 30;

export type BeatAnalyzer = {
  analyze(trackId: string, url: string, priorBpm: number | null): Promise<Grid>;
  dispose(): void;
};

export const createBeatAnalyzer = (): BeatAnalyzer => {
  const worker = new Worker(new URL('../visual/beatWorker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<number, (g: Grid) => void>();
  const cache = new Map<string, Promise<Grid>>();
  let seq = 0;
  worker.onmessage = (e: MessageEvent<{ id: number; grid: Grid }>) => {
    pending.get(e.data.id)?.(e.data.grid);
    pending.delete(e.data.id);
  };

  const run = async (url: string, priorBpm: number | null): Promise<Grid> => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`analysis fetch ${res.status}`);
    const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await res.arrayBuffer());
    const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i).slice());
    const id = ++seq;
    return new Promise<Grid>((resolve) => {
      pending.set(id, resolve);
      worker.postMessage({ id, channels, sampleRate: audio.sampleRate, priorBpm }, channels.map((c) => c.buffer));
    });
  };

  return {
    analyze(trackId, url, priorBpm) {
      const hit = cache.get(trackId);
      if (hit) return hit;
      const job = run(url, priorBpm);
      job.catch(() => cache.delete(trackId)); // let a failed track try again later
      cache.set(trackId, job);
      if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
      return job;
    },
    dispose() {
      worker.terminate();
    },
  };
};
