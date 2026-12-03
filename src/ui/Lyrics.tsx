import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { fetchTimedLyrics, layoutLyrics, type KineticLine } from '../player/kineticLyrics';
import { lineAt, sungAt, type TimedLyricLine } from '../player/lrc';
import type { Engine } from '../player/ports';
import { current } from '../player/queue';
import type { PlayerStore } from '../player/store';
import { useApp, usePlayer, useT } from './context';
import { isShown, onShownChange } from './shown';

type Mode = 'kinetic' | 'list';
type LyricsResult = { id: string; lines: TimedLyricLine[]; error?: boolean };
type Frame = { index: number; line: number; word: number; previous: number; done: boolean; motion: boolean; enterFrom: number };
const INITIAL_FRAME: Frame = { index: -1, line: -1, word: -1, previous: -1, done: false, motion: false, enterFrom: Infinity };
const MODE_KEY = 'storm:lyricPresentation';
const lyricsCache = new Map<string, TimedLyricLine[]>();

function useLyricClock(lines: KineticLine[], engine: Engine, store: PlayerStore, kinetic: boolean) {
  const [frame, setFrame] = useState(INITIAL_FRAME);
  useLayoutEffect(() => {
    let request = 0;
    let shown = INITIAL_FRAME;
    let lastTime = NaN;
    let initialized = false;

    function sample(animate: boolean) {
      const shift = (engine.outputLatency?.() ?? 0) + store.getState().visualOffsetMs / 1000;
      const time = engine.currentTime() - shift;
      const index = lineAt(lines, time);
      const line = lines[index];
      const longGap = line && time >= line.t + Math.max(7, Math.min(12, (line.words.at(-1)?.at ?? 0) + 2.4));
      // kinetic: a gap clears the stage; the list keeps the last sung line lit through it
      const active = kinetic ? (line?.text && !longGap ? index : -1) : sungAt(lines, index);
      const last = lines.at(-1);
      const done = !!last && time > last.next;
      const natural = animate && time >= lastTime && time - lastTime < 0.32;
      const interrupted = !natural && (shown.motion || shown.enterFrom < Infinity);
      let word = -1;
      if (kinetic && active >= 0) {
        while (word + 1 < line.words.length && line.words[word + 1].at <= time - line.t + 0.0001) word++;
      }

      const changedLine = index !== shown.index || active !== shown.line;
      if (!initialized || changedLine || word !== shown.word || done !== shown.done || interrupted) {
        let { motion, previous, enterFrom } = shown;
        if (changedLine) {
          motion = natural;
          previous = natural && active >= 0 && index === shown.index + 1 ? shown.line : -1;
          enterFrom = natural ? 0 : Infinity;
        } else if (natural && word > shown.word) {
          enterFrom = Math.min(enterFrom, shown.word + 1);
        }
        if (!natural) { motion = false; previous = -1; enterFrom = Infinity; }
        shown = { index, line: active, word, previous, done, motion, enterFrom };
        setFrame(shown);
      }
      initialized = true;
      lastTime = time;
    }

    function tick() {
      sample(true);
      request = requestAnimationFrame(tick);
    }

    function sync() {
      cancelAnimationFrame(request);
      sample(false);
      if (lines.length && isShown() && store.getState().playing) request = requestAnimationFrame(tick);
    }

    const unsubscribe = store.subscribe((state, old) => {
      if (state.playing !== old.playing || state.visualOffsetMs !== old.visualOffsetMs) sync();
      else if (state.elapsed !== old.elapsed && !state.playing) sample(false);
    });
    const unsubscribeShown = onShownChange(sync);
    sync();
    return () => { cancelAnimationFrame(request); unsubscribe(); unsubscribeShown(); };
  }, [lines, engine, store, kinetic]);
  return frame;
}

