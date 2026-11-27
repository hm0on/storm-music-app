import { forwardRef } from 'react';
import type { View } from '../player/store';
import { current } from '../player/queue';
import { usePlayer, useApp, useT } from './context';
import { LibraryIcon, NowIcon, QueueIcon, SettingsIcon, SidebarIcon } from './Icons';
import type { StringKey } from '../i18n';

/* Built from pixels like the rest of the player: a lightning bolt + "STORM" in a 5×7 grid. */
const LOGO: Record<string, string[]> = {
  bolt: ['...###', '..###.', '.###..', '######', '..###.', '.###..', '###...', '##....', '#.....'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
};
const PX = 0.8;
const pixels = (rows: string[], ox: number, oy: number) =>
  rows.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? <rect key={`${x}-${y}`} x={ox + x} y={oy + y} width={PX} height={PX} /> : null)));

export const Logo = () => {
  const width = 9 + 'STORM'.length * 6 - 1;
  return (
    <svg className="logo" role="img" aria-label="Storm" viewBox={`0 0 ${width} 9`} style={{ width: width * 2.5, height: 9 * 2.5 }}>
      <g className="logo__bolt">{pixels(LOGO.bolt, 0, 0)}</g>
      {[...'STORM'].map((ch, i) => <g key={ch + i} className="logo__word">{pixels(LOGO[ch], 9 + i * 6, 1)}</g>)}
    </svg>
  );
};

const NAV: [View, StringKey, () => React.JSX.Element][] = [
  ['now', 'nowPlaying', NowIcon],
  ['library', 'library', LibraryIcon],
  ['queue', 'queue', QueueIcon],
  ['settings', 'settings', SettingsIcon],
];

export const Sidebar = () => {
  const { store } = useApp();
  const t = useT();
  const open = usePlayer((s) => s.sidebar);
  const view = usePlayer((s) => s.view);
  const queue = usePlayer((s) => s.queue);
  const track = queue ? current(queue) : null;
  const s = store.getState;

  return (
    <nav className="sidebar" id="sidebar" aria-label={t('navigation')} inert={!open}>
      <div className="sidebar__inner" data-tauri-drag-region>
        <div className="sidebar__head" data-tauri-drag-region>
          <p className="sidebar__title"><Logo /></p>
          <button className="icon-btn icon-btn--sm" type="button" aria-label={t('hideSidebar')} onClick={() => s().toggleSidebar()}>
            <SidebarIcon />
          </button>
        </div>
        <ul className="nav" role="list">
          {NAV.map(([v, key, Icon]) => (
            <li key={v}>
              <button className="nav__item" type="button" aria-current={view === v ? 'page' : undefined} onClick={() => s().setView(v)}>
                <Icon />
                <span>{t(key)}</span>
              </button>
            </li>
          ))}
        </ul>
        {track && (
          <button className="mini" type="button" onClick={() => s().setView('now')}>
            {track.coverUrl ? <img className="mini__art" src={track.coverUrl} alt="" width={44} height={44} /> : <span className="mini__art art-empty" />}
            <span className="mini__text">
              <span className="mini__title">{track.title}</span>
              <span className="mini__artist">{track.artists.join(', ')}</span>
            </span>
          </button>
        )}
      </div>
    </nav>
  );
};

export const MenuButton = forwardRef<HTMLButtonElement>((_, ref) => {
  const { store } = useApp();
  const t = useT();
  const open = usePlayer((s) => s.sidebar);
  return (
    <button className="menu-btn glass-surface" ref={ref} type="button" aria-expanded={open} aria-controls="sidebar"
      aria-label={t('showSidebar')} inert={open} onClick={() => store.getState().toggleSidebar()}>
      <SidebarIcon />
    </button>
  );
});
