import { isShown, onShownChange } from './shown';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { lineAt, parseLrc, type LyricLine } from '../player/lrc';
import { current } from '../player/queue';
import { useApp, usePlayer, useT } from './context';

const cache = new Map<string, LyricLine[]>();
/** After the last line has been sung this long, the lyrics count as over. */
const LAST_LINE_S = 6;
const LYRICS_TICK_MS = 50;

/* Synced lyrics next to the cover: the line being sung is bright and centred, the rest dim;
   a click on a line jumps there. */
export const Lyrics = () => {
  const { store, source, engine } = useApp();
  const t = useT();
  const queue = usePlayer((s) => s.queue);
  const track = queue ? current(queue) : null;
  const [lines, setLines] = useState<LyricLine[] | null>(null);
  const [active, setActive] = useState(-1);
  const [done, setDone] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!track) return;
    const known = cache.get(track.id);
    if (known) {
      setLines(known);
      return;
    }
    let alive = true;
    setLines(null);
    source.lyrics(track.id)
      .then((lrc) => {
        const parsed = lrc ? parseLrc(lrc) : [];
        cache.set(track.id, parsed);
        if (alive) setLines(parsed);
      })
      .catch(() => alive && setLines([]));
    return () => { alive = false; };
  }, [track?.id, source]);

  // follow what is heard (the same clock shift as the visuals), 20 times a second is plenty;
  // nothing runs while the window cannot be seen
  useEffect(() => {
    if (!lines?.length) return;
    let timer = 0;
    const check = () => {
      const shift = (engine.outputLatency?.() ?? 0) + store.getState().visualOffsetMs / 1000;
      const time = engine.currentTime() - shift;
      setActive(lineAt(lines, time));
      setDone(time > lines[lines.length - 1].t + LAST_LINE_S);
    };
    const start = () => { check(); timer = window.setInterval(check, LYRICS_TICK_MS); };
    const stop = () => window.clearInterval(timer);
    const unsub = onShownChange((shown) => (shown ? start() : stop()));
    if (isShown()) start();
    return () => { stop(); unsub(); };
  }, [lines, engine, store]);

  // keep the current line in the middle of the column
  useLayoutEffect(() => {
    const el = list.current;
    const holder = box.current;
    if (!el || !holder) return;
    const line = el.children[Math.max(0, active)] as HTMLElement | undefined;
    const y = line ? holder.clientHeight / 2 - (line.offsetTop + line.offsetHeight / 2) : 0;
    el.style.transform = `translateY(${Math.round(y)}px)`;
  }, [active, lines]);

  return (
    <div className="lyrics" ref={box} aria-live="off" data-done={done || undefined}>
      {lines === null ? (
        <p className="lyrics__note">{t('loading')}</p>
      ) : !lines.length ? (
        <p className="lyrics__note">{t('noLyrics')}</p>
      ) : (
        <ol className="lyrics__list" ref={list}>
          {lines.map((l, i) => (
            <li key={`${i}-${l.t}`}>
              <button className="lyrics__line" type="button" data-i={i} data-t={l.t} data-next={lines[i + 1]?.t ?? l.t + LAST_LINE_S}
                aria-current={i === active || undefined}
                data-near={Math.abs(i - active) === 1 || undefined} onClick={() => store.getState().seekTo(l.t)}>
                {l.text}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};
