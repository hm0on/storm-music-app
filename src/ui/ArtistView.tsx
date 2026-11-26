import { serviceOf, type ServiceName } from '../player/services';
import type { Source } from '../player/ports';
import { ServiceBadge } from './ServiceBadge';
import { ServiceLogo } from './ServiceLogo';
import { useEffect, useState } from 'react';
import type { Album, ArtistPage } from '../player/ports';
import { current } from '../player/queue';
import { useApp, usePlayer, useT } from './context';
import { QueueRow } from './Views';
import type { StringKey } from '../i18n';

/** Two ranked lists taking turns: a1, b1, a2, b2… (no duplicates by id). */
const interleave = <T extends { id: string }>(a: T[], b: T[]) => {
  const out: T[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    for (const x of [a[i], b[i]]) if (x && !seen.has(x.id)) { seen.add(x.id); out.push(x); }
  }
  return out;
};

const KIND: Record<string, StringKey> = { single: 'single', compilation: 'compilation', podcast: 'podcast' };

const Avatar = ({ url, className }: { url: string | null; className: string }) =>
  url ? <img className={className} src={url} alt="" draggable={false} /> : <span className={`${className} art-empty`} aria-hidden="true" />;

/* An artist's page, like Yandex Music's: header with listeners, popular tracks, albums, similar artists. */
export const ArtistView = () => {
  const { store, source } = useApp();
  const t = useT();
  const lang = usePlayer((s) => s.lang);
  const id = usePlayer((s) => s.artistId);
  const queue = usePlayer((s) => s.queue);
  const currentId = queue ? current(queue).id : null;
  const [page, setPage] = useState<ArtistPage | null>(null);
  const [failed, setFailed] = useState(false);
  const s = store.getState;
  const services = usePlayer((st) => st.services);
  // the same artist on the other service (same name), shown under their popular tracks
  const [twin, setTwin] = useState<ArtistPage | null>(null);
  const here = page ? serviceOf(page.artist.id) : null;
  const other: ServiceName | null = here === 'yandex' ? 'soundcloud' : here === 'soundcloud' ? 'yandex' : null;
  const otherOn = other !== null && services[other].connected;
  useEffect(() => {
    setTwin(null);
    const multi = source as Source & { searchIn?: (sv: ServiceName, q: string) => Promise<{ artists: { id: string; name: string }[] }> };
    if (!page || !other || !otherOn || !multi.searchIn) return;
    let alive = true;
    const same = (a: string) => a.toLowerCase().replace(/\s+/g, ' ').trim();
    multi.searchIn(other, page.artist.name)
      .then((r) => {
        const match = r.artists.find((a) => same(a.name) === same(page.artist.name));
        return match ? source.artist(match.id) : null;
      })
      .then((p) => { if (alive && p && p.popular.length) setTwin(p); })
      .catch(() => { /* quietly: this page is fine without it */ });
    return () => { alive = false; };
  }, [page, other, otherOn, source]);

  // with the artist on both services: All (both mixed) or one service's own page
  const [tab, setTab] = useState<'all' | ServiceName>('all');
  useEffect(() => setTab('all'), [id]);
  const pages = page && twin && here && other ? ({ [here]: page, [other]: twin } as Record<ServiceName, ArtistPage>) : null;
  const shown: ArtistPage | null = !page ? null : !pages ? page : tab === 'all' ? {
    ...page,
    // each service ranks by its own popularity: take turns, first of each, then second…
    popular: interleave(pages.yandex.popular, pages.soundcloud.popular),
    albums: [...pages.yandex.albums, ...pages.soundcloud.albums],
    similar: pages.yandex.similar.length ? pages.yandex.similar : pages.soundcloud.similar,
  } : pages[tab];

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setPage(null);
    setFailed(false);
    source.artist(id)
      .then((p) => alive && setPage(p))
      .catch((e) => {
        if (!alive) return;
        setFailed(true);
        s().fail(e);
      });
    return () => { alive = false; };
  }, [id, source, s]);

  const number = new Intl.NumberFormat(lang === 'ru' ? 'ru-RU' : 'en-US');
  const albumMeta = (a: Album) => [a.year, a.kind && KIND[a.kind] ? t(KIND[a.kind]) : null].filter(Boolean).join(' · ');

  return (
    <section className="view artist" data-view="artist" aria-labelledby="h-artist">
      <button className="back-btn" type="button" onClick={() => s().goBack()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 6-6 6 6 6" /></svg>
        {t('back')}
      </button>

      {!shown ? (
        <p className="view__sub artist__loading">{failed ? t('errorNetwork') : t('loading')}</p>
      ) : (
        <>
          <header className="artist__head">
            {pages && (
              <div className="seg artist__sources" role="radiogroup" aria-label={t('services')}>
                {(['all', 'yandex', 'soundcloud'] as const).map((k) => (
                  <button key={k} className="seg__btn" type="button" role="radio" aria-checked={tab === k}
                    aria-label={k === 'all' ? t('allServices') : t(k === 'yandex' ? 'yandexMusic' : 'soundcloud')}
                    title={k === 'all' ? t('allServices') : t(k === 'yandex' ? 'yandexMusic' : 'soundcloud')}
                    onClick={() => setTab(k)}>
                    {k === 'all' ? t('allServices') : <ServiceLogo service={k} className="artist__logo" />}
                  </button>
                ))}
              </div>
            )}
            <Avatar url={shown.artist.coverUrl} className="artist__avatar" />
            <div className="artist__info">
              <p className="view__label artist__kicker">{t('artist')}</p>
              <h2 className="artist__name" id="h-artist">{shown.artist.name} <ServiceBadge id={shown.artist.id} /></h2>
              <p className="artist__stats">
                {[
                  shown.listeners !== null ? t('listeners', number.format(shown.listeners), shown.listeners) : null,
                  shown.likes !== null ? t('likesCount', number.format(shown.likes), shown.likes) : null,
                  shown.genres.slice(0, 3).join(', ') || null,
                ].filter(Boolean).join(' · ')}
              </p>
              <div className="artist__actions">
                <button className="pill pill--primary" type="button" disabled={!shown.popular.length}
                  onClick={() => s().playList(shown.popular, 0, 'artist')}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path className="fill" d="M8 5.4v13.2a.7.7 0 0 0 1.06.6l10.4-6.6a.7.7 0 0 0 0-1.2L9.06 4.8A.7.7 0 0 0 8 5.4Z" /></svg>
                  {t('listen')}
                </button>
                <button className="pill" type="button" onClick={() => void (serviceOf(shown.artist.id) === 'soundcloud'
                  ? shown.popular[0] && s().playTrackWave(shown.popular[0])
                  : s().startWave([`artist:${shown.artist.id}`]))}>
                  {t('artistWave')}
                </button>
              </div>
            </div>
          </header>

          {shown.popular.length > 0 && (
            <>
              <p className="view__label">{t('popularTracks')}</p>
              <ol className="rows rows--numbered">
                {shown.popular.map((tr, i) => (
                  <QueueRow key={tr.id} track={tr} now={tr.id === currentId} onPlay={() => s().playList(shown.popular, i, 'artist')} />
                ))}
              </ol>
            </>
          )}

          {shown.albums.length > 0 && (
            <>
              <p className="view__label">{t('albums')}</p>
              <ul className="lib">
                {shown.albums.map((a) => (
                  <li key={a.id}>
                    <button className="tile" type="button" aria-label={t('openAlbum', a.title)} onClick={() => s().openAlbum(a.id)}>
                      <Avatar url={a.coverUrl} className="tile__art" />
                      <span className="tile__title">{a.title}</span>
                      <span className="tile__artist">{albumMeta(a)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {shown.similar.length > 0 && (
            <>
              <p className="view__label">{t('similarArtists')}</p>
              <ul className="artist__similar">
                {shown.similar.map((a) => (
                  <li key={a.id}>
                    <button className="similar" type="button" onClick={() => s().openArtist(a.id)}>
                      <Avatar url={a.coverUrl} className="similar__avatar" />
                      <span className="similar__name">{a.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
};
