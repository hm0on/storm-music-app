/* The real Engine: two <audio> elements (current + preloaded next) fed by the local stream
   server, with optional Web Audio gain for loudness normalisation. Only the current element's
   events reach the app, so a late error or end from a previous track is ignored. */
import type { Engine, EngineEvent } from './ports';
import type { Quality } from './store';
import type { Track } from './types';

const BASE_CODECS = ['aac-mp4', 'aac', 'he-aac-mp4', 'he-aac', 'mp3'];
const TARGET_LUFS = -14;

export const streamUrl = (base: string, t: Track, quality: Quality, canFlac: boolean) => {
  const codecs = canFlac ? ['flac-mp4', ...BASE_CODECS] : BASE_CODECS;
  return `${base}/${encodeURIComponent(t.id)}?quality=${quality}&codecs=${codecs.join(',')}`;
};

/* Turns loud masters down to the target loudness; never boosts quiet ones. */
export const normalizationGain = (lufs: number | null) => (lufs === null ? 1 : Math.min(1, 10 ** ((TARGET_LUFS - lufs) / 20)));

const RAMP_SECONDS = 0.03;

/* Slider position → amplitude. Hearing is logarithmic, so a linear slider is "loud" almost all
   the way down; a cubic curve makes equal slider steps sound like equal loudness steps. */
export const perceivedGain = (v: number) => Math.min(1, Math.max(0, v)) ** 3;

/* Glide a gain to its new level over a few ms; jumping the value is audible as a click. */
export const rampGain = (param: AudioParam, level: number, now: number) => {
  param.cancelScheduledValues(now);
  param.setTargetAtTime(level, now, RAMP_SECONDS / 3);
};

type Options = {
  base: Promise<string>;
  quality: () => Quality;
  makeAudio?: () => HTMLAudioElement;
  useWebAudio?: boolean;
};

type Slot = { el: HTMLAudioElement; track: Track | null; gain: GainNode | null };

export const createAudioEngine = ({ base, quality, makeAudio = () => new Audio(), useWebAudio = true }: Options): Engine => {
  const handlers = new Map<EngineEvent, Set<(arg?: unknown) => void>>();
  const emit = (ev: EngineEvent, arg?: unknown) => handlers.get(ev)?.forEach((cb) => cb(arg));
  let ctx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let volume = 1;
  let muted = false;
  let wantPlay = false;

  const slot = (): Slot => {
    const el = makeAudio();
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    const s: Slot = { el, track: null, gain: null };
    if (useWebAudio && typeof AudioContext !== 'undefined') {
      ctx ??= new AudioContext();
      if (!analyser) {
        analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.15;
      }
      s.gain = ctx.createGain();
      const src = ctx.createMediaElementSource(el);
      src.connect(s.gain).connect(ctx.destination);
      // tapped before the volume, so the ripple reacts the same at any volume
      src.connect(analyser);
    }
    el.addEventListener('timeupdate', () => { if (s === cur) emit('time', el.currentTime); });
    el.addEventListener('ended', () => { if (s === cur) emit('ended'); });
    el.addEventListener('error', () => { if (s === cur && s.track) emit('error'); });
    el.addEventListener('playing', () => { if (s === cur) emit('playing'); });
    el.addEventListener('pause', () => { if (s === cur) emit('paused'); });
    return s;
  };

  let cur = slot();
  let next = slot();
  const canFlac = () => cur.el.canPlayType('audio/mp4; codecs="flac"') !== '';

  const applyVolume = () => {
    for (const s of [cur, next]) {
      const level = s === cur && !muted ? perceivedGain(volume) * normalizationGain(s.track?.loudnessLufs ?? null) : 0;
      if (s.gain && ctx) {
        s.el.volume = 1;
        rampGain(s.gain.gain, level, ctx.currentTime);
      } else {
        s.el.volume = level;
      }
    }
  };

  const point = async (s: Slot, t: Track) => {
    s.track = t;
    const url = streamUrl(await base, t, quality(), canFlac());
    if (s.track !== t) return;
    s.el.src = url;
    if (s === cur && wantPlay) startPlayback();
  };

  /* The webview may refuse to start without a user gesture: report that as paused, so the
     play button never claims to be playing in silence. */
  const startPlayback = () => {
    void ctx?.resume();
    cur.el.play()?.catch((e: unknown) => {
      if ((e as DOMException | null)?.name === 'NotAllowedError') {
        wantPlay = false;
        emit('paused');
      }
    });
  };

  return {
    load(t) {
      // always switch elements, so anything the old one still reports is ignored
      if (next.track?.id !== t.id) void point(next, t);
      [cur, next] = [next, cur];
      next.el.pause();
      next.track = null;
      next.el.removeAttribute('src');
      next.el.load();
      cur.el.currentTime = 0;
      applyVolume();
      if (wantPlay) this.play();
    },
    play() {
      wantPlay = true;
      if (cur.el.src) startPlayback();
    },
    pause() {
      wantPlay = false;
      cur.el.pause();
    },
    seek(sec) { cur.el.currentTime = sec; },
    setVolume(v, m) {
      volume = v;
      muted = m;
      applyVolume();
    },
    preload(t) {
      if (!t) {
        next.track = null;
        return;
      }
      if (next.track?.id !== t.id) void point(next, t);
    },
    currentTime: () => cur.el.currentTime,
    analyser: () => analyser,
    analysisUrl: async (t) => streamUrl(await base, t, 'nq', false),
    on(ev, cb) {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev)!.add(cb);
      return () => { handlers.get(ev)?.delete(cb); };
    },
  };
};
