/* Windows: the system frame is off (tauri.windows.conf.json), so the window draws its own
   minimise, maximise/restore and close in the top-right corner, in the app's own colours.
   The window is dragged by its background (data-tauri-drag-region), double-click maximises. */
import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useT } from './context';

const IS_APP = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const platform = typeof navigator === 'undefined' ? '' : (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent;
/** The app on Windows; in the browser demo `?win` shows the controls too, for a look. */
export const WIN_CHROME = (IS_APP && /Win/i.test(platform)) || (import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('win'));

const win = () => (IS_APP ? getCurrentWindow() : null);

// the layout keeps the corner free for the controls
if (WIN_CHROME && typeof document !== 'undefined') document.documentElement.dataset.winChrome = '';

export const WindowControls = () => {
  const t = useT();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const w = win();
    if (!w) return;
    let off: (() => void) | undefined;
    const sync = () => { void w.isMaximized().then(setMaximized).catch(() => {}); };
    sync();
    void w.onResized(sync).then((u) => { off = u; });
    return () => off?.();
  }, []);

  return (
    <div className="winctl" role="group" aria-label={t('windowControls')}>
      <button className="winctl__btn" type="button" aria-label={t('winMinimize')} title={t('winMinimize')}
        onClick={() => void win()?.minimize()}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5.5h10" /></svg>
      </button>
      <button className="winctl__btn" type="button" aria-label={t(maximized ? 'winRestore' : 'winMaximize')} title={t(maximized ? 'winRestore' : 'winMaximize')}
        onClick={() => void win()?.toggleMaximize()}>
        {maximized ? (
          <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5V0.5h7v7h-2" /><rect className="winctl__box" x="0.5" y="2.5" width="7" height="7" /></svg>
        ) : (
          <svg viewBox="0 0 10 10" aria-hidden="true"><rect className="winctl__box" x="0.5" y="0.5" width="9" height="9" /></svg>
        )}
      </button>
      <button className="winctl__btn winctl__btn--close" type="button" aria-label={t('winClose')} title={t('winClose')}
        onClick={() => void win()?.close()}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0.5 0.5l9 9M9.5 0.5l-9 9" /></svg>
      </button>
    </div>
  );
};
