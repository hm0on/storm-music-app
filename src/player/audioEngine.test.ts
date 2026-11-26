// @vitest-environment jsdom
import { describe, expect, test, vi } from 'vitest';
import { createAudioEngine, normalizationGain, perceivedGain, rampGain, streamUrl } from './audioEngine';
import type { Track } from './types';

const tr = (id: string, loudnessLufs: number | null = null): Track => ({
  id, albumId: null, title: id, artists: ['a'], artistIds: ['1'], durationMs: 1000, coverUrl: null, accentColor: null, params: null, loudnessLufs, liked: false,
});

/* A stand-in <audio>: records src, lets tests fire media events. */
class FakeAudio extends EventTarget {
  src = '';
  currentTime = 0;
  volume = 1;
  paused = true;
  preload = '';
  crossOrigin: string | null = null;
  flac = '';
  canPlayType(type: string) { return type.includes('flac') ? this.flac : 'probably'; }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() {}
  removeAttribute(name: string) { if (name === 'src') this.src = ''; }
  fire(type: string) { this.dispatchEvent(new Event(type)); }
}

const engineWith = (flac = '') => {
  const made: FakeAudio[] = [];
  const engine = createAudioEngine({
    base: Promise.resolve('http://127.0.0.1:9100/stream/s'),
    quality: () => 'lossless',
    makeAudio: () => { const a = new FakeAudio(); a.flac = flac; made.push(a); return a as unknown as HTMLAudioElement; },
    useWebAudio: false,
  });
  return { engine, made };
};

describe('stream url', () => {
  test('leaves out flac-mp4 when the webview cannot play it', () => {
    const url = streamUrl('http://h/stream/s', tr('7'), 'lossless', false);
    expect(url).toBe('http://h/stream/s/7?quality=lossless&codecs=aac-mp4,aac,he-aac-mp4,he-aac,mp3');
  });

  test('asks for flac-mp4 first when it can', () => {
    expect(streamUrl('http://h/stream/s', tr('7'), 'lossless', true)).toContain('codecs=flac-mp4,aac-mp4');
  });
});

describe('normalisation', () => {
  test('loud tracks are turned down towards -14 LUFS', () => expect(normalizationGain(-8)).toBeCloseTo(0.501, 3));
  test('unknown loudness keeps full volume', () => expect(normalizationGain(null)).toBe(1));
  test('quiet tracks are never boosted', () => expect(normalizationGain(-20)).toBe(1));
});

describe('engine', () => {
  test('uses the flac check of the webview', async () => {
    const { engine, made } = engineWith('maybe');
    engine.load(tr('1'));
    await vi.waitFor(() => expect(made.find((a) => a.src.includes('/1?'))?.src).toContain('codecs=flac-mp4'));
  });

  test('a late error from the previous track is ignored', async () => {
    const { engine, made } = engineWith();
    const errors = vi.fn();
    engine.on('error', errors);
    engine.load(tr('A'));
    await vi.waitFor(() => expect(made.some((a) => a.src.includes('/A?'))).toBe(true));
    const a = made.find((x) => x.src.includes('/A?'))!;
    engine.load(tr('B'));
    await vi.waitFor(() => expect(made.some((x) => x.src.includes('/B?'))).toBe(true));
    a.fire('error');
    expect(errors).not.toHaveBeenCalled();
    made.find((x) => x.src.includes('/B?'))!.fire('error');
    expect(errors).toHaveBeenCalledTimes(1);
  });

  test('volume applies the track normalisation and mute', async () => {
    const { engine, made } = engineWith();
    engine.load(tr('L', -8));
    engine.setVolume(0.8, false);
    await vi.waitFor(() => expect(made.some((a) => a.src.includes('/L?'))).toBe(true));
    const el = made.find((a) => a.src.includes('/L?'))!;
    expect(el.volume).toBeCloseTo(perceivedGain(0.8) * 0.501, 3);
    engine.setVolume(0.8, true);
    expect(el.volume).toBe(0);
  });

  test('a preloaded track is reused instead of fetched again', async () => {
    const { engine, made } = engineWith();
    engine.load(tr('1'));
    engine.preload(tr('2'));
    await vi.waitFor(() => expect(made.some((a) => a.src.includes('/2?'))).toBe(true));
    const pre = made.find((a) => a.src.includes('/2?'))!;
    engine.load(tr('2'));
    await vi.waitFor(() => expect(engine.currentTime()).toBe(pre.currentTime));
    const time = vi.fn();
    engine.on('time', time);
    pre.currentTime = 3;
    pre.fire('timeupdate');
    expect(time).toHaveBeenCalledWith(3);
  });
});

