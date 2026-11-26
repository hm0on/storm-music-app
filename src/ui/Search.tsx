/* Search capsule (top centre of the main window), ported from prototype/js/app.js:
   hovering expands it, focus opens the results panel, ⌘K toggles, Esc closes. */
import { ServiceBadge } from './ServiceBadge';
import { forwardRef, useEffect, useRef, useState } from 'react';
import type { Artist } from '../player/ports';
import { current } from '../player/queue';
import type { Track } from '../player/types';
import { fmt, IS_MAC, useApp, usePlayer, useT } from './context';
import { SearchIcon } from './Icons';
import { TrackArt } from './TrackArt';

const LEAVE_GRACE_MS = 320;
const DEBOUNCE_MS = 250;

export type SearchRefs = { field: HTMLDivElement | null; panel: HTMLDivElement | null };
type Item = { kind: 'track'; track: Track; index: number } | { kind: 'artist'; artist: Artist };

export const Search = forwardRef<SearchRefs, { onOpenChange: (open: boolean) => void }>(({ onOpenChange }, ref) => {
  const { store, source } = useApp();
  const t = useT();
  const likes = usePlayer((s) => s.likes);
  const queue = usePlayer((s) => s.queue);
  const currentId = queue ? current(queue).id : null;
  const refs = (ref as React.RefObject<SearchRefs>).current;

  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [result, setResult] = useState<{ q: string; tracks: Track[]; artists: Artist[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const mode = useRef<'hover' | 'focus' | null>(null);
  const inside = useRef(false);
  const closeTimer = useRef(0);
  const returnFocus = useRef<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => onOpenChange(open), [open, onOpenChange]);

  // results: likes for an empty query, otherwise the source (debounced)
  const q = query.trim();
  useEffect(() => {
    if (!q) { setResult(null); setBusy(false); return; }
    setBusy(true);
    const timer = window.setTimeout(() => {
      source.search(q)
        .then((r) => setResult({ q, ...r }))
        .catch((e) => { setResult({ q, tracks: [], artists: [] }); store.getState().fail(e); })
        .finally(() => setBusy(false));
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [q, source, store]);

  const tracks = q ? (result?.q === q ? result.tracks : []) : likes ?? [];
  const artists = q && result?.q === q ? result.artists.slice(0, 4) : [];
  const items: Item[] = [...artists.map((artist) => ({ kind: 'artist' as const, artist })), ...tracks.map((track, index) => ({ kind: 'track' as const, track, index }))];
  const activeIndex = items.length ? Math.min(active, items.length - 1) : -1;

  const openSearch = (m: 'hover' | 'focus') => {
    window.clearTimeout(closeTimer.current);
    if (m === 'focus' || !mode.current) mode.current = m;
    setOpen(true);
  };

  const close = (restoreFocus = false) => {
    window.clearTimeout(closeTimer.current);
    mode.current = null;
    setOpen(false);
    setPanel(false);
    setQuery('');
    setActive(0);
    if (root.current?.contains(document.activeElement)) {
      const target = restoreFocus && returnFocus.current && document.contains(returnFocus.current) ? returnFocus.current : null;
      if (target) target.focus({ preventScroll: true });
      else input.current?.blur();
    }
    returnFocus.current = null;
  };

  const select = (item: Item | undefined) => {
    if (!item) return;
    close();
    // a found track starts its own wave: it first, similar ones after; the likes list plays as a list
    if (item.kind === 'track') {
      if (q) void store.getState().playTrackWave(tracks[item.index]);
      else store.getState().playList(tracks, item.index, 'likes');
    }
    else store.getState().openArtist(item.artist.id);
  };

  // ⌘K toggles, pointer outside closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (document.activeElement === input.current) close(true);
        else {
          const cur = document.activeElement as HTMLElement | null;
          if (cur && cur !== document.body) returnFocus.current = cur;
          openSearch('focus');
          input.current?.focus({ preventScroll: true });
          input.current?.select();
        }
      } else if (e.key === 'Escape' && mode.current) {
        close(true);
      }
    };
    const onDown = (e: PointerEvent) => {
      if (mode.current && !root.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown, true);
    };
  });

  if (!store.getState().likes && panel && !q) void store.getState().loadLikes();

  const label = q ? (busy ? t('searching') : t('matches', items.length)) : t('likedTracks');
  return (
    <div className="search" id="search" ref={root} data-open={String(open)}
      onPointerEnter={() => { inside.current = true; window.clearTimeout(closeTimer.current); if (!open) openSearch('hover'); }}
      onPointerLeave={() => {
        inside.current = false;
        if (mode.current === 'hover') {
          window.clearTimeout(closeTimer.current);
          closeTimer.current = window.setTimeout(() => { if (mode.current === 'hover' && !inside.current) close(); }, LEAVE_GRACE_MS);
        }
      }}
      onBlur={(e) => {
        if (e.relatedTarget && root.current?.contains(e.relatedTarget as Node)) return;
        requestAnimationFrame(() => { if (mode.current && !root.current?.contains(document.activeElement)) close(); });
      }}>
      <div className="search__field glass-surface" ref={(n) => { refs.field = n; }}
        onPointerDown={(e) => { if (e.target !== input.current) { e.preventDefault(); input.current?.focus({ preventScroll: true }); } }}>
        <SearchIcon />
        <input className="search__input" ref={input} type="text" role="combobox" aria-autocomplete="list"
          aria-expanded={panel} aria-controls="results" autoComplete="off" autoCapitalize="off" spellCheck={false}
          placeholder={t('searchPlaceholder')} aria-label={t('searchLabel')} value={query}
          aria-activedescendant={panel && activeIndex >= 0 ? `result-${activeIndex}` : undefined}
          onFocus={() => { openSearch('focus'); setPanel(true); }}
          onChange={(e) => { setQuery(e.target.value); setActive(0); setPanel(true); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setPanel(true);
              if (!items.length) return;
              const dir = e.key === 'ArrowDown' ? 1 : -1;
              setActive((activeIndex + dir + items.length) % items.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              select(items[activeIndex]);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close(true);
            }
          }} />
        <kbd className="search__kbd">{panel ? t('escHint') : IS_MAC ? '⌘K' : 'Ctrl K'}</kbd>
      </div>
      <div className="search__panel glass-surface" ref={(n) => { refs.panel = n; }} hidden={!panel}>
        <div className="search__scroll">
          <p className="search__label" hidden={!items.length && !busy}>{label}</p>
          <ul className="search__results" id="results" role="listbox" hidden={!items.length}
            onPointerDown={(e) => e.preventDefault()}
            onPointerMove={(e) => {
              const li = (e.target as HTMLElement).closest<HTMLElement>('.result');
              if (li) setActive(Number(li.dataset.pos));
            }}
            onClick={(e) => {
              const li = (e.target as HTMLElement).closest<HTMLElement>('.result');
              if (li) select(items[Number(li.dataset.pos)]);
            }}>
            {items.map((it, n) => (
              <li key={it.kind === 'track' ? `t-${it.track.id}` : `a-${it.artist.id}`} className={`result${it.kind === 'artist' ? ' result--artist' : ''}`}
                id={`result-${n}`} role="option" data-pos={n} aria-selected={n === activeIndex}
                ref={(node) => { if (node && n === activeIndex) node.scrollIntoView?.({ block: 'nearest' }); }}>
                {it.kind === 'track' ? (
                  <>
                    <TrackArt track={it.track} className="result__art" size={40} />
                    <span className="result__text"><span className="result__title">{it.track.title}</span><span className="result__artist"><ServiceBadge id={it.track.id} />{it.track.artists.join(', ')}</span></span>
                    <span className="result__meta">
                      {it.track.id === currentId && <span className="result__now">{t('nowPlaying')}</span>}
                      <span className="result__dur">{fmt(it.track.durationMs / 1000)}</span>
                    </span>
                  </>
                ) : (
                  <>
                    {it.artist.coverUrl ? <img className="result__art result__art--round" src={it.artist.coverUrl} alt="" width={40} height={40} /> : <span className="result__art result__art--round art-empty" />}
                    <span className="result__text"><span className="result__title">{it.artist.name}</span><span className="result__artist">{t('artist')}</span></span>
                  </>
                )}
              </li>
            ))}
          </ul>
          <p className="search__empty" role="status" hidden={Boolean(items.length) || busy || !q}>{q ? t('noResults', q) : ''}</p>
        </div>
      </div>
    </div>
  );
});
