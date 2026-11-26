/* Your own wallpaper behind the whole app. The picture is kept in the webview's IndexedDB (it
   survives restarts and has no localStorage size limit); how much it is dimmed is a setting.
   Dimming is a flat veil, never a blur or a recolour, so the picture stays as it is while the
   pixel waves (drawn in the cover's colours) keep their contrast on top of it. */
import { useSyncExternalStore } from 'react';

export type WallDim = 'soft' | 'medium' | 'strong';
export const WALL_DIM: Record<WallDim, number> = { soft: 0.35, medium: 0.55, strong: 0.72 };
/** The veil's colour: the app's own background. */
export const WALL_VEIL = '#050505';
/** The copy the glass lenses sample is at most this big (GPU texture limits). */
const LENS_MAX = 2048;

export type Wallpaper = {
  /** For CSS: the original picture. */
  url: string;
  /** For the lenses: a copy no larger than LENS_MAX on its long side. */
  image: HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
  /** Bumps whenever the picture changes (lenses re-upload it). */
  version: number;
} | null;

const DB = 'storm';
const STORE = 'files';
const KEY = 'wallpaper';
const DIM_KEY = 'storm:wallDim';

const openDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const tx = async <T,>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) => {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
};

let current: Wallpaper = null;
let dim: WallDim = (() => {
  try {
    const v = localStorage.getItem(DIM_KEY);
    return v === 'soft' || v === 'strong' ? v : 'medium';
  } catch {
    return 'medium';
  }
})();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

const load = async (blob: Blob) => {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  await img.decode();
  let image: HTMLCanvasElement | HTMLImageElement = img;
  const scale = LENS_MAX / Math.max(img.naturalWidth, img.naturalHeight);
  if (scale < 1) {
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
    image = c;
  }
  if (current) URL.revokeObjectURL(current.url);
  current = { url, image, width: img.naturalWidth, height: img.naturalHeight, version: ++version };
  emit();
};

/** Read the saved wallpaper once at start. */
export const restoreWallpaper = async () => {
  try {
    const blob = await tx<Blob | undefined>('readonly', (s) => s.get(KEY));
    if (blob) await load(blob);
  } catch { /* no wallpaper, or no IndexedDB (tests): plain background */ }
};

export const setWallpaperFile = async (file: Blob) => {
  await load(file); // fails on anything that is not an image, before it is saved
  await tx('readwrite', (s) => s.put(file, KEY));
};

export const clearWallpaper = async () => {
  if (current) URL.revokeObjectURL(current.url);
  current = null;
  version++;
  emit();
  await tx('readwrite', (s) => s.delete(KEY)).catch(() => {});
};

export const setWallDim = (d: WallDim) => {
  dim = d;
  try { localStorage.setItem(DIM_KEY, d); } catch { /* private mode */ }
  emit();
};

export const getWallpaper = () => current;
export const getWallDim = () => dim;
/** Called when the picture or its veil changes. */
export const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const useWallpaper = () => useSyncExternalStore(subscribe, getWallpaper);
export const useWallDim = () => useSyncExternalStore(subscribe, getWallDim);

/** Where the picture lands when it covers a w×h window (CSS `background-size: cover`, centred). */
export const coverRect = (iw: number, ih: number, w: number, h: number) => {
  const s = Math.max(w / iw, h / ih);
  return { x: (w - iw * s) / 2, y: (h - ih * s) / 2, w: iw * s, h: ih * s };
};
