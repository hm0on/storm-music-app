/* Spiky at the beach ("Shore" style), ported from the friend's Storm-Sea build (StormSpikySwim).
   Press Spiky on its button (or out on the lyrics) and it is picked up after a moment or a small
   move; it wriggles in the hand. Let go and it is tossed in an arc to the water, the flick of the
   pointer carrying it further. It paddles out towards the right, bobbing, with a wake of foam
   behind; when a crest reaches it, it is lifted, ducks under (its lower part hidden) and is
   pushed back a little, then paddles on. Catch it in the water and let go on its button to bring
   it home; Esc or losing the window puts it back where it was. */
import { REST, type Pose } from './mascot';
import { SpikyLyrics } from './spikyLyrics';

export type ShoreSwimOptions = {
  /** Spiky's own canvas out on the lyrics (it can be picked up from there too). */
  actor: () => HTMLElement | null | undefined;
  lyricsSurface: () => HTMLElement | null;
  shoreEnabled: () => boolean;
  /** The cover, which it is not tossed onto. */
  cover: () => DOMRect | null | undefined;
  reduced: () => boolean;
  /** The coastline's x (CSS px) at a screen row. */
  shore: (y: number) => number;
  /** Crests passing near a point. */
  crests: (x: number, y: number) => { key: string; strength: number }[];
  /** ABGR colour of the foam it leaves. */
  wakeColor: () => number | null | undefined;
  draw: (canvas: HTMLCanvasElement, pose: Pose) => void;
  grid: { w: number; h: number };
  /** The app's stage (the player beside the sidebar): Spiky never leaves it. */
  bounds: () => { left: number; top: number; right: number; bottom: number; width: number; height: number };
};
/** Spiky's centre keeps this far from the stage's edges, px (half its drawn width). */
const EDGE = 40;

type Phase = 'idle' | 'held' | 'toss' | 'swim' | 'word';
type Pointer = { id: number; target: Element; fromWater: boolean; fromWord: boolean; x: number; y: number; initialX: number; initialY: number; history: { time: number; x: number; y: number }[] };
type Swimmer = { x: number; y: number; baseY: number; last: number; age: number; hits: Map<string, number>; impact: { time: number; strength: number } | null };

