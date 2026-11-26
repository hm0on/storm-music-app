import { useEffect, useRef, useState } from 'react';
import { current } from '../player/queue';
import { serviceOf } from '../player/services';
import { useApp, usePlayer, useT } from './context';
import { AddToListIcon } from './Icons';

/* "Add to playlist" next to the like button: a small menu of the user's playlists,
   with a field at the bottom to make a new one and add the track to it straight away. */
export const AddToPlaylist = ({ disabled }: { disabled: boolean }) => {
  const { store } = useApp();
  const t = useT();
  const all = usePlayer((s) => s.playlists);
  const service = usePlayer((s) => (s.queue ? serviceOf(current(s.queue)) : 'yandex'));
  // a track goes only into a playlist of its own service
  const playlists = all?.filter((p) => serviceOf(p.kind) === service) ?? null;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    if (!store.getState().playlists) void store.getState().loadPlaylists();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', down, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', down, true);
    };
  }, [open, store]);

  const add = (kind: string) => {
    setOpen(false);
    void store.getState().addToPlaylist(kind);
  };
  const createAndAdd = async () => {
    const p = await store.getState().createPlaylist(name, service);
    setName('');
    if (p) add(p.kind);
  };

  return (
    <div className="add-pl" ref={root}>
      <button className="icon-btn icon-btn--mode" type="button" disabled={disabled} aria-expanded={open} aria-haspopup="menu"
        aria-label={t('addToPlaylist')} data-tip={open ? undefined : t('addToPlaylist')} onClick={() => setOpen((o) => !o)}>
        <AddToListIcon />
      </button>
      {open && (
        <div className="add-pl__menu" role="menu" aria-label={t('addToPlaylist')}>
          <p className="add-pl__title">{t('addToPlaylist')}</p>
          <ul className="add-pl__list">
            {playlists === null && <li className="add-pl__empty">{t('loading')}</li>}
            {playlists?.length === 0 && <li className="add-pl__empty">{t('noPlaylists')}</li>}
            {playlists?.map((p) => (
              <li key={p.kind}>
                <button className="add-pl__item" type="button" role="menuitem" onClick={() => add(p.kind)}>
                  {p.coverUrl ? <img src={p.coverUrl} alt="" draggable={false} /> : <span className="art-empty" />}
                  <span className="add-pl__name">{p.title}</span>
                  <span className="add-pl__count">{p.trackCount ?? ''}</span>
                </button>
              </li>
            ))}
          </ul>
          <form className="add-pl__new" onSubmit={(e) => { e.preventDefault(); void createAndAdd(); }}>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80}
              placeholder={t('newPlaylist')} aria-label={t('playlistName')} />
            <button className="pill pill--accent" type="submit" disabled={!name.trim()}>{t('create')}</button>
          </form>
        </div>
      )}
    </div>
  );
};