function useAmbientPulse(engine: Engine, light: RefObject<HTMLDivElement | null>, playing: boolean) {
  useEffect(() => {
    const layer = light.current;
    if (!layer || !playing) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let bins = new Float32Array(0);
    let strength = 0;
    let timer = 0;

    function sync() {
      clearInterval(timer);
      if (calm.matches || !isShown()) { layer?.style.removeProperty('opacity'); return; }
      timer = window.setInterval(() => {
        const analyser = engine.analyser?.();
        if (!analyser) return;
        if (bins.length !== analyser.frequencyBinCount) bins = new Float32Array(analyser.frequencyBinCount);
        const step = analyser.context.sampleRate / analyser.fftSize;
        const end = Math.min(bins.length, Math.max(2, Math.ceil(115 / step)));
        analyser.getFloatFrequencyData(bins);
        let bass = -100;
        for (let bin = 1; bin < end; bin++) bass = Math.max(bass, bins[bin]);
        const target = Math.max(0, Math.min(1, (bass + 60) / 40));
        strength += (target - strength) * (target > strength ? 0.55 : 0.24);
        if (layer) layer.style.opacity = (0.72 + strength * 0.27).toFixed(3);
      }, 55);
    }

    calm.addEventListener('change', sync);
    const unsubscribeShown = onShownChange(sync);
    sync();
    return () => {
      clearInterval(timer);
      calm.removeEventListener('change', sync);
      unsubscribeShown();
      layer.style.removeProperty('opacity');
    };
  }, [engine, light, playing]);
}

function KineticPhrase({ line, index, active = false, wordsShown = -1, motion, enterFrom = Infinity }: {
  line: KineticLine; index: number; active?: boolean; wordsShown?: number; motion: boolean; enterFrom?: number;
}) {
  return (
    <div className={active ? 'lyrics__line storm-kinetic__phrase' : 'storm-kinetic__phrase storm-kinetic__phrase--out'}
      aria-current={active || undefined} aria-hidden="true" data-i={index} data-t={line.t} data-next={line.next}
      data-layout={line.layout} data-motion={motion || undefined}
      style={{ '--travel': line.from, '--word-count': line.words.length } as CSSProperties}>
      {line.words.map((word, i) => <span key={i} className="storm-kinetic__word"
        data-spoken={!active || i <= wordsShown || undefined}
        data-fly={active && i >= enterFrom && i <= wordsShown || undefined}
        data-focus={i === line.focus || undefined}>{word.text}</span>)}
    </div>
  );
}

const centerLine = (box: HTMLElement, list: HTMLOListElement, row: HTMLElement) => {
  list.style.transform = `translateY(${Math.round(box.clientHeight / 2 - row.offsetTop - row.offsetHeight / 2)}px)`;
};

