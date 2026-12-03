import { REST, type Pose } from './mascot';

type Point = { x: number; y: number };
type Hop = { from: Point; start: number; duration: number; height: number };
type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

const stormSpikySpoken = '.storm-kinetic__phrase[aria-current] .storm-kinetic__word[data-spoken]';
const stormSpikyPerchCache = new WeakMap<HTMLElement, { layout: string; x: number; y: number }>();
const stormSpikyGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
let stormSpikyMeasure: CanvasRenderingContext2D | null = null;

function stormSpikyWordBounds(word: HTMLElement) {
  const ink = document.createRange();
  ink.selectNodeContents(word);
  return ink.getBoundingClientRect();
}

function stormSpikyPerch(word: HTMLElement, rect: DOMRect, stacked: boolean) {
  const layout = [getComputedStyle(word).font, word.offsetWidth, word.offsetHeight, stacked].join('|');
  let perch = stormSpikyPerchCache.get(word);
  if (perch?.layout !== layout) {
    const text = word.firstChild;
    if (!text?.textContent || !rect.width || !rect.height) return { x: rect.left, y: rect.top };
    const range = document.createRange();
    const preference = stacked ? rect.right - Math.min(7, rect.width * 0.22) : rect.left + rect.width / 2;
    let nearest: { segment: string; box: DOMRect; center: number } | null = null;
    let distance = Infinity;

    for (const { segment, index } of stormSpikyGraphemes.segment(text.textContent)) {
      range.setStart(text, index);
      range.setEnd(text, index + segment.length);
      const box = range.getBoundingClientRect();
      const center = box.left + box.width / 2;
      const gap = Math.abs(center - preference);
      if (box.width <= 0 || gap >= distance) continue;
      distance = gap;
      nearest = { segment, box, center };
    }

    perch = { layout, x: (preference - rect.left) / rect.width, y: 0 };
    if (nearest) {
      stormSpikyMeasure ??= document.createElement('canvas').getContext('2d');
      if (!stormSpikyMeasure) return { x: preference, y: rect.top };
      stormSpikyMeasure.font = getComputedStyle(word).font;
      const metrics = stormSpikyMeasure.measureText(nearest.segment);
      const ratio = (metrics.fontBoundingBoxAscent - metrics.actualBoundingBoxAscent) /
        (metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent);
      const top = nearest.box.top + (Number.isFinite(ratio) ? ratio * nearest.box.height : 0);
      perch.x = (nearest.center - rect.left) / rect.width;
      perch.y = (top - rect.top) / rect.height;
    }
    stormSpikyPerchCache.set(word, perch);
  }
  return { x: rect.left + perch.x * rect.width, y: rect.top + perch.y * rect.height };
}

export class SpikyLyrics {
  surface: HTMLElement | null = null;
  private track: string | undefined;
  private hint: HTMLElement | null = null;
  private newest: HTMLElement | null = null;
  private word: HTMLElement | null = null;
  private position: Point = { x: 0, y: 0 };
  private hop: Hop | null = null;
  private lastVisible = 0;

  constructor(private bounds: () => Bounds) {}

  setHint(word: HTMLElement | null) {
    if (word === this.hint) return;
    this.hint?.removeAttribute('data-spiky-target');
    this.hint = word;
    this.hint?.setAttribute('data-spiky-target', '');
  }

  target(surface: HTMLElement | null, x: number, y: number, showHint = false) {
    const stage = surface?.getBoundingClientRect();
    let nearest: HTMLElement | null = null;
    let distance = 20;

    if (surface && stage && !surface.hasAttribute('data-done') &&
        x >= stage.left && x <= stage.right && y >= stage.top && y <= stage.bottom) {
      for (const word of Array.from(surface.querySelectorAll<HTMLElement>(stormSpikySpoken))) {
        const rect = stormSpikyWordBounds(word);
        if (rect.height <= 0 || rect.width <= 0 ||
            rect.bottom < stage.top || rect.top > stage.bottom) continue;
        const dx = Math.max(0, rect.left - x, x - rect.right);
        const dy = Math.max(0, rect.top - y, y - rect.bottom);
        const gap = Math.hypot(dx, dy);
        if (gap >= distance) continue;
        nearest = word;
        distance = gap;
      }
    }

    if (showHint) this.setHint(nearest);
    return nearest;
  }

