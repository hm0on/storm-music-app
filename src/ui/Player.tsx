import { useWallDim, useWallpaper, WALL_DIM } from './wallpaper';
import { SPIKY_GRID } from '../visual/mascot';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isStringKey } from '../i18n';
import { current } from '../player/queue';
import { MAC_OVERLAY, useApp, usePlayer, useT } from './context';
import { NowPlaying, type NowRefs } from './NowPlaying';
import { Search, type SearchRefs } from './Search';
import { MenuButton, Sidebar } from './Sidebar';
import { Lyrics } from './Lyrics';
import { Transport, type TransportRefs } from './Transport';
import { WaveControl, type WaveRefs } from './WaveControl';
import { useVisual, type LensHosts } from './useVisual';
import { ArtistView } from './ArtistView';
import { CollectionView } from './CollectionView';
import { LibraryView, QueueView, SettingsView } from './Views';
import { DoraVideo } from './DoraVideo';

const IDLE_MS = 3000;
const TOAST_MS = 4200;

const isTyping = (n: Element | null) => n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement || (n as HTMLElement | null)?.isContentEditable;
const isControl = (n: Element | null) => n instanceof HTMLButtonElement || n?.getAttribute('role') === 'slider';

export const Player = () => {
  const { store, engine } = useApp();
  const t = useT();
  const view = usePlayer((s) => s.view);
  const sidebar = usePlayer((s) => s.sidebar);
  const queue = usePlayer((s) => s.queue);
  const toast = usePlayer((s) => s.toast);
  const lyricsOpen = usePlayer((s) => s.lyricsOpen);
  const track = queue ? current(queue) : null;
  const wall = useWallpaper();
  const wallDim = useWallDim();
  const dora = usePlayer((s) => s.dora);

  const art = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLElement>(null);
  const transport = useRef<HTMLDivElement>(null);
  const now = useRef<NowRefs>({ cover: null, img: null, meta: null, title: null, artist: null });
  const searchRefs = useRef<SearchRefs>({ field: null, panel: null });
  const lensRefs = useRef<TransportRefs>({ play: null, volume: null });
  const waveRefs = useRef<WaveRefs>({ button: null, panel: null });
  const menu = useRef<HTMLButtonElement>(null);
  const actor = useRef<HTMLCanvasElement>(null);
  const shadow = useRef<HTMLDivElement>(null);
  const seekDragging = useRef(false);
  // lens hosts are read lazily by the visual loop, so they follow re-mounted elements
  const hosts = useRef<LensHosts>({
    get play() { return lensRefs.current.play; },
    get volume() { return lensRefs.current.volume; },
    get menu() { return menu.current; },
    get field() { return searchRefs.current.field; },
    get panel() { return searchRefs.current.panel; },
    get waveButton() { return waveRefs.current.button; },
    get wavePanel() { return waveRefs.current.panel; },
    get actor() { return actor.current; },
    get shadow() { return shadow.current; },
  });

  useVisual({ store, engine, art, stage, now, hosts, transport, seekDragging });

  /* pointer idling: inactivity hides the pointer; controls fade in once after load */
  const [shown, setShown] = useState(false);
  const [idle, setIdle] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const idleTimer = useRef(0);
  useEffect(() => { const id = window.setTimeout(() => setShown(true), 450); return () => window.clearTimeout(id); }, []);
  const poke = useCallback(() => {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), IDLE_MS);
  }, []);
  useEffect(() => {
    let last = { x: -1, y: -1 };
    const move = (e: PointerEvent) => {
      if (e.clientX === last.x && e.clientY === last.y) return;
      last = { x: e.clientX, y: e.clientY };
      poke();
    };
    document.addEventListener('pointermove', move, { passive: true });
    return () => document.removeEventListener('pointermove', move);
  }, [poke]);

  /* keyboard shortcuts (⌘K and Esc live in Search) */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = store.getState();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        s.toggleSidebar();
        return;
      }
      poke();
      const target = document.activeElement;
      if (isTyping(target) || e.metaKey || e.ctrlKey || e.altKey || isControl(target)) return;
      if (e.key === ' ') {
        e.preventDefault();
        s.togglePlay();
      } else if (e.key === 'm' || e.key === 'M') {
        s.toggleMute();
      } else if (e.key === 'l' || e.key === 'L') {
        void s.toggleLike();
      } else if (e.key === 't' || e.key === 'T') {
        s.toggleLyrics();
      } else if (e.key === 'd' || e.key === 'D') {
        void s.dislike();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        s.seekTo(engine.currentTime() + (e.key === 'ArrowRight' ? 5 : -5));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [store, engine, poke]);

  /* toasts fade on their own */
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => store.getState().showToast(''), TOAST_MS);
    return () => window.clearTimeout(id);
  }, [toast, store]);

  // Dora mode turns the whole interface pink (see [data-dora] in the styles)
  useEffect(() => {
    if (dora === 'off') delete document.documentElement.dataset.dora;
    else document.documentElement.dataset.dora = dora;
  }, [dora]);

  useEffect(() => {
    document.title = track ? `${track.title} — ${track.artists.join(', ')}` : 'Storm';
  }, [track]);

  const active = !idle || searchOpen || view !== 'now';
  return (
    <div className="player" data-idle={String(!active)} data-sidebar={sidebar ? 'open' : 'closed'} data-mac-overlay={MAC_OVERLAY || undefined}
      data-wall={wall ? 'on' : undefined} style={wall ? ({ '--wall-dim': WALL_DIM[wallDim] } as React.CSSProperties) : undefined}>
      {wall && <div className="wallpaper" style={{ backgroundImage: `url("${wall.url}")` }} aria-hidden="true" />}
      <canvas className="art" ref={art} aria-hidden="true" data-tauri-drag-region />
      <Sidebar />
      <MenuButton ref={menu} />
      <main className="stage" ref={stage} data-view={view} data-lyrics={lyricsOpen && view === 'now' ? 'on' : undefined} aria-label={t('player')} data-tauri-drag-region>
        <NowPlaying ref={now} />
        {view === 'now' && lyricsOpen && track && <Lyrics />}
        {/* Spiky when it leaves its button to hop along the lyrics: above the lyrics, under every panel */}
        <div className="spiky-shadow" ref={shadow} aria-hidden="true" />
        <canvas className="spiky spiky--actor" ref={actor} width={SPIKY_GRID.w} height={SPIKY_GRID.h} aria-hidden="true" />
        {view === 'library' && <LibraryView />}
        {view === 'queue' && <QueueView />}
        {view === 'settings' && <SettingsView />}
        {view === 'artist' && <ArtistView />}
        {view === 'album' && <CollectionView kind="album" />}
        {view === 'playlist' && <CollectionView kind="playlist" />}
        <p className="sr-only" aria-live="polite">{track ? t('announce', track.title, track.artists.join(', ')) : ''}</p>
        <Search ref={searchRefs} onOpenChange={setSearchOpen} />
        {view === 'now' && <WaveControl ref={waveRefs} />}
        <Transport ref={transport} visible={shown} lensRefs={lensRefs.current}
          onSeekDrag={(on) => { seekDragging.current = on; }} />
        <DoraVideo />
      </main>
      <p className="toast" role="status" aria-live="polite" data-show={String(Boolean(toast))}>
        {toast && isStringKey(toast) ? t(toast) : toast}
      </p>
    </div>
  );
};