export const Lyrics = () => {
  const { store, source, engine, fake = false } = useApp();
  const t = useT();
  const queue = usePlayer((s) => s.queue);
  const playing = usePlayer((s) => s.playing);
  const track = queue ? current(queue) : null;
  const trackId = track?.id;
  const [mode, setMode] = useState<Mode>(() => {
    try { return localStorage.getItem(MODE_KEY) === 'list' ? 'list' : 'kinetic'; }
    catch { return 'kinetic'; }
  });
  const [result, setResult] = useState<LyricsResult | null>(null);
  const [retry, setRetry] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const light = useRef<HTMLDivElement>(null);
  const kinetic = mode === 'kinetic';
  const selected = result?.id === trackId ? result : null;
  const lines = useMemo(() => layoutLyrics(selected?.lines ?? []), [selected]);
  const frame = useLyricClock(lines, engine, store, kinetic);
  useAmbientPulse(engine, light, kinetic && playing);

  useEffect(() => {
    if (!track) return;
    const cached = lyricsCache.get(track.id);
    if (cached) { setResult({ id: track.id, lines: cached }); return; }
    const controller = new AbortController();
    fetchTimedLyrics(source, track, controller.signal, fake).then((lines) => {
      if (controller.signal.aborted) return;
      const oldest = lyricsCache.keys().next().value;
      if (lyricsCache.size >= 120 && oldest !== undefined) lyricsCache.delete(oldest);
      lyricsCache.set(track.id, lines);
      setResult({ id: track.id, lines });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ id: track.id, lines: [], error: true });
    });
    return () => controller.abort();
  }, [trackId, source, fake, retry]);

  useLayoutEffect(() => {
    const container = box.current;
    const rows = list.current;
    if (!container || !rows) return;
    const center = () => {
      const item = rows.querySelector('[aria-current]') ?? rows.firstElementChild;
      const row = item?.closest('li');
      if (row) centerLine(container, rows, row);
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(container);
    observer.observe(rows);
    return () => observer.disconnect();
  }, [frame.line, lines, kinetic]);

  const seek = (time: number) => store.getState().seekTo(time);
  const choose = (next: Mode) => {
    setMode(next);
    try { localStorage.setItem(MODE_KEY, next); } catch { /* presentation is already updated */ }
  };
  const message = !selected ? t('loading') : selected.error ? t('lyricError') : !lines.length ? t('lyricNoSync') : '';
  const active = lines[frame.line];
  const exiting = playing && frame.motion ? lines[frame.previous] : null;
  const next = lines.slice(Math.max(0, frame.index + 1)).find((line) => line.text);
  const status = (
    <div className="storm-lyric-status" role="status">{message}
      {selected?.error && <button type="button" onClick={() => { setResult(null); setRetry(retry + 1); }}>{t('lyricRetry')}</button>}
    </div>
  );

  return <>
    <div className="storm-lyric-mode" role="group" aria-label={t('lyricPresentation')}>
      <button type="button" aria-pressed={kinetic} onClick={() => choose('kinetic')}>{t('lyricKinetic')}</button>
      <button type="button" aria-pressed={!kinetic} onClick={() => choose('list')}>{t('lyricList')}</button>
    </div>
    {kinetic ? (
      <section className="lyrics storm-kinetic" aria-label={t('lyricScene')} data-kinetic-track={trackId}
        data-done={frame.done || undefined}>
        <div className="storm-kinetic__light" ref={light} aria-hidden="true" />
        <div className="storm-kinetic__sequence">
          {active && <span className="sr-only">{active.text}</span>}
          {exiting && <KineticPhrase key={`out-${frame.previous}`} line={exiting} index={frame.previous} motion />}
          {active && <KineticPhrase key={`in-${frame.line}`} line={active} index={frame.line} active
            wordsShown={frame.word} motion={playing && frame.motion} enterFrom={playing ? frame.enterFrom : Infinity} />}
          {!active && <div className="storm-kinetic__interlude">{message && status}{track && <p>{track.title}</p>}</div>}
        </div>
        {next && !message && <button className="storm-kinetic__next" type="button" aria-label={t('lyricNext', next.text)}
          onClick={() => {
            const shift = (engine.outputLatency?.() ?? 0) + store.getState().visualOffsetMs / 1000;
            seek(Math.min(next.next - 0.005, next.t + Math.max(0, shift) + 0.03));
          }}>{next.text}</button>}
      </section>
    ) : (
      <div className="lyrics" ref={box} aria-live="off" data-done={frame.done || undefined}>
        {message ? status : <ol className="lyrics__list" ref={list}>
          {lines.map((line, i) => line.text && (
            <li key={line.t}>
              <button className="lyrics__line" type="button" data-i={i} data-t={line.t} data-next={line.next}
                aria-current={i === frame.line || undefined} data-near={Math.abs(i - frame.line) === 1 || undefined}
                onClick={() => seek(line.t)} onFocus={(event) => {
                  const row = event.currentTarget.closest('li');
                  if (box.current && list.current && row) centerLine(box.current, list.current, row);
                }}>{line.text}</button>
            </li>
          ))}
        </ol>}
      </div>
    )}
  </>;
};
