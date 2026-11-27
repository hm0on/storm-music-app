/* The phone layout: a narrow window (an iPhone, or the browser demo at phone size) gets tabs at
   the bottom instead of the sidebar, and its own arrangement of the player. */
import { useSyncExternalStore } from 'react';

const QUERY = '(max-width: 700px)';
const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(QUERY) : null;

export const isPhone = () => media?.matches ?? false;

export const usePhone = () => useSyncExternalStore(
  (l) => { media?.addEventListener('change', l); return () => media?.removeEventListener('change', l); },
  isPhone,
  () => false,
);
