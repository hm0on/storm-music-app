/* Can the window be seen at all? False when it is minimised, on a hidden tab, or (macOS,
   reported by Rust) fully covered by another window such as a full-screen app. Everything
   that animates stops while it is false. */

let nativeVisible = true;
const listeners = new Set<(shown: boolean) => void>();

export const isShown = () => nativeVisible && (typeof document === 'undefined' || document.visibilityState !== 'hidden');

let last = isShown();
const notify = () => {
  const now = isShown();
  if (now === last) return;
  last = now;
  for (const l of listeners) l(now);
};

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', notify);

/** From the native side: whether any part of the window is on screen. */
export const setNativeVisible = (visible: boolean) => {
  nativeVisible = visible;
  notify();
};

export const onShownChange = (cb: (shown: boolean) => void) => {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
};
