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
/* Soft edges: long enough to lose the click, short enough that pause still feels instant. */
export const FADE_OUT_S = 0.18;
export const FADE_IN_S = 0.12;
export const TRACK_FADE_S = 0.12;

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

type Slot = {
  el: HTMLAudioElement;
  track: Track | null;
  gain: GainNode | null;
  /** Bumped whenever the slot gets a new source, so a stale fade timer leaves it alone. */
  gen: number;
  /** Pending stop at the end of a fade-out. */
  stop: ReturnType<typeof setTimeout> | null;
  /** Volume stepping when there is no Web Audio. */
  stepper: ReturnType<typeof setInterval> | null;
  /** Where playback should begin once the source is attached (seconds). */
  start: number;
};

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
    const s: Slot = { el, track: null, gain: null, gen: 0, stop: null, stepper: null, start: 0 };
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

  const levelFor = (s: Slot) => (muted ? 0 : perceivedGain(volume) * normalizationGain(s.track?.loudnessLufs ?? null));

  /* Move a slot's loudness to `level` over `seconds` (0 = at once). */
  const setLevel = (s: Slot, level: number, seconds: number) => {
    if (s.stepper) {
      clearInterval(s.stepper);
      s.stepper = null;
    }
    if (s.gain && ctx) {
      s.el.volume = 1;
      const p = s.gain.gain;
      const now = ctx.currentTime;
      if (seconds <= 0) {
        p.cancelScheduledValues(now);
        p.setValueAtTime(level, now);
      } else if (seconds <= RAMP_SECONDS) {
        rampGain(p, level, now);
      } else {
        p.cancelScheduledValues(now);
        p.setValueAtTime(p.value, now);
        p.linearRampToValueAtTime(level, now + seconds);
      }
      return;
    }
    if (seconds <= RAMP_SECONDS) {
      s.el.volume = level;
      return;
    }
    const from = s.el.volume;
    const start = Date.now();
    s.stepper = setInterval(() => {
      const k = Math.min(1, (Date.now() - start) / (seconds * 1000));
      s.el.volume = from + (level - from) * k;
      if (k >= 1 && s.stepper) {
        clearInterval(s.stepper);
        s.stepper = null;
      }
    }, 10);
  };

  const cancelStop = (s: Slot) => {
    if (s.stop) clearTimeout(s.stop);
    s.stop = null;
  };

  const fadingOut = (s: Slot) => s.stop !== null;

  const applyVolume = () => {
    if (!fadingOut(cur)) setLevel(cur, levelFor(cur), RAMP_SECONDS);
  };

  let pendingPreload: Track | null | undefined;
  let nextFadeIn = FADE_IN_S;

  const point = async (s: Slot, t: Track) => {
    s.track = t;
    s.gen++;
    s.start = 0;
    const url = streamUrl(await base, t, quality(), canFlac());
    if (s.track !== t) return;
    s.el.src = url;
    // a new source rewinds to 0: apply the start asked for before it was attached
    if (s.start) s.el.currentTime = s.start;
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

  /* Silence a slot that is no longer current: pause it and drop its source. */
  const retire = (s: Slot) => {
    cancelStop(s);
    s.el.pause();
    s.track = null;
    s.gen++;
    s.el.removeAttribute('src');
    s.el.load();
    if (pendingPreload !== undefined && s === next) {
      const t = pendingPreload;
      pendingPreload = undefined;
      if (t) void point(next, t);
    }
  };

  return {
    load(t, opts) {
      const mix = opts?.crossfade ?? TRACK_FADE_S;
      // always switch elements, so anything the old one still reports is ignored
      const old = cur;
      if (next.track?.id !== t.id) {
        cancelStop(next);
        void point(next, t);
      }
      [cur, next] = [next, cur];
      cancelStop(cur);
      cur.start = opts?.startAt ?? 0;
      cur.el.currentTime = cur.start;
      setLevel(cur, 0, 0);
      // the old track glides out under the new one instead of being cut
      if (!old.el.paused && old.el.src) {
        const gen = old.gen;
        setLevel(old, 0, mix);
        cancelStop(old);
        old.stop = setTimeout(() => {
          old.stop = null;
          if (old !== cur && old.gen === gen) retire(old);
        }, mix * 1000 + 10);
      } else {
        retire(old);
      }
      nextFadeIn = Math.max(FADE_IN_S, mix);
      if (wantPlay) this.play();
      nextFadeIn = FADE_IN_S;
    },
    play() {
      wantPlay = true;
      const wasStopping = fadingOut(cur);
      cancelStop(cur);
      if (!wasStopping && cur.el.paused) setLevel(cur, 0, 0);
      setLevel(cur, levelFor(cur), nextFadeIn);
      if (cur.el.src && cur.el.paused) startPlayback();
    },
    pause() {
      wantPlay = false;
      const s = cur;
      if (s.el.paused) return;
      setLevel(s, 0, FADE_OUT_S);
      cancelStop(s);
      s.stop = setTimeout(() => {
        s.stop = null;
        if (!wantPlay) s.el.pause();
      }, FADE_OUT_S * 1000 + 10);
    },
    seek(sec) { cur.el.currentTime = sec; },
    setVolume(v, m) {
      volume = v;
      muted = m;
      applyVolume();
    },
    preload(t) {
      // the previous track may still be fading out in that slot: preload once it is done
      if (fadingOut(next)) {
        pendingPreload = t;
        return;
      }
      if (!t) {
        next.track = null;
        return;
      }
      if (next.track?.id !== t.id) void point(next, t);
    },
    currentTime: () => cur.el.currentTime,
    analyser: () => analyser,
    outputLatency: () => (ctx ? (ctx as AudioContext & { outputLatency?: number }).outputLatency || ctx.baseLatency || 0 : 0),
    analysisUrl: async (t) => streamUrl(await base, t, 'nq', false),
    on(ev, cb) {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev)!.add(cb);
      return () => { handlers.get(ev)?.delete(cb); };
    },
  };
};
