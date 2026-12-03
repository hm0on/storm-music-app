/* The artwork loop, ported from prototype/js/app.js: pixel ripple behind everything, palette
   cross-fade from the cover, beat-driven cover pulse, paused "breathing", and the liquid-glass
   lenses that refract the live artwork. Runs outside React state on requestAnimationFrame. */
import { isShown, onShownChange } from './shown';
import { coverRect, getWallDim, getWallpaper, subscribe as subscribeWall, WALL_DIM } from './wallpaper';
import { useEffect, useRef } from 'react';
import type { Engine } from '../player/ports';
import { MediaClock } from '../player/clock';
import { presetFor, realBpm } from '../player/preset';
import { current, upcoming } from '../player/queue';
import type { PlayerState, PlayerStore } from '../player/store';
import type { Track } from '../player/types';
import { createLens, type LensOptions, type LensScene, type LiquidLens } from '../visual/glass';
import { RippleGLField } from '../visual/rippleGL';
import { AMBER, extractHue, hueOfHex, mixPalette, NEUTRAL, oklch, paletteForCover, rgbToOklch, ripplePalette, type Palette } from '../visual/palette';
import { createBeatAnalyzer } from '../player/beatAnalysis';
import { planRings, ringsFromPlan, type RingPlan } from '../visual/rhythm';
import { BeatTracker, spectralFlux } from '../visual/beats';
import { periodicBirths, RippleField, staticTime, type Birth, type RipplePreset } from '../visual/ripple';
import { Dancer, ORANGE, rasterSpiky, SPIKY_FEET, SPIKY_GRID, type BeatInput, type BodyColors, type Pose } from '../visual/mascot';
import { Hopper, type HopLine } from '../visual/hopper';
import { BEACH_SHARE, Sea, SEA_K, SURFACE_AT, surfaceAt, Swimmer, type SeaFrame, type SwimWorld } from '../visual/sea';
import { OceanView } from '../visual/ocean';
import { ShoreSwim } from '../visual/shoreSwim';
import type { NowRefs } from './NowPlaying';

const PALETTE_FADE_MS = 650;
const GAIN = { calm: 0.72, normal: 1, vivid: 1.32 };
const VIEW_GAIN = { now: 1, library: 0, queue: 0, settings: 0, artist: 0, album: 0, playlist: 0 };
const PAUSE_SWAY = 1;
const PAUSE_PERIOD = 3.6;
const RING_GAP_S = 0.4;
const FPS = 30; // pixel art reads the same at 30 fps and the GPU does half the work
const QUIET_FPS = 12; // paused for a while, or on a screen without the visual
const QUIET_AFTER_MS = 2500;
/** The surfboard's deck sits this far above the water, px. */
const BOARD_LIFT = 3;
/** The board's nose rides up off the water, degrees: paddling, riding. */
const NOSE_PADDLE = 7;
const NOSE_RIDE = 13;
/** A pixel surfboard, nose to the right: cream deck, a stripe in the interface colour, a darker
   rail along the bottom and a fin under the tail. */
const BOARD_SVG = '<svg viewBox="0 0 26 7" width="52" height="14" shape-rendering="crispEdges" aria-hidden="true">'
  + '<path class="surfboard__deck" d="M3 1h17v1h3v1h1v1H2V2h1z"/>'
  + '<path class="surfboard__rail" d="M2 4h20v1h-1v1H3V5H2z"/>'
  + '<path class="surfboard__stripe" d="M11 1h1v3h-1zM13 1h1v3h-1z"/>'
  + '<path class="surfboard__fin" d="M4 6h2v1H4z"/></svg>';
/** Spray in the air: pixel droplets. */
type Drop = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number };
const PICK_MS = 380;
const PICK_PX = 8;
const SAMPLE_MS = 10; // rhythm analysis runs at 100 Hz, independent of the frame rate
const FLUX_BAND_HZ: [number, number] = [30, 8000];
const IDLE_PRESET: RipplePreset = { seed: 11, bpm: 84, life: 5, speed: 1.7, reach: 1, thick: [3, 1, 2, 1], amp: [1, 0.55, 0.82, 0.5], segs: [9, 16], gap: 0.3, tail: 9, offbeat: 0 };

export type LensHosts = {
  waveButton: HTMLElement | null;
  wavePanel: HTMLElement | null;
  play: HTMLElement | null;
  volume: HTMLElement | null;
  menu: HTMLElement | null;
  field: HTMLElement | null;
  panel: HTMLElement | null;
  /** Spiky's own canvas for when it leaves the button (not a lens). */
  actor?: HTMLCanvasElement | null;
  /** Its shadow on the line under it. */
  shadow?: HTMLElement | null;
};

type SceneWord = { text: string; x: number; y: number; w: number; h: number; font: string; color: string; spacing: string };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* Palette for a track: dominant hue of its cover, else Yandex's accent colour if it has one. */
const paletteFor = async (track: Track): Promise<Palette> => {
  // no image to look at: Yandex's accent colour if it has one, else neutral white
  const fallback = () => {
    const hc = track.accentColor ? hueOfHex(track.accentColor) : null;
    return hc ? ripplePalette(hc) : NEUTRAL;
  };
  if (!track.coverUrl) return fallback();
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = track.coverUrl;
  try {
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, 32, 32);
    return paletteForCover(extractHue(ctx.getImageData(0, 0, 32, 32)));
  } catch {
    return fallback();
  }
};

const collectText = (node: HTMLElement | null, color: string, out: SceneWord[]) => {
  if (!node) return;
  const cs = getComputedStyle(node);
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const clip = node.getBoundingClientRect(); // one-line titles hide what does not fit
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let tn = walker.nextNode() as Text | null; tn; tn = walker.nextNode() as Text | null) {
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(tn.data))) {
      range.setStart(tn, m.index);
      range.setEnd(tn, m.index + m[0].length);
      const r = range.getBoundingClientRect();
      if (r.width && r.right > clip.left && r.left < clip.right) out.push({ text: m[0], x: r.left, y: r.top + r.height / 2, w: r.width, h: r.height, font, color, spacing: cs.letterSpacing });
    }
  }
};

