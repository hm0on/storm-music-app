/* Pointer + keyboard slider behaviour, ported from bindSlider in prototype/js/app.js. */
import { useEffect, type RefObject } from 'react';

type SliderOptions = {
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

export const useSlider = (ref: RefObject<HTMLElement | null>, opts: SliderOptions) => {
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let dragging = false;
    const o = () => opts;
    const valueAt = (clientX: number) => {
      const r = node.getBoundingClientRect();
      return o().min + clamp((clientX - r.left) / r.width, 0, 1) * (o().max() - o().min);
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      node.setPointerCapture(e.pointerId);
      dragging = true;
      node.dataset.dragging = '';
      o().onStart?.();
      o().set(valueAt(e.clientX));
      node.dataset.pointerFocus = '';
      node.focus({ preventScroll: true });
    };
    const move = (e: PointerEvent) => { if (dragging) o().set(valueAt(e.clientX)); };
    const end = () => {
      if (!dragging) return;
      dragging = false;
      delete node.dataset.dragging;
      o().onEnd?.();
    };
    const blur = () => { delete node.dataset.pointerFocus; };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Shift') delete node.dataset.pointerFocus;
      const { step, bigStep, min } = o();
      const deltas: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: bigStep, PageDown: -bigStep };
      let next: number;
      if (e.key in deltas) next = o().get() + deltas[e.key];
      else if (e.key === 'Home') next = min;
      else if (e.key === 'End') next = o().max();
      else return;
      e.preventDefault();
      e.stopPropagation();
      o().set(clamp(next, min, o().max()));
    };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
    node.addEventListener('lostpointercapture', end);
    node.addEventListener('blur', blur);
    node.addEventListener('keydown', key);
    return () => {
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', end);
      node.removeEventListener('pointercancel', end);
      node.removeEventListener('lostpointercapture', end);
      node.removeEventListener('blur', blur);
      node.removeEventListener('keydown', key);
    };
  });
};
