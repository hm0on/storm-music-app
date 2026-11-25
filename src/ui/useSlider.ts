/* Pointer + keyboard slider behaviour, ported from bindSlider in prototype/js/app.js.
   Listeners are bound once per element; options are read through a getter so re-renders
   (which happen on every value change) never reset a drag in progress. */
import { useEffect, useRef, type RefObject } from 'react';

export type SliderOptions = {
  min: number;
  max: () => number;
  step: number;
  bigStep: number;
  get: () => number;
  set: (v: number) => void;
  onStart?: () => void;
  onEnd?: () => void;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const bindSlider = (node: HTMLElement, opts: () => SliderOptions) => {
  let dragging = false;
  const valueAt = (clientX: number) => {
    const r = node.getBoundingClientRect();
    const { min, max } = opts();
    return min + clamp((clientX - r.left) / r.width, 0, 1) * (max() - min);
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    node.setPointerCapture?.(e.pointerId);
    dragging = true;
    node.dataset.dragging = '';
    opts().onStart?.();
    opts().set(valueAt(e.clientX));
    node.dataset.pointerFocus = '';
    node.focus({ preventScroll: true });
  };
  const move = (e: PointerEvent) => { if (dragging) opts().set(valueAt(e.clientX)); };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    delete node.dataset.dragging;
    opts().onEnd?.();
  };
  const blur = () => { delete node.dataset.pointerFocus; };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Shift') delete node.dataset.pointerFocus;
    const { step, bigStep, min, max, get, set } = opts();
    const deltas: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: bigStep, PageDown: -bigStep };
    let next: number;
    if (e.key in deltas) next = get() + deltas[e.key];
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max();
    else return;
    e.preventDefault();
    e.stopPropagation();
    set(clamp(next, min, max()));
  };
  const events: [string, EventListener][] = [
    ['pointerdown', down as EventListener],
    ['pointermove', move as EventListener],
    ['pointerup', end],
    ['pointercancel', end],
    ['lostpointercapture', end],
    ['blur', blur],
    ['keydown', key as EventListener],
  ];
  for (const [type, fn] of events) node.addEventListener(type, fn);
  return () => { for (const [type, fn] of events) node.removeEventListener(type, fn); };
};

export const useSlider = (ref: RefObject<HTMLElement | null>, opts: SliderOptions) => {
  const latest = useRef(opts);
  latest.current = opts;
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    return bindSlider(node, () => latest.current);
  }, [ref]);
};