describe('gain ramp', () => {
  test('volume changes glide instead of jumping (no clicks)', () => {
    const param = { value: 1, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() };
    rampGain(param as unknown as AudioParam, 0.3, 12);
    expect(param.cancelScheduledValues).toHaveBeenCalledWith(12);
    expect(param.setTargetAtTime).toHaveBeenCalledWith(0.3, 12, expect.any(Number));
    expect(param.value).toBe(1);
  });
});

describe('blocked autoplay', () => {
  test('a rejected play() is reported as paused', async () => {
    const { engine, made } = engineWith();
    made.forEach((a) => { a.play = () => Promise.reject(new DOMException('blocked', 'NotAllowedError')); });
    const paused = vi.fn();
    engine.on('paused', paused);
    engine.load(tr('1'));
    engine.play();
    await vi.waitFor(() => expect(paused).toHaveBeenCalled());
  });
});

test('without Web Audio there is no analyser, so the ripple keeps its steady clock', () => {
  expect(engineWith().engine.analyser?.()).toBeNull();
});

describe('volume slider', () => {
  test('follows hearing: the low end is really quiet, the top is full', () => {
    expect(perceivedGain(0)).toBe(0);
    expect(perceivedGain(1)).toBe(1);
    expect(perceivedGain(0.1)).toBeLessThan(0.01); // below -40 dB
    expect(perceivedGain(0.5)).toBeLessThan(0.2); // about -18 dB, sounds like "half"
  });

  test('rises steadily', () => {
    for (let v = 0.05; v <= 1; v += 0.05) expect(perceivedGain(v)).toBeGreaterThan(perceivedGain(v - 0.05));
  });
});

describe('soft transitions', () => {
  const started = async (engine: ReturnType<typeof engineWith>['engine'], made: FakeAudio[], id: string) => {
    engine.load(tr(id));
    engine.play();
    await vi.waitFor(() => expect(made.some((a) => a.src.includes(`/${id}?`))).toBe(true));
    return made.find((a) => a.src.includes(`/${id}?`))!;
  };

  test('pause fades out first and stops only at the end of the fade', async () => {
    const { engine, made } = engineWith();
    const el = await started(engine, made, 'A');
    engine.setVolume(1, false);
    vi.useFakeTimers();
    engine.pause();
    expect(el.paused).toBe(false);
    vi.advanceTimersByTime(90);
    expect(el.volume).toBeGreaterThan(0);
    expect(el.volume).toBeLessThan(1);
    vi.advanceTimersByTime(200);
    expect(el.paused).toBe(true);
    vi.useRealTimers();
  });

  test('play during the fade-out cancels the stop', async () => {
    const { engine, made } = engineWith();
    const el = await started(engine, made, 'A');
    engine.setVolume(1, false);
    vi.useFakeTimers();
    engine.pause();
    vi.advanceTimersByTime(50);
    engine.play();
    vi.advanceTimersByTime(400);
    expect(el.paused).toBe(false);
    expect(el.volume).toBeCloseTo(1);
    vi.useRealTimers();
  });

  test('play fades in from silence', async () => {
    const { engine, made } = engineWith();
    engine.setVolume(1, false);
    const el = await started(engine, made, 'A');
    engine.pause();
    await new Promise((r) => setTimeout(r, 250));
    vi.useFakeTimers();
    engine.play();
    expect(el.volume).toBeLessThan(0.2);
    vi.advanceTimersByTime(300);
    expect(el.volume).toBeCloseTo(1);
    vi.useRealTimers();
  });

  test('switching tracks lets the old one fade out instead of cutting it', async () => {
    const { engine, made } = engineWith();
    engine.setVolume(1, false);
    const a = await started(engine, made, 'A');
    vi.useFakeTimers();
    engine.load(tr('B'));
    expect(a.paused).toBe(false);
    vi.advanceTimersByTime(300);
    expect(a.paused).toBe(true);
    vi.useRealTimers();
  });
});

describe('DJ crossfade', () => {
  test('the new track starts at the given point and the old one fades for the given time', async () => {
    const { engine, made } = engineWith();
    engine.setVolume(1, false);
    engine.load(tr('A'));
    engine.play();
    await vi.waitFor(() => expect(made.some((a) => a.src.includes('/A?'))).toBe(true));
    const a = made.find((x) => x.src.includes('/A?'))!;
    engine.load(tr('B'), { crossfade: 2, startAt: 1.5 });
    await vi.waitFor(() => expect(made.some((x) => x.src.includes('/B?'))).toBe(true));
    const b = made.find((x) => x.src.includes('/B?'))!;
    await vi.waitFor(() => expect(b.currentTime).toBe(1.5));
    await new Promise((r) => setTimeout(r, 400));
    expect(a.paused).toBe(false); // still fading after 0.4 s of a 2 s mix
  });
});
