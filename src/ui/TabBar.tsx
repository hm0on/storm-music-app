/* The phone's tabs: a floating liquid-glass bar at the bottom. The selection is a glass droplet
   that springs to the chosen tab; press and slide along the bar and it follows the finger,
   swelling a little, and lands on the tab where the finger lifts (as on iOS).
   A tap sends the droplet on its way first and opens the tab a frame later: the new page is
   built while the droplet already glides (on its own layer), so the glide never stutters. */
import { useEffect, useRef, useState } from 'react';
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
const SLIDE_PX = 8; // a press that moves further than this is a slide, not a tap

/** The tab a view belongs to: an artist, album or playlist page is part of the library. */
export const tabOf = (v: View): View => (v === 'artist' || v === 'album' || v === 'playlist' ? 'library' : v);

export const TabBar = () => {
  const { store } = useApp();
  const t = useT();
  const view = usePlayer((s) => s.view);
  const selected = Math.max(0, TABS.findIndex(([v]) => v === tabOf(view)));
  const bar = useRef<HTMLElement>(null);
  // a slide along the bar (the droplet follows the finger); null when not sliding
  const [drag, setDrag] = useState<{ dx: number; index: number } | null>(null);
  // where a tap is sending the droplet, before the tab itself opens
  const [landing, setLanding] = useState<number | null>(null);
  const press = useRef<{ x: number; id: number } | null>(null);
  useEffect(() => { setLanding(null); }, [selected]);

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
    if (store.getState().view === v) return setLanding(null);
    setLanding(i);
    // two frames: the droplet's glide is on screen before the new page is built
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (store.getState().view !== v) store.getState().setView(v);
      else setLanding(null);
    }));
  };

  const index = drag?.index ?? landing ?? selected;
  return (
    <nav className="tabbar lg" ref={bar} aria-label={t('navigation')} data-pressed={drag ? 'true' : undefined}
      style={{ '--i': index, '--dx': drag ? `${drag.dx}px` : undefined } as React.CSSProperties}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = { x: e.clientX, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        // a tap leaves the droplet where it is; a slide picks it up
        if (drag || Math.abs(e.clientX - p.x) > SLIDE_PX) setDrag(at(e.clientX));
      }}
      onPointerUp={(e) => {
        if (!press.current || press.current.id !== e.pointerId) return;
        press.current = null;
        setDrag(null);
        go(at(e.clientX).index);
      }}
      onPointerCancel={() => { press.current = null; setDrag(null); }}>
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