const between = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export class ShoreSwim {
  private root: HTMLElement;
  private enabled = false;
  phase: Phase = 'idle';
  private pointer: Pointer | null = null;
  private timer = 0;
  private animation = 0;
  private container: HTMLDivElement;
  private wake: HTMLCanvasElement;
  private wakeCtx: CanvasRenderingContext2D | null;
  private sprite: HTMLCanvasElement;
  private hitZone: HTMLDivElement;
  private listeners = new AbortController();
  private started = 0;
  private from = { x: 0, y: 0 };
  private landing = { x: 0, y: 0 };
  private duration = 400;
  private swimmer: Swimmer | null = null;
  private words: SpikyLyrics;
  private blockClick: { until: number; x: number; y: number; target: Element } | null = null;

  constructor(root: HTMLElement, private options: ShoreSwimOptions) {
    this.root = root;
    this.words = new SpikyLyrics(options.bounds);
    this.container = document.createElement('div');
    this.container.className = 'storm-spiky-flight';
    this.container.setAttribute('aria-hidden', 'true');
    this.container.hidden = true;
    this.container.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;z-index:90;pointer-events:none';
    this.wake = document.createElement('canvas');
    this.wake.width = 64;
    this.wake.height = 26;
    this.wake.style.cssText = 'position:absolute;left:-96px;top:-18px;width:128px;height:52px;image-rendering:pixelated';
    this.wakeCtx = this.wake.getContext('2d');
    this.sprite = document.createElement('canvas');
    this.sprite.width = options.grid.w;
    this.sprite.height = options.grid.h;
    this.sprite.style.cssText = 'position:absolute;left:-38px;top:-41px;width:76px;height:60px;image-rendering:pixelated';
    this.container.append(this.wake, this.sprite);
    this.hitZone = document.createElement('div');
    this.hitZone.className = 'storm-spiky-swimmer';
    this.hitZone.setAttribute('aria-hidden', 'true');
    this.hitZone.hidden = true;
    this.hitZone.style.cssText = 'position:fixed;left:-25px;top:-25px;width:50px;height:47px;z-index:85;cursor:grab;touch-action:none';
    this.root.append(this.container, this.hitZone);

    const capture = { capture: true, signal: this.listeners.signal };
    document.addEventListener('pointerdown', (e) => this.down(e), capture);
    document.addEventListener('pointermove', (e) => this.move(e), capture);
    document.addEventListener('pointerup', (e) => this.up(e), capture);
    document.addEventListener('pointercancel', (e) => { if (this.pointer?.id === e.pointerId) this.abortPointer(); }, capture);
    const noNativeDrag = (e: Event) => { if (this.pointer) e.preventDefault(); };
    document.addEventListener('selectstart', noNativeDrag, capture);
    document.addEventListener('dragstart', noNativeDrag, capture);
    document.addEventListener('click', (e) => this.suppressClick(e), capture);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.phase === 'held') {
        e.preventDefault();
        this.abortPointer();
      }
    }, capture);
    window.addEventListener('blur', () => this.abortPointer(), { signal: this.listeners.signal });
  }

  /** Out of the shore (another style, another screen): it waits, and comes back where it was. */
  setEnabled(enabled: boolean) {
    if (!enabled && this.phase === 'word') this.returnToCell();
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    this.root.toggleAttribute('data-spiky-can-grab', enabled);
    if (enabled && this.phase === 'swim') {
      this.swimmer!.last = performance.now();
      this.changePhase('swim');
      this.queueFrame();
    } else if (!enabled) {
      this.abortPointer();
      if (this.phase === 'toss') this.beginSwim(performance.now());
      this.changePhase(this.phase);
      cancelAnimationFrame(this.animation);
      this.animation = 0;
    }
  }

  private down(e: PointerEvent) {
    if (!this.enabled || this.pointer || e.button !== 0 || !e.isPrimary) return;
    const target = e.target as Element | null;
    if (!target || !this.root.contains(target)) return;
    const fromWater = this.phase === 'swim' && target === this.hitZone;
    const fromWord = this.phase === 'word' && target === this.hitZone;
    if (this.phase !== 'idle' && !fromWater && !fromWord) return;
    const button = target.closest?.('.wave-btn') ?? null;
    const actor = this.options.actor();
    const box = actor?.getBoundingClientRect();
    const hitActor = !!box && !!actor && getComputedStyle(actor).visibility === 'visible'
      && e.clientX > box.left + box.width * 0.18 && e.clientX < box.right - box.width * 0.18
      && e.clientY > box.top + box.height * 0.26 && e.clientY < box.bottom;
    if (!button && !hitActor && !fromWater && !fromWord) return;
    if (e.cancelable) e.preventDefault();
    if (e.pointerType === 'mouse') (button as HTMLElement | null)?.focus({ preventScroll: true });
    this.pointer = {
      id: e.pointerId, target: button ?? target, fromWater, fromWord, x: e.clientX, y: e.clientY,
      initialX: e.clientX, initialY: e.clientY, history: [{ time: performance.now(), x: e.clientX, y: e.clientY }],
    };
    this.root.setAttribute('data-spiky-pointer', '');
    this.timer = window.setTimeout(() => this.grab(), 150);
  }

  private move(e: PointerEvent) {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    p.x = e.clientX;
    p.y = e.clientY;
    const now = performance.now();
    p.history.push({ time: now, x: p.x, y: p.y });
    p.history = p.history.filter((s) => s.time >= now - 135);
    if (this.phase !== 'held' && Math.hypot(p.x - p.initialX, p.y - p.initialY) > 7) this.grab();
    if (this.phase === 'held' && e.cancelable) e.preventDefault();
  }

  private grab() {
    if (!this.pointer || !this.enabled || this.phase === 'held') return;
    clearTimeout(this.timer);
    try { this.root.setPointerCapture(this.pointer.id); } catch { /* the pointer is already gone */ }
    window.getSelection()?.removeAllRanges();
    this.started = performance.now();
    this.changePhase('held');
    this.container.style.opacity = '1';
    this.queueFrame();
  }

  private up(e: PointerEvent) {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    this.clearPointer();
    if (this.phase !== 'held') return;
    if (e.cancelable) e.preventDefault();
    const now = performance.now();
    this.blockClick = { until: now + 430, x: e.clientX, y: e.clientY, target: p.target };
    const home = this.root.querySelector('.wave-btn')?.getBoundingClientRect();
    if ((p.fromWater || p.fromWord) && home && e.clientX >= home.left - 7 && e.clientX <= home.right + 7 && e.clientY >= home.top - 7 && e.clientY <= home.bottom + 7) {
      this.returnToCell();
      return;
    }
    if (this.words.drop(this.options.lyricsSurface(), e.clientX, e.clientY, now)) {
      this.changePhase('word');
      this.queueFrame();
      return;
    }
    this.words.clear();
    if (!this.options.shoreEnabled()) {
      this.returnToCell();
      return;
    }
    // the flick: how the pointer was moving just before letting go
    const recent = p.history[0];
    const flickX = recent && now - recent.time < 135 ? between((e.clientX - recent.x) * 0.65, -85, 135) : 0;
    const flickY = recent && now - recent.time < 135 ? between((e.clientY - recent.y) * 0.44, -65, 90) : 0;
    const b = this.options.bounds();
    let toY = between(e.clientY + flickY, b.top + b.height * 0.27, b.top + b.height * 0.73);
    const cover = this.options.cover();
    if (cover && toY >= cover.top - 38 && toY <= cover.bottom + 29) {
      const below = cover.bottom + 33;
      toY = below <= b.top + b.height * 0.75 ? below : between(cover.top - 55, b.top + 54, b.top + b.height * 0.62);
    }
    const shore = Math.max(this.options.shore(toY), b.left + EDGE);
    const limit = Math.min(b.right - EDGE, p.fromWater ? b.left + b.width * 0.9 : shore + Math.min(195, b.width * 0.2));
    const toX = between(e.clientX + flickX, Math.min(shore + 23, limit), limit);
    this.from = { x: e.clientX, y: e.clientY - 10 };
    this.landing = { x: toX, y: toY };
    this.started = now;
    this.duration = this.options.reduced() ? 240 : between(Math.hypot(toX - this.from.x, toY - this.from.y) * 0.72 + 290, 335, 560);
    this.changePhase('toss');
  }

  private suppressClick(e: MouseEvent) {
    const c = this.blockClick;
    if (!c || performance.now() > c.until || !e.detail) return;
    if (!c.target.contains(e.target as Node) && Math.hypot(c.x - e.clientX, c.y - e.clientY) > 20) return;
    this.blockClick = null;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  private changePhase(phase: Phase) {
    if (phase !== 'held') this.words.setHint(null);
    this.container.style.visibility = this.hitZone.style.visibility = '';
    this.phase = phase;
    this.container.style.zIndex = phase === 'swim' || phase === 'word' ? '1' : '90';
    const visible = this.enabled && phase !== 'idle';
    this.container.hidden = !visible;
    this.hitZone.hidden = !visible || (phase !== 'swim' && phase !== 'word');
    this.root.toggleAttribute('data-spiky-dock', visible && phase === 'held'
      && (this.pointer?.fromWater === true || this.pointer?.fromWord === true));
    if (!visible) delete this.root.dataset.spikyActive;
    else this.root.dataset.spikyActive = phase;
    if (phase !== 'swim' || !visible) this.root.removeAttribute('data-spiky-crossing');
  }

  private queueFrame() {
    if (!this.animation && this.enabled && this.phase !== 'idle') this.animation = requestAnimationFrame((now) => this.frame(now));
  }

  private beginSwim(now: number) {
    this.swimmer = { ...this.landing, baseY: this.landing.y, last: now, age: 0, hits: new Map(), impact: null };
    this.changePhase('swim');
  }

  private drawWake(age: number, splash: number) {
    const ctx = this.wakeCtx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.wake.width, this.wake.height);
    const tint = this.options.wakeColor() ?? 0xffdeddda;
    ctx.fillStyle = `rgb(${tint & 255} ${(tint >>> 8) & 255} ${(tint >>> 16) & 255})`;
    for (let i = 0; i < 14; i++) {
      const drift = (age * 14 + i * 1.73) % 18;
      const x = 48 - drift * (splash > 0.2 ? 1.65 : 2.2);
      const spread = (i % 2 ? 1 : -1) * (1 + drift * 0.36);
      const y = 10 + spread + Math.sin(i * 1.4 + age * 3) * 1.4;
      ctx.globalAlpha = (1 - drift / 21) * (i % 3 ? 0.54 : 0.82);
      ctx.fillRect(Math.round(x), Math.round(y), i % 3 ? 2 : 3, 1);
    }
    if (splash > 0) {
      ctx.globalAlpha = 0.88 * splash;
      for (let i = 0; i < 9; i++) ctx.fillRect(39 + i * 2, 9 - Math.round(Math.sin(i * 1.9) * 6 * splash), i % 2 ? 1 : 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  private swim(now: number, reduced: boolean): { x: number; y: number; pose: Pose } {
    const s = this.swimmer!;
    const elapsed = between((now - s.last) / 1000, 0, 0.055);
    s.last = now;
    s.age += elapsed;
    const b = this.options.bounds();
    s.baseY = between(s.baseY, b.top + Math.max(42, b.height * 0.19), b.top + b.height * 0.76);
    for (const [key, then] of s.hits) if (now - then > 7800) s.hits.delete(key);
    const wave = this.options.crests(s.x, s.y).find((c) => !s.hits.has(c.key));
    if (wave) {
      s.hits.set(wave.key, now);
      if (!s.impact || now - s.impact.time > 275) s.impact = { time: now, strength: wave.strength };
    }
    const progress = s.impact ? (now - s.impact.time) / 620 : 1;
    const crossing = progress < 1;
    const surge = crossing ? Math.sin(Math.PI * progress) * s.impact!.strength : 0;
    const shore = Math.max(this.options.shore(s.baseY), b.left + EDGE);
    // it paddles out to near the right edge of the app, drifting a little, and holds there
    const goal = Math.min(b.right - EDGE, Math.max(shore + 45, b.left + b.width * (0.86 + Math.sin(s.age * 0.83) * 0.039)));
    const forward = between((goal - s.x) * 1.55, -32, Math.max(85, b.width * 0.16));
    const push = crossing ? Math.min(1, (now - s.impact!.time) / 275) : 1;
    const pressure = push < 1 ? Math.sin(Math.PI * push) * (81 + s.impact!.strength * 64) : 0;
    const speed = push < 1 ? Math.max(0, forward) * 0.1 - pressure : forward;
    s.x = between(s.x + speed * elapsed, Math.min(shore + 14, b.right - EDGE), b.right - EDGE);
    s.y = s.baseY + (reduced ? 0 : Math.sin(s.age * 0.76) * 13 - surge * 10);
    const paddle = reduced ? 0 : Math.sin(s.age * 14);
    s.y += paddle * 3 + (reduced ? 0 : surge * 15 * Math.sin(progress * 5));
    this.root.toggleAttribute('data-spiky-crossing', crossing);
    this.drawWake(reduced ? 0 : s.age, Math.max(0, 1 - s.age * 3.2, reduced ? 0 : surge));
    // under the crest its lower part is in the water
    this.sprite.style.clipPath = surge > 0 && !reduced ? `inset(0 0 ${Math.round(surge * 31)}% 0)` : '';
    const pose: Pose = {
      ...REST,
      y: 0.21 + (reduced ? 0 : surge * 0.43), tilt: paddle * 7 - (reduced ? 0 : surge * 21), yaw: 0.62 + paddle * 0.1,
      sx: 1 + paddle * 0.08 + surge * 0.09, sy: 0.84 - paddle * 0.04 - surge * 0.2,
      bristle: 0.97 + surge * 0.09, blink: surge > 0.3 ? 0.62 : 0, wide: crossing, happy: !crossing,
    };
    return { x: s.x, y: s.y, pose };
  }

  private frame(now: number) {
    this.animation = 0;
    if (!this.enabled || this.phase === 'idle') return;
    const reduced = this.options.reduced();
    const age = (now - this.started) / 1000;
    let x: number;
    let y: number;
    let pose: Pose = { ...REST };
    if (this.phase !== 'swim') this.sprite.style.clipPath = '';
    if (this.phase === 'held') {
      if (!this.pointer) return;
      this.words.target(this.options.lyricsSurface(), this.pointer.x, this.pointer.y, true);
      // it wriggles in the hand, spikes up
      const wriggle = reduced ? 0 : Math.sin(age * 28);
      const b = this.options.bounds();
      x = between(this.pointer.x, b.left + EDGE, b.right - EDGE) + wriggle * 3;
      y = between(this.pointer.y - 10, b.top + EDGE, b.bottom - 10) + (reduced ? 0 : Math.sin(age * 34) * 4);
      pose = { ...pose, wide: true, tilt: wriggle * 22, yaw: (reduced ? 0 : Math.sin(age * 23)) * 0.32, sx: 1 + wriggle * 0.14, sy: 1 - wriggle * 0.12, bristle: 1.2 + wriggle * 0.12 };
    } else if (this.phase === 'toss') {
      // an arc to the water, turning over once
      const progress = between((now - this.started) / this.duration, 0, 1);
      x = this.from.x + (this.landing.x - this.from.x) * progress;
      y = this.from.y + (this.landing.y - this.from.y) * progress - (reduced ? 0 : 62 * Math.sin(Math.PI * progress));
      pose = { ...pose, tilt: reduced ? 0 : 29 * Math.sin(progress * Math.PI * 2), yaw: 0.45, wide: true, bristle: 1.12 };
      if (progress === 1) this.beginSwim(now);
    } else if (this.phase === 'word') {
      const position = this.words.frame(this.options.lyricsSurface(), now, reduced);
      if (!position) { this.returnToCell(); return; }
      ({ x, y, pose } = position);
      this.container.style.visibility = this.hitZone.style.visibility = position.hidden ? 'hidden' : '';
    } else {
      ({ x, y, pose } = this.swim(now, reduced));
    }
    this.wake.hidden = this.phase !== 'swim';
    const transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0)`;
    this.container.style.transform = transform;
    if (this.phase === 'swim' || this.phase === 'word') this.hitZone.style.transform = transform;
    this.options.draw(this.sprite, pose);
    this.queueFrame();
  }

  private clearPointer() {
    this.pointer = null;
    clearTimeout(this.timer);
    this.timer = 0;
    this.root.removeAttribute('data-spiky-pointer');
  }

  private abortPointer() {
    const p = this.pointer;
    this.clearPointer();
    if (this.phase !== 'held' || !p) return;
    const now = performance.now();
    this.blockClick = { until: now + 430, x: p.x, y: p.y, target: p.target };
    if (this.root.hasPointerCapture(p.id)) this.root.releasePointerCapture(p.id);
    if (p.fromWord && this.words.surface === this.options.lyricsSurface()) {
      this.changePhase('word');
      this.queueFrame();
    } else if (p.fromWater && this.swimmer) {
      this.swimmer.last = now;
      this.changePhase('swim');
      this.queueFrame();
    } else {
      this.returnToCell();
    }
  }

  private returnToCell() {
    this.clearPointer();
    cancelAnimationFrame(this.animation);
    this.animation = 0;
    this.swimmer = null;
    this.words.clear();
    this.changePhase('idle');
  }

  dispose() {
    this.returnToCell();
    this.listeners.abort();
    this.root.removeAttribute('data-spiky-can-grab');
    this.container.remove();
    this.hitZone.remove();
  }
}
