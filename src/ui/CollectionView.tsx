import { useEffect, useState } from 'react';
import { current } from '../player/queue';
import type { Track } from '../player/types';
import { useApp, usePlayer, useT } from './context';
import { QueueRow } from './Views';

type Loaded = { title: string; coverUrl: string | null; artists: string[]; artistIds: string[]; year: number | null; tracks: Track[] };

/* An album or a playlist: cover, title, who made it, and its tracks. */
export const CollectionView = ({ kind }: { kind: 'album' | 'playlist' }) => {
  const { store, source } = useApp();
  const t = useT();
  const id = usePlayer((s) => (kind === 'album' ? s.albumId : s.playlistKind));
  const queue = usePlayer((s) => s.queue);
  const currentId = queue ? current(queue).id : null;
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const s = store.getState;

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setData(null);
    setFailed(false);
    const load = kind === 'album'
      ? source.album(id).then((p) => ({ title: p.album.title, coverUrl: p.album.coverUrl, artists: p.artists, artistIds: p.artistIds, year: p.album.year, tracks: p.tracks }))
      : Promise.all([source.playlists(), source.playlistTracks(id)]).then(([lists, tracks]) => {
        const p = lists.find((l) => l.kind === id);
        return { title: p?.title ?? '', coverUrl: p?.coverUrl ?? tracks[0]?.coverUrl ?? null, artists: [], artistIds: [], year: null, tracks };
      });
    load.then((d) => alive && setData(d)).catch((e) => {
      if (!alive) return;
      setFailed(true);
      s().fail(e);
    });
    return () => { alive = false; };
  }, [id, kind, source, s]);

  return (
    <section className="view artist" data-view={kind} aria-labelledby="h-collection">
      <button className="back-btn" type="button" onClick={() => s().goBack()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 6-6 6 6 6" /></svg>
        {t('back')}
      </button>
      {!data ? (
        <p className="view__sub artist__loading">{failed ? t('errorNetwork') : t('loading')}</p>
      ) : (
        <>
          <header className="artist__head">
            {data.coverUrl
              ? <img className="collection__cover" src={data.coverUrl} alt="" draggable={false} />
              : <span className="collection__cover art-empty" aria-hidden="true" />}
            <div className="artist__info">
              <p className="view__label artist__kicker">{t(kind === 'album' ? 'album' : 'playlist')}</p>
              <h2 className="artist__name collection__title" id="h-collection">{data.title}</h2>
              <p className="artist__stats">
                {data.artists.map((name, i) => (
                  <span key={`${name}-${i}`}>
                    {i > 0 && ', '}
                    {data.artistIds[i]
                      ? <button className="meta__link" type="button" onClick={() => s().openArtist(data.artistIds[i])}>{name}</button>
                      : name}
                    {i === data.artists.length - 1 && ' · '}
                  </span>
                ))}
                {[data.year, t('tracksCount', data.tracks.length)].filter(Boolean).join(' · ')}
              </p>
              <div className="artist__actions">
                <button className="pill pill--primary" type="button" disabled={!data.tracks.length}
                  onClick={() => s().playList(data.tracks, 0, kind)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path className="fill" d="M8 5.4v13.2a.7.7 0 0 0 1.06.6l10.4-6.6a.7.7 0 0 0 0-1.2L9.06 4.8A.7.7 0 0 0 8 5.4Z" /></svg>
                  {t('listen')}
                </button>
                <button className="pill" type="button" disabled={data.tracks.length < 2} onClick={() => {
                  s().playList(data.tracks, Math.floor(Math.random() * data.tracks.length), kind);
                  s().toggleShuffle();
                }}>{t('shuffle')}</button>
              </div>
            </div>
          </header>
          <ol className="rows rows--numbered">
            {data.tracks.map((tr, i) => (
              <QueueRow key={`${tr.id}-${i}`} track={tr} now={tr.id === currentId} onPlay={() => s().playList(data.tracks, i, kind)} />
            ))}
          </ol>
        </>
      )}
    </section>
  );
};