  drop(surface: HTMLElement | null, x: number, y: number, time: number) {
    if (!surface) return false;
    const word = this.target(surface, x, y);
    if (!word) return false;
    this.clear();
    this.surface = surface;
    this.track = surface.dataset.kineticTrack;
    const spoken = surface.querySelectorAll<HTMLElement>(stormSpikySpoken);
    this.newest = spoken[spoken.length - 1];
    this.position = { x, y: y - 10 };
    this.lastVisible = time;
    this.jump(word, time, true);
    return true;
  }

  private anchor(word: HTMLElement): Point {
    const rect = stormSpikyWordBounds(word);
    const stage = this.bounds();
    const stacked = word.parentElement?.dataset.layout === 'stack' &&
      !!word.previousElementSibling?.hasAttribute('data-spoken');
    const perch = stormSpikyPerch(word, rect, stacked);
    return {
      x: clamp(perch.x, stage.left + 38, stage.right - 38),
      y: clamp(perch.y - 12, stage.top + 43, stage.bottom - 20),
    };
  }

  private jump(word: HTMLElement, time: number, drop = false) {
    const goal = this.anchor(word);
    const length = Math.hypot(goal.x - this.position.x, goal.y - this.position.y);
    this.word = word;
    this.hop = {
      from: { ...this.position },
      start: time,
      duration: drop ? clamp(110 + length * 0.63, 135, 250) : clamp(105 + length * 0.75, 135, 305),
      height: drop ? 14 : clamp(length * 0.16, 16, 40),
    };
  }

  frame(surface: HTMLElement | null, time: number, reduced: boolean) {
    if (!surface || surface !== this.surface || this.track !== surface.dataset.kineticTrack ||
        surface.hasAttribute('data-done')) {
      return null;
    }

    const spoken = surface.querySelectorAll<HTMLElement>(stormSpikySpoken);
    const latest = spoken[spoken.length - 1];
    if (!latest) return { ...this.position, pose: REST, hidden: time - this.lastVisible > 260 };

    this.lastVisible = time;
    if (latest !== this.newest || !this.word?.isConnected) {
      this.newest = latest;
      this.jump(latest, time);
    }

    if (!this.word || !this.hop) return null;
    const goal = this.anchor(this.word);
    const { from, start, duration, height } = this.hop;
    const progress = reduced ? 1 : clamp((time - start) / duration, 0, 1);
    const settle = 1 - (1 - progress) ** 2;
    const arch = Math.sin(Math.PI * progress);
    this.position = {
      x: from.x + (goal.x - from.x) * settle,
      y: from.y + (goal.y - from.y) * settle - height * arch,
    };
    const impact = reduced || progress < 1 ? 0 : Math.exp(-(time - start - duration) / 74);
    const pose: Pose = {
      ...REST,
      happy: progress === 1,
      wide: progress < 1,
      tilt: Math.sign(goal.x - from.x) * arch * 13,
      yaw: Math.sign(goal.x - from.x) * arch * 0.42,
      sx: 1 + impact * 0.30 - arch * 0.09,
      sy: 1 - impact * 0.30 + arch * 0.10,
      bristle: 1 + arch * 0.14,
    };
    return { ...this.position, pose, hidden: false };
  }

  clear() {
    this.setHint(null);
    this.surface = null;
    this.track = undefined;
    this.newest = null;
    this.word = null;
    this.position = { x: 0, y: 0 };
    this.hop = null;
    this.lastVisible = 0;
  }
}
