import { forwardRef, useLayoutEffect, useRef } from 'react';
import { marquee } from './marquee';
import { current } from '../player/queue';
import { useApp, usePlayer, useT } from './context';

export type NowRefs = { cover: HTMLElement | null; img: HTMLImageElement | null; meta: HTMLElement | null; title: HTMLElement | null; artist: HTMLElement | null };

/* The cover sits at the source of the ripple; rings are born at its edges. */
export const NowPlaying = forwardRef<NowRefs>((_, ref) => {
  const t = useT();
  const { store } = useApp();
  const queue = usePlayer((s) => s.queue);
  const track = queue ? current(queue) : null;
  const refs = (ref as React.RefObject<NowRefs>).current;
  const titleEl = useRef<HTMLHeadingElement | null>(null);
  const textEl = useRef<HTMLSpanElement | null>(null);

  // one line: measure whether the title fits, and how far to scroll it on hover if not
  useLayoutEffect(() => {
    const h = titleEl.current;
    const text = textEl.current;
    if (!h || !text) return;
    const measure = () => {
      const m = marquee(text.scrollWidth, h.clientWidth);
      h.dataset.overflow = String(m.overflow);
      h.style.setProperty('--marquee-shift', `${m.shift}px`);
      h.style.setProperty('--marquee-dur', `${m.duration}s`);
      if (m.overflow) h.title = track?.title ?? '';
      else h.removeAttribute('title');
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(h);
    return () => ro.disconnect();
  }, [track?.id, track?.title]);

  if (!track) return null;
  const artists = track.artists.join(', ');
  return (
    <>
      <figure className="cover is-in" key={`c-${track.id}`} ref={(n) => { refs.cover = n; }}>
        {track.coverUrl ? (
          <img className="cover__img" ref={(n) => { refs.img = n; }} src={track.coverUrl} crossOrigin="anonymous"
            alt={t('coverAlt', track.title, artists)} draggable={false} />
        ) : (
          <span className="cover__img art-empty" ref={() => { refs.img = null; }} role="img" aria-label={t('coverAlt', track.title, artists)} />
        )}
      </figure>
      <section className="meta is-in" key={`m-${track.id}`} ref={(n) => { refs.meta = n; }}>
        <h1 className="meta__title" ref={(n) => { refs.title = n; titleEl.current = n; }}>
          <span className="marquee__text" ref={textEl}>{track.title}</span>
        </h1>
        <p className="meta__artist" ref={(n) => { refs.artist = n; }}>
          {track.artists.map((name, i) => (
            <span key={`${name}-${i}`}>
              {i > 0 && ', '}
              {track.artistIds[i] ? (
                <button className="meta__link" type="button" aria-label={t('openArtist', name)}
                  onClick={() => store.getState().openArtist(track.artistIds[i])}>{name}</button>
              ) : name}
            </span>
          ))}
        </p>
      </section>
    </>
  );
});