export const useVisual = ({ store, engine, art, stage, now, hosts, transport, seekDragging }: {
  store: PlayerStore;
  engine: Engine;
  art: React.RefObject<HTMLCanvasElement | null>;
  stage: React.RefObject<HTMLElement | null>;
  now: React.RefObject<NowRefs>;
  hosts: React.RefObject<LensHosts>;
  transport: React.RefObject<HTMLElement | null>;
  seekDragging: React.RefObject<boolean>;
}) => {
  const relayout = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = art.current!;
    // the GPU draws the ripple (and the glass reads it on the GPU); canvas 2D is the fallback
    let gpuField: RippleGLField | null = null;
    try {
      gpuField = new RippleGLField(canvas);
    } catch (err) {
      console.warn('Ripple falls back to canvas 2D:', err);
    }
    const field: RippleGLField | RippleField = gpuField ?? new RippleField(canvas);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const state = () => store.getState();
    const track = () => (state().queue ? current(state().queue!) : null);

    let preset: RipplePreset = IDLE_PRESET;
    let frameDirty = true;
    let lastFrameT = -1;
    let lastCoverScale = 1;
    let sceneText: SceneWord[] = [];
    let raf = 0;
    let alive = true;

    /* ── Shore: the beach from above, drawn into its own canvas next to the ripple's ── */
    const ocean = new OceanView(canvas);

    /* ── the sea (Waves, from the side): crests on the beats, on the wall clock ── */
    const sea = new Sea();
    let seaLayout = { cols: 1, rows: 1, surface: 0, shore: 0 };
    let seaFrame: SeaFrame | null = null;
    const isSea = (st: string) => st === 'waves';
    let seaBeatT = -Infinity; // the last beat that raised a crest (track time)
    const colOf = (px: number) => (px * field.dpr - field.oxd) / field.csd;
    const pxOfCol = (col: number) => (field.oxd + col * field.csd) / field.dpr;
    const pxOfRow = (row: number) => (field.oyd + row * field.csd) / field.dpr;
    const raiseCrests = (vt: number, nowS: number) => {
      const births = field.births ?? periodicBirths(preset, vt);
      if (vt < seaBeatT - 0.5) seaBeatT = vt; // a seek back
      let latest = seaBeatT;
      for (const b of births) {
        if (b.t > vt || b.t <= seaBeatT) continue;
        // only beats that just happened: a seek forward or a resume raises no backlog
        if (state().playing && vt - b.t < 0.3) sea.spawn(nowS - (vt - b.t), b.amp, SEA_K[state().intensity]);
        latest = Math.max(latest, b.t);
      }
      seaBeatT = latest;
    };
    const seaWorld = (): SwimWorld => {
      const f = seaFrame;
      // the app's stage, not the screen: beside the sidebar, inside the window
      const sr = stage.current?.getBoundingClientRect();
      return {
        surfaceY: (x) => pxOfRow(f ? surfaceAt(colOf(x), f) : seaLayout.surface),
        crests: (f?.crests ?? []).map((c) => ({ x: pxOfCol(c.x), half: (c.half * field.csd) / field.dpr, height: (c.height * (1 - c.brk) * field.csd) / field.dpr })),
        left: Math.max(pxOfCol(seaLayout.shore), sr?.left ?? 0),
        right: sr?.right ?? window.innerWidth,
        top: sr?.top ?? 0,
      };
    };

    /* ── palette cross-fade ── */
    const pal = { from: AMBER, to: AMBER, current: AMBER, start: 0 };
    const coverPalette = new Map<string, Palette>();
    const applyAccent = (p: Palette) => {
      const [r3, g3, b3] = p.rgb[3]!;
      const style = document.documentElement.style;
      style.setProperty('--amber', `rgb(${r3} ${g3} ${b3})`);
      style.setProperty('--amber-hot', `rgb(${p.rgb[4]!.join(' ')})`);
      style.setProperty('--amber-soft', `rgb(${r3} ${g3} ${b3} / 0.14)`);
      style.setProperty('--amber-glow', `rgb(${r3} ${g3} ${b3} / 0.4)`);
    };
    const retarget = (to: Palette) => {
      if (to === pal.to) return;
      pal.from = pal.current;
      pal.to = to;
      pal.start = reduced.matches ? performance.now() - PALETTE_FADE_MS : performance.now();
    };
    const targetPalette = () => {
      const t = track();
      if (state().colorMode !== 'cover' || !t) {
        retarget(AMBER);
        return;
      }
      const known = coverPalette.get(t.id);
      if (known) {
        retarget(known);
        return;
      }
      void paletteFor(t).then((p) => {
        coverPalette.set(t.id, p);
        if (alive && track()?.id === t.id && state().colorMode === 'cover') retarget(p);
      });
    };
    const stepPalette = (now: number) => {
      if (pal.current === pal.to) return false;
      const k = clamp((now - pal.start) / PALETTE_FADE_MS, 0, 1);
      const e = k * k * (3 - 2 * k);
      pal.current = k >= 1 ? pal.to : mixPalette(pal.from, pal.to, e);
      field.setPalette(pal.current);
      applyAccent(pal.current);
      return true;
    };

    /* ── layout + text mask ── */
    const updateMask = () => {
      const words: SceneWord[] = [];
      collectText(now.current.title, '#ece6da', words);
      collectText(now.current.artist, 'rgba(236,230,218,0.8)', words);
      sceneText = words;
      paintText();
      const rects = words.map((w) => ({ x: w.x, y: w.y - w.h / 2, w: w.w, h: w.h }));
      const lyrics = document.querySelector('.lyrics')?.getBoundingClientRect();
      if (lyrics) rects.push({ x: lyrics.left + 20, y: lyrics.top + lyrics.height * 0.3, w: lyrics.width - 40, h: lyrics.height * 0.4 });
      field.setMask(state().view === 'now' ? rects : []);
      frameDirty = true;
    };
    let laidOut = '';
    const layout = (force = false) => {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cell = clamp(Math.round(W / 288), 4, 6);
      const cover = now.current.cover;
      let cx = (stage.current?.getBoundingClientRect().left ?? 0) + (stage.current?.clientWidth ?? W) / 2;
      let cy = H * 0.42;
      let core = 0;
      if (cover) {
        cover.style.transform = '';
        lastCoverScale = 1;
        const c = cover.getBoundingClientRect();
        cx = c.left + c.width / 2;
        cy = c.top + c.height / 2;
        core = c.width / 2;
      }
      // nothing moved: the grid stays (rebuilding it every frame made switching tabs stutter on phones)
      const key = `${W}|${H}|${dpr}|${cell}|${Math.round(cx)}|${Math.round(cy)}|${Math.round(core)}`;
      if (key === laidOut && !force) return;
      laidOut = key;
      field.configure({ width: W, height: H, dpr, cell, gap: 1, centerX: cx, centerY: cy, coreRadius: core });
      const sr = stage.current?.getBoundingClientRect();
      const beach = (sr?.left ?? 0) + (sr?.width ?? W) * BEACH_SHARE;
      seaLayout = { cols: field.cols, rows: field.rows, surface: field.rows * SURFACE_AT, shore: (beach * field.dpr - field.oxd) / field.csd };
      updateMask();
    };
    relayout.current = () => layout(true);

    /* ── grain ── */
    const grain = document.createElement('canvas');
    grain.width = grain.height = 160;
    const g = grain.getContext('2d')!;
    const img = g.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = Math.random() < 0.5 ? 9 : 0;
    }
    g.putImageData(img, 0, 0);
    canvas.parentElement?.style.setProperty('--grain', `url(${grain.toDataURL()})`);

    /* ── glass ── */
    // the title painted once into a small canvas; lenses that sit over it show it refracted
    const textCanvas = document.createElement('canvas');
    let textBox = { x: 0, y: 0, w: 0, h: 0, version: 0 };
    const paintText = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!sceneText.length) {
        textBox = { ...textBox, w: 0, h: 0, version: textBox.version + 1 };
        return;
      }
      const x0 = Math.min(...sceneText.map((w) => w.x)) - 4;
      const x1 = Math.max(...sceneText.map((w) => w.x + w.w)) + 4;
      const y0 = Math.min(...sceneText.map((w) => w.y - w.h / 2)) - 4;
      const y1 = Math.max(...sceneText.map((w) => w.y + w.h / 2)) + 4;
      textCanvas.width = Math.max(1, Math.ceil((x1 - x0) * dpr));
      textCanvas.height = Math.max(1, Math.ceil((y1 - y0) * dpr));
      const ctx = textCanvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -y0 * dpr);
      ctx.textBaseline = 'middle';
      for (const w of sceneText) {
        ctx.font = w.font;
        if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = w.spacing === 'normal' ? '0px' : w.spacing;
        ctx.fillStyle = w.color;
        ctx.fillText(w.text, w.x, w.y);
      }
      textBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, version: textBox.version + 1 };
    };
    const sceneFor = (): LensScene | null => {
      if (!gpuField?.lastFrame) return null;
      const cover = now.current.cover;
      const img = now.current.img;
      const coverAlpha = cover ? parseFloat(getComputedStyle(cover).opacity) : 0;
      const metaAlpha = now.current.meta ? parseFloat(getComputedStyle(now.current.meta).opacity) : 0;
      const tr = transport.current;
      const shadeOpacity = tr ? parseFloat(getComputedStyle(tr, '::before').opacity) || 0 : 0;
      const trRect = tr?.getBoundingClientRect();
      return {
        model: gpuField,
        frame: gpuField.lastFrame,
        dpr: gpuField.dpr,
        cover: cover && img && coverAlpha > 0.01
          ? { img, rect: cover.getBoundingClientRect(), alpha: coverAlpha, radius: 18 * (cover.getBoundingClientRect().width / Math.max(1, cover.offsetWidth)) }
          : null,
        text: textBox.w ? { canvas: textCanvas, version: textBox.version, x: textBox.x, y: textBox.y, w: textBox.w, h: textBox.h, alpha: Number.isFinite(metaAlpha) ? metaAlpha : 1 } : null,
        shade: trRect ? { top: trRect.top, bottom: trRect.bottom, opacity: shadeOpacity } : null,
        wall: (() => {
          const w = getWallpaper();
          return w ? { image: w.image, version: w.version, rect: coverRect(w.width, w.height, window.innerWidth, window.innerHeight), dim: WALL_DIM[getWallDim()] } : null;
        })(),
      };
    };
    const lensSpecs: [keyof LensHosts, LensOptions][] = [
      ['play', { bezel: 15, refract: 15, mag: 1.14, blur: 2.6, disperse: 0.18, transportShade: true }],
      ['volume', { bezel: 10, refract: 6, mag: 1.0, blur: 4, preblur: 1.5, disperse: 0.1, light: 0.7, shade: 0.35, transportShade: true }],
      ['menu', { bezel: 10, refract: 6, mag: 1.0, blur: 4, preblur: 1.5, disperse: 0.1, light: 0.75, shade: 0.3 }],
      ['field', { bezel: 12, refract: 7, mag: 1.0, blur: 4, preblur: 1.5, disperse: 0.12, light: 0.75 }],
      ['panel', { bezel: 16, refract: 9, mag: 1.0, blur: 5, preblur: 5, disperse: 0.1, light: 0.6 }],
      ['waveButton', { bezel: 12, refract: 7, mag: 1.0, blur: 4, preblur: 1.5, disperse: 0.12, light: 0.75 }],
      ['wavePanel', { bezel: 16, refract: 9, mag: 1.0, blur: 5, preblur: 5, disperse: 0.1, light: 0.6 }],
    ];
    const lenses = new Map<HTMLElement, LiquidLens>();
    const failed = new WeakSet<HTMLElement>(); // never retry a host whose lens could not be built
    const syncLenses = () => {
      if (!gpuField) return; // the CSS glass stays as the fallback
      for (const [key, opts] of lensSpecs) {
        const host = hosts.current[key];
        if (host && !lenses.has(host) && !failed.has(host)) {
          const lens = createLens(host, opts);
          if (lens) lenses.set(host, lens);
          else failed.add(host);
        }
      }
      for (const [host, lens] of lenses) {
        if (!host.isConnected) {
          lens.destroy();
          lenses.delete(host);
        }
      }
    };

    /* ── beats: a tracker follows the song's rhythm; rings start on its beats ── */
    const tracker = new BeatTracker();
    let spectrum = new Float32Array(0);
    let prevSpectrum = new Float32Array(0);
    let births: Birth[] = [];
    let beatCount = 0;
    const resetBeats = () => {
      births = [];
      tracker.reset();
      prevSpectrum.fill(-100);
    };
    // the whole-track analysis replaces the live tracker as soon as it is ready; a track with
    // no rhythm (or a calm stretch) then simply gets no rings
    const analyzer = engine.analysisUrl && typeof Worker !== 'undefined' ? createBeatAnalyzer() : null;
    let plan: RingPlan | null = null;
    let planFrom = 0; // rings start from beats after this moment (analysis ready, or a seek)
    let lastPlanT = 0;
    const analyse = (t: Track) => engine.analysisUrl!(t).then((url) => analyzer!.analyze(t.id, url, realBpm(t)));
    const requestRhythm = (t: Track | null, next: Track | undefined) => {
      plan = null;
      if (!analyzer || !t || !engine.analysisUrl) return;
      analyse(t)
        .then((r) => {
          if (!alive || track()?.id !== t.id) return;
          plan = planRings(r, RING_GAP_S);
          planFrom = clock.now(performance.now());
          frameDirty = true;
        })
        .catch(() => { /* keep the live tracker */ })
        // the next song is analysed while this one plays, so its rings are there from the first beat
        .finally(() => { if (alive && next) analyse(next).catch(() => {}); });
    };
    const sampleRhythm = () => {
      if (plan) return;
      const an = engine.analyser?.() ?? null;
      if (!an || reduced.matches || !state().playing) return;
      if (spectrum.length !== an.frequencyBinCount) {
        spectrum = new Float32Array(an.frequencyBinCount);
        prevSpectrum = new Float32Array(an.frequencyBinCount).fill(-100);
      }
      an.getFloatFrequencyData(spectrum);
      const binHz = an.context.sampleRate / an.fftSize;
      const lo = Math.max(1, Math.round(FLUX_BAND_HZ[0] / binHz));
      const hi = Math.min(spectrum.length, Math.round(FLUX_BAND_HZ[1] / binHz));
      const flux = spectralFlux(prevSpectrum, spectrum, lo, hi) / (hi - lo);
      prevSpectrum.set(spectrum);
      for (const beat of tracker.push(flux, engine.currentTime())) {
        // a ring per beat, but fast songs get every other one so the waves keep some air
        const last = births[births.length - 1];
        if (!last || beat.time - last.t >= RING_GAP_S) births.push({ t: beat.time, amp: beat.strength, n: beatCount++ });
      }
    };
    let rhythmTimer = 0;
    let lensTimer = 0;
    const stepBeats = (vt: number) => {
      // the whole-track analysis needs no live analyser: without Web Audio (iOS) the rings and
      // Spiky still follow the song's own beats, not a made-up tempo
      if (reduced.matches || (!plan && !engine.analyser?.())) {
        field.births = null;
        return;
      }
      const life = preset.life * (60 / preset.bpm);
      if (plan) {
        if (Math.abs(vt - lastPlanT) > 1) planFrom = vt; // a seek: let rings grow from here
        lastPlanT = vt;
        field.births = ringsFromPlan(plan, vt, life, planFrom);
        return;
      }
      if (births.length && vt - births[0].t > life) births = births.filter((b) => vt - b.t <= life);
      field.births = births;
    };

    /* ── paused breathing ── */
    let lastSway = 0;
    let pausedFor = 0;
    let swayCarry = 0;
    let wasPlaying = state().playing;
    const nextSway = (dt: number) => {
      const playing = state().playing;
      if (playing !== wasPlaying) {
        swayCarry = lastSway;
        pausedFor = 0;
        wasPlaying = playing;
      }
      swayCarry *= Math.exp(-dt / 0.35);
      if (Math.abs(swayCarry) < 1e-4) swayCarry = 0;
      if (playing || seekDragging.current) return swayCarry;
      pausedFor += dt;
      return swayCarry + PAUSE_SWAY * Math.sin((pausedFor / PAUSE_PERIOD) * Math.PI * 2);
    };

    const renderCoverPulse = (vt: number, sway: number) => {
      const cover = now.current.cover;
      if (!cover) return;
      let s = 1;
      if (!reduced.matches) {
        let kick = 0;
        if (state().playing && field.births) {
          const last = field.births[field.births.length - 1];
          if (last && vt >= last.t) kick = last.amp * Math.pow(Math.max(0, 1 - (vt - last.t) / 0.18), 2);
        } else if (state().playing) {
          const beat = 60 / preset.bpm;
          const phase = (vt % beat) / beat;
          kick = Math.pow(Math.max(0, 1 - phase / 0.35), 2);
        }
        s = 1 + 0.02 * kick + 0.008 * sway;
      }
      if (Math.abs(s - lastCoverScale) > 1e-4) {
        cover.style.transform = `scale(${s.toFixed(4)})`;
        lastCoverScale = s;
      }
    };

    /* ── Spiky: dances on the wave button to the same beats as the rings; while lyrics are
       open it drops onto the line being sung and hops along it (see Hopper) ── */
    const dancer = new Dancer();
    let hopper = new Hopper();
    let lastPose = '';
    let wasHome = true;
    // a click on the wave button calls it home; it stays there until the lyrics are reopened
    let recalled = false;
    const onPress = (e: PointerEvent) => {
      if (!wasHome && (e.target as Element | null)?.closest?.('.wave-btn')) recalled = true;
    };
    document.addEventListener('pointerdown', onPress, true);
    // it watches the pointer for a while after it moves
    let pointerX = 0;
    let pointerAt = -Infinity;
    const onPointer = (e: PointerEvent) => { pointerX = e.clientX; pointerAt = performance.now(); };
    document.addEventListener('pointermove', onPointer, { passive: true });
    // its colour: its own orange, or four shades of the interface colour
    let bodyFor: Palette | null = null;
    let body: BodyColors = ORANGE;
    const bodyColors = (): BodyColors => {
      if (state().spikyColor !== 'cover') return ORANGE;
      if (pal.current !== bodyFor) {
        bodyFor = pal.current;
        const [r, g, b] = pal.current.rgb[3] ?? [240, 83, 31];
        const { C, h } = rgbToOklch(r, g, b);
        body = [0.42, 0.56, 0.7, 0.82].map((L) => oklch(L, Math.min(0.2, C * 1.1), h)) as BodyColors;
      }
      return body;
    };
    const painters = new WeakMap<HTMLCanvasElement, { ctx: CanvasRenderingContext2D; img: ImageData }>();
    const paint = (canvas: HTMLCanvasElement, p: Pose, colors: BodyColors) => {
      let pt = painters.get(canvas);
      if (!pt) {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        pt = { ctx, img: ctx.createImageData(SPIKY_GRID.w, SPIKY_GRID.h) };
        painters.set(canvas, pt);
      }
      rasterSpiky(p, pt.img.data, colors);
      pt.ctx.putImageData(pt.img, 0, 0);
    };
    /* ── Spiky at sea (Waves style): press and hold it, let go over the water; it paddles right
       and ducks under the crests; catch it and drop it on its button to bring it home ── */
    const swimmer = new Swimmer();
    let pending: { x: number; y: number; at: number } | null = null; // a press on its button, not yet a pick-up
    let pointer = { x: 0, y: 0 };
    let swallowClick = false;
    let atSea = false;
    const kineticSurface = () => stage.current?.querySelector<HTMLElement>('.storm-kinetic') ?? null;
    const seaOn = () => isSea(field.style) && state().view === 'now' && !reduced.matches && !kineticSurface();
    const waveButton = () => hosts.current.waveButton;
    const overHome = (x: number, y: number) => {
      const r = waveButton()?.getBoundingClientRect();
      return !!r && x >= r.left - 12 && x <= r.right + 12 && y >= r.top - 12 && y <= r.bottom + 12;
    };
    const markDrop = (on: boolean) => {
      const b = waveButton();
      if (!b) return;
      if (!on) delete b.dataset.drop;
      else b.dataset.drop = overHome(pointer.x, pointer.y) ? 'over' : 'on';
    };
    const pickUp = (x: number, y: number) => {
      swimmer.grab(x, y);
      pending = null;
      swallowClick = true; // the button must not open its panel for this press
      document.documentElement.dataset.carrying = '';
      markDrop(true);
    };
    const onSeaDown = (e: PointerEvent) => {
      if (e.button !== 0 || !seaOn()) return;
      pointer = { x: e.clientX, y: e.clientY };
      const target = e.target as Element | null;
      if (swimmer.mode === 'out' && target?.closest?.('.wave-btn')) pending = { x: e.clientX, y: e.clientY, at: performance.now() };
      else if (swimmer.mode !== 'out' && target === hosts.current.actor) {
        e.preventDefault();
        pickUp(e.clientX, e.clientY); // caught in the water
      }
    };
    const onSeaMove = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
      if (pending && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > PICK_PX) pickUp(e.clientX, e.clientY);
      if (swimmer.mode === 'held') {
        swimmer.drag(e.clientX, e.clientY, seaWorld());
        markDrop(true);
      }
    };
    const onSeaUp = (e: PointerEvent) => {
      pending = null;
      if (swimmer.mode !== 'held') return;
      swimmer.release(seaWorld(), overHome(e.clientX, e.clientY));
      delete document.documentElement.dataset.carrying;
      markDrop(false);
    };
    const onSeaClick = (e: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('pointerdown', onSeaDown, true);
    document.addEventListener('pointermove', onSeaMove, { passive: true });
    document.addEventListener('pointerup', onSeaUp, true);
    document.addEventListener('pointercancel', onSeaUp, true);
    document.addEventListener('click', onSeaClick, true);

    /* Spiky out of its button, in the hand or at sea on its surfboard: drawn on the actor canvas,
       the board is a small element under its feet that tilts with the water */
    let board: HTMLDivElement | null = null;
    const boardFor = (actor: HTMLElement) => {
      if (!board) {
        board = document.createElement('div');
        board.className = 'surfboard';
        board.innerHTML = BOARD_SVG;
        actor.parentElement?.insertBefore(board, actor);
      }
      return board;
    };
    /* spray: pixel droplets thrown off the board, falling back into the sea (half-resolution canvas) */
    let sprayCanvas: HTMLCanvasElement | null = null;
    let drops: Drop[] = [];
    let lastStroke = 0;
    const sprayFor = (actor: HTMLElement) => {
      if (!sprayCanvas) {
        sprayCanvas = document.createElement('canvas');
        sprayCanvas.className = 'surf-spray';
        actor.parentElement?.insertBefore(sprayCanvas, actor);
      }
      return sprayCanvas;
    };
    const throwSpray = (x: number, y: number, dir: number, strength: number, both = false) => {
      const n = Math.round(3 + 15 * strength);
      for (let i = 0; i < n && drops.length < 220; i++) {
        const back = both ? (i % 2 ? 1 : -1) : -dir; // off the tail, opposite the way it goes
        const life = 0.35 + Math.random() * 0.45;
        drops.push({
          x: x + back * (10 + Math.random() * 10), y: y - 2 - Math.random() * 3,
          vx: back * (40 + Math.random() * 130) * (0.5 + strength), vy: -(90 + Math.random() * 230) * (0.45 + strength),
          life, max: life, size: Math.random() < 0.3 ? 2 : 1,
        });
      }
    };
    const drawSpray = (dt: number, world: SwimWorld, actor: HTMLElement, sr: { left: number; top: number; width: number; height: number }) => {
      const c = sprayFor(actor);
      const W = Math.ceil(sr.width / 2);
      const H = Math.ceil(sr.height / 2);
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
      }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H);
      if (!drops.length) return;
      const [r, g, b] = pal.current.rgb[4] ?? [255, 255, 255];
      const foam = `rgb(${Math.round(r + (255 - r) * 0.6)} ${Math.round(g + (255 - g) * 0.6)} ${Math.round(b + (255 - b) * 0.6)})`;
      ctx.fillStyle = foam;
      drops = drops.filter((d) => {
        d.vy += 900 * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.life -= dt;
        // gone when spent, or back in the water
        if (d.life <= 0 || (d.vy > 0 && d.y > world.surfaceY(d.x) + 1)) return false;
        ctx.globalAlpha = Math.min(1, (d.life / d.max) * 1.6);
        ctx.fillRect(Math.round((d.x - sr.left) / 2), Math.round((d.y - sr.top) / 2), d.size, d.size);
        return true;
      });
      ctx.globalAlpha = 1;
    };
    const renderSwimmer = (p: Pose, canvas: HTMLCanvasElement, actor: HTMLCanvasElement, dt: number, nowS: number) => {
      if (!atSea) {
        atSea = true;
        canvas.style.visibility = 'hidden';
        actor.style.visibility = 'visible';
        actor.dataset.sea = '';
        if (hosts.current.shadow) hosts.current.shadow.style.visibility = 'hidden';
      }
      const world = seaWorld();
      for (const ev of swimmer.step(dt, world)) {
        if (ev.kind === 'plop') {
          sea.plop(nowS, colOf(ev.x), 1);
          throwSpray(ev.x, world.surfaceY(ev.x), swimmer.dir, 1, true);
        } else if (ev.kind === 'spray') throwSpray(ev.x, world.surfaceY(ev.x), swimmer.dir, ev.strength ?? 0.5);
        else sea.stir(nowS, colOf(ev.x));
      }
      const held = swimmer.mode === 'held';
      const wet = swimmer.wet;
      const air = swimmer.mode === 'air';
      const stroke = Math.sin(swimmer.stroke * Math.PI * 2);
      // each paddle stroke flicks a few drops
      if (swimmer.mode === 'paddle' && Math.sign(stroke) !== Math.sign(lastStroke)) throwSpray(swimmer.x, swimmer.y, swimmer.dir, 0.08, true);
      lastStroke = stroke;
      const up = swimmer.stand; // 0 lying and paddling … 1 standing and riding
      const carve = Math.sin(swimmer.carve) * up;
      // the board: along the water, its nose lifted, rocking with the carve; spinning in the air
      const boardAngle = air ? swimmer.lean : swimmer.lean - swimmer.dir * (NOSE_PADDLE + (NOSE_RIDE - NOSE_PADDLE) * up) + carve * 9;
      const pose: Pose = held
        ? { ...p, y: 0, tilt: 8 * Math.sin(nowS * 9), yaw: 0, sx: 0.94, sy: 1.1, bristle: 1.25, wide: true, happy: false, zzz: -1 }
        : swimmer.mode === 'falling'
          ? { ...p, y: 0, tilt: 0, yaw: 0, sx: 0.9, sy: 1.15, bristle: 1.3, wide: true, zzz: -1 }
          : air
            ? { ...p, y: 0, tilt: boardAngle, yaw: 0.5, sx: 0.96, sy: 1.08, bristle: 1.4, happy: true, wide: false, zzz: -1 }
            : {
              ...p, y: 0,
              // lying it paddles, rocking; standing it crouches and leans into the ride, spikes in the wind
              tilt: boardAngle * (0.55 + 0.3 * up) + swimmer.dir * 9 * up + carve * 7 + 6 * stroke * (1 - up),
              yaw: swimmer.dir * (0.45 + 0.15 * up),
              sx: 1.14 - 0.06 * up + 0.04 * Math.abs(carve), sy: 0.78 + 0.12 * up - 0.05 * Math.abs(carve) + 0.03 * stroke * (1 - up),
              bristle: 1 + 0.35 * up, happy: up > 0.6, wide: false, zzz: -1,
            };
      const w = actor.offsetWidth;
      const h = actor.offsetHeight;
      const sr = stage.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
      // in the hand it hangs from the pointer; at sea its feet are on the board's deck
      const top = held ? swimmer.y - h * 0.35 : wet ? swimmer.y - BOARD_LIFT - 3 - h * SPIKY_FEET + (1 - up) * h * 0.14 : swimmer.y - h * SPIKY_FEET;
      const left = swimmer.x - w / 2;
      actor.style.transform = `translate(${(left - sr.left).toFixed(1)}px, ${(top - sr.top).toFixed(1)}px)`;
      const b = boardFor(actor);
      b.hidden = !wet;
      if (wet) {
        b.style.transform = `translate(${(swimmer.x - sr.left - 26).toFixed(1)}px, ${(swimmer.y - BOARD_LIFT - sr.top - 6).toFixed(1)}px) rotate(${boardAngle.toFixed(1)}deg) scaleX(${swimmer.dir})`;
      }
      drawSpray(dt, world, actor, sr);
      paint(actor, pose, bodyColors());
    };
    const leaveSea = (canvas: HTMLCanvasElement | null) => {
      if (!atSea) return;
      atSea = false;
      const actor = hosts.current.actor;
      if (canvas) canvas.style.visibility = '';
      if (actor) {
        actor.style.visibility = 'hidden';
        delete actor.dataset.sea;
      }
      if (board) board.hidden = true;
      drops = [];
      sprayCanvas?.getContext('2d')?.clearRect(0, 0, sprayCanvas.width, sprayCanvas.height);
      lastPose = '';
      wasHome = true;
      hopper = new Hopper();
    };

    /* Spiky at the beach (Shore style): its own toss, paddling and wake (see shoreSwim.ts) */
    const shoreSwim = new ShoreSwim(canvas.parentElement ?? document.body, {
      actor: () => hosts.current.actor,
      lyricsSurface: kineticSurface,
      shoreEnabled: () => state().view === 'now' && state().visualStyle === 'shore',
      cover: () => now.current.cover?.getBoundingClientRect(),
      reduced: () => reduced.matches,
      shore: (y) => ocean.shoreAt(y),
      crests: (x, y) => ocean.crestsAt(x, y),
      wakeColor: () => ocean.waveColors?.lace,
      draw: (c, pose) => paint(c, pose, bodyColors()),
      grid: SPIKY_GRID,
      bounds: () => stage.current?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight },
    });

    /* the line being sung, if the lyrics are open and not over yet */
    const lyricsLine = (vt: number): { open: boolean; line: HopLine | null } => {
      const box = stage.current?.dataset.lyrics === 'on' ? stage.current.querySelector<HTMLElement>('.lyrics') : null;
      if (!box || box.dataset.done !== undefined || !box.querySelector('.lyrics__list')) return { open: false, line: null };
      const el = box.querySelector<HTMLElement>('.lyrics__line[aria-current]');
      if (!el?.textContent?.trim()) return { open: true, line: null };
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      // only a line that is really on screen, and not under the open sidebar, counts
      const sidebar = state().sidebar ? document.querySelector('.sidebar')?.getBoundingClientRect().right ?? 0 : 0;
      const left = Math.max(r.left, sidebar + 8);
      const right = Math.min(r.right, window.innerWidth - 8);
      if (r.height <= 0 || right - left < 20 || r.top < 20 || r.top > window.innerHeight - 20) return { open: true, line: null };
      // the words' centres (only those on the line's first row, where it stands), and how far
      // through the line the singing is: lyrics carry line times only
      const words: number[] = [];
      const text = el.firstChild;
      if (text?.nodeType === Node.TEXT_NODE) {
        for (const m of (text.textContent ?? '').matchAll(/\S+/g)) {
          range.setStart(text, m.index!);
          range.setEnd(text, m.index! + m[0].length);
          const wr = range.getBoundingClientRect();
          if (wr.top - r.top < wr.height * 0.6 && wr.left + wr.width / 2 >= left && wr.left + wr.width / 2 <= right) words.push(wr.left + wr.width / 2);
        }
      }
      const t0 = Number(el.dataset.t);
      const t1 = Number(el.dataset.next);
      const progress = t1 > t0 ? Math.min(1, Math.max(0, (vt - t0) / (t1 - t0))) : 0;
      const wordSec = words.length && t1 > t0 ? (t1 - t0) / words.length : undefined;
      // "to the beat": no words, so it hops left and right along the line on each beat
      if (state().spikyFollow === 'beat') return { open: true, line: { key: el.dataset.i ?? '', left, right, top: r.top + 2 } };
      return { open: true, line: { key: el.dataset.i ?? '', left, right, top: r.top + 2, words, progress, wordSec } };
    };
    const renderMascot = (vt: number, dt: number, nowMs: number) => {
      const canvas = hosts.current.waveButton?.querySelector<HTMLCanvasElement>('.spiky');
      const actor = hosts.current.actor;
      if (!canvas) {
        // no button on this screen: Spiky is simply home when it comes back
        if (swimmer.mode !== 'out') swimmer.goHome();
        leaveSea(null);
        if (actor) actor.style.visibility = 'hidden';
        if (hosts.current.shadow) hosts.current.shadow.style.visibility = 'hidden';
        hopper = new Hopper();
        wasHome = true;
        return;
      }
      // the latest beat that has started, and the one before it (births may come in any order)
      const births = field.births ?? periodicBirths(preset, vt); // the same beats the rings use
      let last: Birth | null = null;
      let prevT: number | null = null;
      for (const b of births) {
        if (b.t > vt) continue;
        if (!last || b.t > last.t) {
          if (last) prevT = last.t;
          last = b;
        } else if (prevT === null || b.t > prevT) prevT = b.t;
      }
      const beat: BeatInput | null = last ? { ...last, prevT } : null;
      // where is it: on the button, or out on the lyrics
      const hr = canvas.getBoundingClientRect();
      const home = { x: hr.left + hr.width / 2, y: hr.top + hr.height * SPIKY_FEET };
      const look = nowMs - pointerAt < 8000 ? (pointerX - home.x) / Math.max(200, window.innerWidth / 2) : undefined;
      const p = dancer.step(dt, { playing: state().playing, vt, beat, still: reduced.matches, look });
      if (pending && performance.now() - pending.at > PICK_MS) pickUp(pointer.x, pointer.y);
      if (swimmer.mode !== 'out' && !seaOn()) swimmer.goHome(); // the sea is gone (another style)
      if (swimmer.mode !== 'out' && actor) {
        renderSwimmer(p, canvas, actor, dt, nowMs / 1000);
        return;
      }
      leaveSea(canvas);
      const { open, line } = reduced.matches || !actor ? { open: false, line: null } : lyricsLine(vt);
      if (!open) recalled = false;
      const hop = hopper.step({
        lyrics: open && state().spikyHop && !recalled,
        home,
        line,
        beat: beat && state().playing ? { t: beat.t, n: beat.n, period: beat.prevT !== null ? beat.t - beat.prevT : 0.5 } : null,
        now: nowMs / 1000,
      });
      if (hop.home !== wasHome) {
        wasHome = hop.home;
        canvas.style.visibility = hop.home ? '' : 'hidden';
        if (actor) actor.style.visibility = hop.home ? 'hidden' : 'visible';
        if (hosts.current.shadow) hosts.current.shadow.style.visibility = hop.home ? 'hidden' : 'visible';
        lastPose = '';
      }
      const colors = bodyColors();
      if (hop.home || !actor) {
        const key = [p.y, p.tilt, p.yaw, p.sx, p.sy, p.bristle, p.blink, p.zzz ?? -1, p.heart ?? -1].map((v) => v.toFixed(3)).join() + p.happy + p.wide + colors[2].join();
        if (key === lastPose) return;
        lastPose = key;
        paint(canvas, p, colors);
        return;
      }
      // out on the lyrics: stretched while rising and falling, round at the top of the arc,
      // leaning into the jump; on the ground squashed by the crouch and the landing wobble
      const speed = hop.air >= 0 ? Math.cos(Math.PI * hop.air) : 0; // 1 rising … -1 falling
      const pose: Pose = {
        ...p,
        y: 0,
        tilt: hop.air >= 0 ? hop.dir * 13 * speed : p.tilt * 0.4,
        yaw: hop.dir * 0.4,
        sx: hop.air >= 0 ? 1 - 0.1 * Math.abs(speed) : 1 + 0.8 * hop.squash,
        sy: hop.air >= 0 ? 1 + 0.15 * Math.abs(speed) : 1 - hop.squash,
        bristle: hop.air >= 0 ? 1.08 : p.bristle,
      };
      const w = actor.offsetWidth;
      const h = actor.offsetHeight;
      // it lives in the stage: screen → stage coordinates, never outside it whatever the layout does
      const sr = stage.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
      const ax = Math.min(sr.width - w, Math.max(0, hop.x - sr.left - w / 2));
      const ay = Math.min(sr.height - h, Math.max(0, hop.y - sr.top - h * SPIKY_FEET));
      actor.style.transform = `translate(${ax.toFixed(1)}px, ${ay.toFixed(1)}px)`;
      paint(actor, pose, colors);
      const shadow = hosts.current.shadow;
      if (shadow) {
        const k = 1 - Math.min(0.65, Math.max(0, hop.ground - hop.y) / 110); // smaller and fainter the higher it is
        shadow.style.transform = `translate(${(ax + w / 2 - shadow.offsetWidth / 2).toFixed(1)}px, ${(hop.ground - sr.top - shadow.offsetHeight / 2).toFixed(1)}px) scale(${k.toFixed(3)})`;
        shadow.style.opacity = (0.55 * k).toFixed(3);
      }
    };

    /* ── react to state ── */
    let lastTrackId: string | null = null;
    let lastView = state().view;
    let lastLang = state().lang;
    let lastColor = state().colorMode;
    let lastLyrics = state().lyricsOpen;
    let relayoutUntil = 0; // the cover glides when lyrics open: follow it for a moment
    let lastCue = store.getState().cue?.id ?? 0;
    const onState = (s: PlayerState) => {
      if (s.cue && s.cue.id !== lastCue) {
        lastCue = s.cue.id;
        dancer.react(s.cue.kind);
      }
      const t = s.queue ? current(s.queue) : null;
      if ((t?.id ?? null) !== lastTrackId) {
        if (lastTrackId !== null && t) dancer.react('track');
        lastTrackId = t?.id ?? null;
        preset = t ? presetFor(t) : IDLE_PRESET;
        field.setPreset(preset);
        resetBeats();
        tracker.setPrior(t ? realBpm(t) : null);
        requestRhythm(t, s.queue ? upcoming(s.queue)[0] : undefined);
        targetPalette();
        requestAnimationFrame(() => { layout(true); syncLenses(); }); // new title: a new mask
      }
      if (s.colorMode !== lastColor) {
        lastColor = s.colorMode;
        targetPalette();
      }
      touchLenses();
      if (s.visualStyle !== field.style) frameDirty = true;
      if (s.lyricsOpen !== lastLyrics) {
        lastLyrics = s.lyricsOpen;
        relayoutUntil = performance.now() + 650;
      }
      if (s.view !== lastView || s.lang !== lastLang) {
        // the cover glides only to and from Now playing; between the other tabs nothing moves
        if (s.lang !== lastLang || s.view === 'now' || lastView === 'now') relayoutUntil = performance.now() + 650;
        lastView = s.view;
        lastLang = s.lang;
        requestAnimationFrame(() => { updateMask(); syncLenses(); });
      }
      frameDirty = true;
    };
    const unsub = store.subscribe(onState);

    /* ── clock ── */
    // frame costs, readable as window.__stormPerf for profiling
    const perf = { frames: 0, rippleFrames: 0, ripple: 0, lens: 0 };
    (window as unknown as { __stormPerf: typeof perf }).__stormPerf = perf;
    const clock = new MediaClock();
    let lastNow = performance.now();
    let lensDirtyUntil = 0;
    const touchLenses = () => { lensDirtyUntil = performance.now() + 700; };
    let playingAt = performance.now();
    let running = false;
    const tick = (nowMs: number) => {
      if (!running) return;
      raf = requestAnimationFrame(tick);
      // full rate while music plays on the Now screen; a calmer rate when paused or elsewhere
      const st = state();
      if (st.playing) playingAt = nowMs;
      const shoreOn = st.visualStyle === 'shore' && st.view === 'now';
      const lively = (isSea(st.visualStyle) && (sea.busy(nowMs / 1000) || swimmer.mode !== 'out')) || (shoreOn && nowMs - playingAt < QUIET_AFTER_MS + 3400);
      const quiet = st.view !== 'now' || (nowMs - playingAt > QUIET_AFTER_MS && !lively);
      if (nowMs - lastNow < 1000 / (quiet ? QUIET_FPS : FPS) - 2) return;
      if (nowMs < relayoutUntil) layout();
      const dt = Math.min(0.25, (nowMs - lastNow) / 1000);
      lastNow = nowMs;
      if (stepPalette(nowMs)) frameDirty = true;
      const s = state();
      // Shore draws into its own canvas; the ripple is hidden (and faded out for the lenses)
      const shoreMode = s.visualStyle === 'shore';
      ocean.show(shoreOn);
      shoreSwim.setEnabled(shoreOn || !!kineticSurface());
      const artDisplay = shoreMode ? 'none' : '';
      if (canvas.style.display !== artDisplay) canvas.style.display = artDisplay;
      field.style = gpuField && !shoreMode ? s.visualStyle : 'pixels'; // the canvas 2D fallback only draws pixels
      field.wall = nowMs / 1000;
      field.cover = now.current.img;
      const gainTarget = shoreMode ? 0 : GAIN[s.intensity] * VIEW_GAIN[s.view];
      // they never stand still, but only while they can be seen
      if ((field.style === 'blob' || field.style === 'liquid' || isSea(field.style)) && (gainTarget > 0 || field.gain > 0)) frameDirty = true;
      if (Math.abs(field.gain - gainTarget) > 0.002) {
        field.gain += (gainTarget - field.gain) * (1 - Math.exp(-dt / 0.12));
        frameDirty = true;
      } else if (field.gain !== gainTarget) {
        field.gain = gainTarget;
        frameDirty = true;
      }
      // the visuals follow what is heard: a smooth media clock, minus the output latency, plus the user's offset
      clock.sync(engine.currentTime(), nowMs, s.playing);
      const shift = (engine.outputLatency?.() ?? 0) + s.visualOffsetMs / 1000;
      const vt = reduced.matches ? staticTime(preset) : track() ? clock.now(nowMs) - shift : nowMs / 1000;
      const sway = reduced.matches ? 0 : nextSway(dt);
      stepBeats(vt);
      if (shoreOn) {
        const w = getWallpaper();
        ocean.render(nowMs / 1000, vt, s.playing, reduced.matches, field.births ?? periodicBirths(preset, vt), GAIN[s.intensity],
          { theme: (pal.to.rgb[3] as [number, number, number] | null) ?? null, wallpaper: w ? { image: w.image } : null, dim: WALL_DIM[getWallDim()] },
          track()?.id ?? null);
      }
      if (isSea(field.style)) {
        const nowS = nowMs / 1000;
        raiseCrests(vt, nowS);
        seaFrame = sea.frame(nowS, seaLayout, s.playing, dt);
        field.sea = seaFrame;
      } else if (field.sea) {
        field.sea = null;
        seaFrame = null;
        sea.clear();
      }
      // behind Library/Queue/Settings the ripple is faded out: nothing to draw once it is gone
      const hidden = field.gain === 0 && gainTarget === 0 && !frameDirty;
      let drew = false;
      if (!hidden && (frameDirty || vt !== lastFrameT || sway !== lastSway)) {
        drew = true;
        const t0 = performance.now();
        field.render(vt, sway);
        perf.ripple += performance.now() - t0;
        perf.rippleFrames++;
        lastFrameT = vt;
        lastSway = sway;
        frameDirty = false;
      }
      renderCoverPulse(vt, sway);
      renderMascot(vt, dt, nowMs);
      // the lenses only need a new frame when what is behind them changed
      if (drew || nowMs < lensDirtyUntil) {
        const t1 = performance.now();
        const scene = sceneFor();
        if (scene) {
          for (const [host, lens] of lenses) {
            if (host === hosts.current.menu && s.sidebar) continue; // faded out while the sidebar is open
            lens.render(scene);
          }
        }
        perf.lens += performance.now() - t1;
      }
      perf.frames++;
    };
    for (const ev of ['pointerdown', 'pointerup', 'pointermove', 'keydown', 'focusin']) document.addEventListener(ev, touchLenses, { passive: true });

    /* ── boot ── */
    field.setPreset(preset);
    field.setPalette(pal.current);
    field.gain = GAIN[state().intensity];
    applyAccent(pal.current);
    layout();
    syncLenses();
    onState(state());

    let queued = false;
    const onResize = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        layout();
        for (const lens of lenses.values()) lens.measure();
        touchLenses();
      });
    };
    window.addEventListener('resize', onResize);
    const ro = new ResizeObserver(onResize);
    if (stage.current) ro.observe(stage.current);

    /* nothing runs while the window cannot be seen (minimised, covered by another window) */
    const startLoop = () => {
      if (running || !alive) return;
      running = true;
      lastNow = performance.now();
      frameDirty = true;
      touchLenses();
      raf = requestAnimationFrame(tick);
      rhythmTimer = window.setInterval(sampleRhythm, SAMPLE_MS);
      lensTimer = window.setInterval(syncLenses, 500);
    };
    const stopLoop = () => {
      running = false;
      cancelAnimationFrame(raf);
      window.clearInterval(rhythmTimer);
      window.clearInterval(lensTimer);
    };
    const unsubShown = onShownChange((shown) => (shown ? startLoop() : stopLoop()));
    // a new wallpaper or veil: the lenses show it at once
    const unsubWall = subscribeWall(() => { frameDirty = true; touchLenses(); });
    if (isShown()) startLoop();

    return () => {
      alive = false;
      stopLoop();
      unsubShown();
      unsubWall();
      analyzer?.dispose();
      for (const ev of ['pointerdown', 'pointerup', 'pointermove', 'keydown', 'focusin']) document.removeEventListener(ev, touchLenses);
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('pointerdown', onSeaDown, true);
      document.removeEventListener('pointermove', onSeaMove);
      document.removeEventListener('pointerup', onSeaUp, true);
      document.removeEventListener('pointercancel', onSeaUp, true);
      document.removeEventListener('click', onSeaClick, true);
      document.removeEventListener('pointermove', onPointer);
      unsub();
      window.removeEventListener('resize', onResize);
      ro.disconnect();
      for (const lens of lenses.values()) lens.destroy();
      shoreSwim.dispose();
      board?.remove();
      sprayCanvas?.remove();
      ocean.dispose();
      canvas.style.display = '';
    };
  }, [store, engine, art, stage, now, hosts, transport, seekDragging]);

  return relayout;
};
