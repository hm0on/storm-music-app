import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { translate, type StringKey } from '../i18n';
import type { Engine, Source } from '../player/ports';
import type { PlayerState, PlayerStore } from '../player/store';

export type AppDeps = { store: PlayerStore; engine: Engine; source: Source; fake?: boolean };

export const AppContext = createContext<AppDeps | null>(null);

export const useApp = () => {
  const deps = useContext(AppContext);
  if (!deps) throw new Error('AppContext is missing');
  return deps;
};

export const usePlayer = <T,>(selector: (s: PlayerState) => T): T => useStore(useApp().store, selector);

/** Translator bound to the current interface language. */
export const useT = () => {
  const lang = usePlayer((s) => s.lang);
  return (key: StringKey, ...args: unknown[]) => (translate as (l: typeof lang, k: StringKey, ...a: unknown[]) => string)(lang, key, ...args);
};

export const IS_MAC = typeof navigator !== 'undefined'
  && /Mac|iPhone|iPad/i.test((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent);

export const fmt = (s: number) => {
  const total = Math.max(0, Math.floor(s));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/** macOS window with the overlay title bar: the traffic lights sit over the top-left corner. */
export const MAC_OVERLAY = IS_MAC && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
