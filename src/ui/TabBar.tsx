/* The phone's tabs: a floating liquid-glass bar at the bottom. The selection is a glass droplet
   that springs to the chosen tab; press and slide along the bar and it follows the finger,
   swelling a little, and lands on the tab where the finger lifts (as on iOS). */
import { useRef, useState } from 'react';
import type { StringKey } from '../i18n';
import type { View } from '../player/store';
import { useApp, usePlayer, useT } from './context';
import { LibraryIcon, NowIcon, QueueIcon, SettingsIcon } from './Icons';

const TABS: [View, StringKey, () => React.JSX.Element][] = [
  ['now', 'tabNow', NowIcon],
  ['library', 'library', LibraryIcon],
  ['queue', 'queue', QueueIcon],
  ['settings', 'settings', SettingsIcon],
];
const PAD = 4; // the bar's inner padding, px

/** The tab a view belongs to: an artist, album or playlist page is part of the library. */
export const tabOf = (v: View): View => (v === 'artist' || v === 'album' || v === 'playlist' ? 'library' : v);

export const TabBar = () => {
  const { store } = useApp();
  const t = useT();
  const view = usePlayer((s) => s.view);
  const selected = Math.max(0, TABS.findIndex(([v]) => v === tabOf(view)));
  const bar = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<{ dx: number; index: number } | null>(null);

  const at = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    const slot = (r.width - 2 * PAD) / TABS.length;
    const x = clientX - r.left - PAD;
    return {
      dx: Math.min(Math.max(x - slot / 2, 0), slot * (TABS.length - 1)),
      index: Math.min(TABS.length - 1, Math.max(0, Math.floor(x / slot))),
    };
  };
  const go = (i: number) => {
    const v = TABS[i][0];
    if (store.getState().view !== v) store.getState().setView(v);
  };

  const index = drag?.index ?? selected;
  return (
    <nav className="tabbar lg" ref={bar} aria-label={t('navigation')} data-pressed={drag ? 'true' : undefined}
      style={{ '--i': index, '--dx': drag ? `${drag.dx}px` : undefined } as React.CSSProperties}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(at(e.clientX));
      }}
      onPointerMove={(e) => { if (drag) setDrag(at(e.clientX)); }}
      onPointerUp={(e) => {
        if (!drag) return;
        go(at(e.clientX).index);
        setDrag(null);
      }}
      onPointerCancel={() => setDrag(null)}>
      <span className="tabbar__drop" aria-hidden="true" />
      {TABS.map(([v, key, Icon], i) => (
        <button key={v} className="tabbar__tab" type="button" aria-current={i === selected ? 'page' : undefined}
          data-lit={i === index || undefined}
          // pointer taps are handled by the bar (they may slide); this is for the keyboard
          onClick={(e) => { if (e.detail === 0) go(i); }}>
          <Icon />
          <span>{t(key)}</span>
        </button>
      ))}
    </nav>
  );
};
