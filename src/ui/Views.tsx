import { useEffect, useState } from 'react';
import type { Playlist } from '../player/ports';
import { current, upcoming } from '../player/queue';
import type { Track } from '../player/types';
import type { ColorMode, Intensity, Lang, Quality, VisualStyle } from '../player/store';
import { fmt, IS_MAC, useApp, usePlayer, useT } from './context';
import { TrackArt } from './TrackArt';
import type { StringKey } from '../i18n';

const artistsOf = (t: Track) => t.artists.join(', ');

export const LibraryView = () => {
  const { store } = useApp();
  const t = useT();
  const likes = usePlayer((s) => s.likes);
  const history = usePlayer((s) => s.history);
  const queue = usePlayer((s) => s.queue);
  const currentId = queue ? current(queue).id : null;
  const { source } = useApp();
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null);
  useEffect(() => { if (!store.getState().likes) void store.getState().loadLikes(); }, [store]);
  useEffect(() => { source.playlists().then(setPlaylists).catch((e) => store.getState().fail(e)); }, [source, store]);

  return (
    <section className="view" data-view="library" aria-labelledby="h-library">
      <header className="view__head">
        <h2 className="view__title" id="h-library">{t('library')}</h2>
      </header>
      {playlists && playlists.length > 0 && (
        <>
          <p className="view__label">{t('playlists')}</p>
          <ul className="lib lib--playlists">
            {playlists.map((p) => (
              <li key={p.kind}>
                <button className="tile" type="button" aria-label={t('openPlaylist', p.title)} onClick={() => store.getState().openPlaylist(p.kind)}>
                  {p.coverUrl ? <img className="tile__art" src={p.coverUrl} alt="" loading="lazy" draggable={false} /> : <span className="tile__art art-empty" />}
                  <span className="tile__title">{p.title}</span>
                  <span className="tile__artist">{p.trackCount !== null ? t('tracksCount', p.trackCount) : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="view__label">{t('likedTracks')} · {likes ? likes.length : '…'}</p>
      <ul className="lib">
        {(likes ?? []).map((tr, i) => (
          <li key={tr.id}>
            <button className="tile" type="button" aria-current={tr.id === currentId || undefined}
              aria-label={t('playTrack', tr.title, artistsOf(tr))} onClick={() => store.getState().playList(likes!, i, 'likes')}>
              <TrackArt track={tr} className="tile__art" size={192} />
              <span className="tile__title">{tr.title}</span>
              <span className="tile__artist">{artistsOf(tr)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="view__label">{t('history')}</p>
      {history.length ? (
        <ol className="rows">
          {history.slice(0, 20).map((tr, i) => (
            <QueueRow key={tr.id} track={tr} now={tr.id === currentId} onPlay={() => store.getState().playList(history, i, 'history')} />
          ))}
        </ol>
      ) : <p className="rows__empty">{t('historyEmpty')}</p>}
    </section>
  );
};

export const QueueRow = ({ track, now, onPlay }: { track: Track; now: boolean; onPlay?: () => void }) => {
  const t = useT();
  return (
    <li>
      <button className={`row${now ? ' row--now' : ''}`} type="button" aria-current={now || undefined}
        aria-label={t('playTrack', track.title, artistsOf(track))} onClick={onPlay}>
        <TrackArt track={track} className="row__art" size={52} />
        <span className="row__text"><span className="row__title">{track.title}</span><span className="row__artist">{artistsOf(track)}</span></span>
        <span className="row__dur">{fmt(track.durationMs / 1000)}</span>
      </button>
    </li>
  );
};

export const QueueView = () => {
  const { store } = useApp();
  const t = useT();
  const queue = usePlayer((s) => s.queue);
  if (!queue) return null;
  const next = upcoming(queue);
  const jump = (track: Track) => {
    const q = store.getState().queue!;
    store.getState().jumpTo(q.tracks.findIndex((x) => x.id === track.id));
  };
  return (
    <section className="view view--narrow" data-view="queue" aria-labelledby="h-queue">
      <header className="view__head">
        <h2 className="view__title" id="h-queue">{t('queue')}</h2>
        {queue.context.kind === 'wave' && <p className="view__sub">{t('wave')}</p>}
      </header>
      <p className="view__label">{t('nowPlaying')}</p>
      <ul className="rows"><QueueRow track={current(queue)} now /></ul>
      <p className="view__label">{t('upNext')}</p>
      <ol className="rows">
        {next.length
          ? next.map((tr) => <QueueRow key={tr.id} track={tr} now={false} onPlay={() => jump(tr)} />)
          : <li className="rows__empty">{t('queueEnd')}</li>}
      </ol>
    </section>
  );
};

function Segmented<V extends string>({ label, id, value, options, onChange }: {
  label: string; id: string; value: V; options: [V, string, string?][]; onChange: (v: V) => void;
}) {
  const choose = (i: number, focus: boolean, group: HTMLElement) => {
    onChange(options[i][0]);
    if (focus) (group.querySelectorAll('[role="radio"]')[i] as HTMLElement)?.focus();
  };
  return (
    <div className="setting">
      <span className="setting__name" id={id}>{label}</span>
      <div className="seg" role="radiogroup" aria-labelledby={id} onKeyDown={(e) => {
        if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        const i = options.findIndex(([v]) => v === value);
        const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        choose((i + dir + options.length) % options.length, true, e.currentTarget);
      }}>
        {options.map(([v, text, aria], i) => (
          <button key={v} className="seg__btn" type="button" role="radio" aria-checked={v === value} tabIndex={v === value ? 0 : -1}
            aria-label={aria} onClick={(e) => choose(i, false, e.currentTarget.parentElement!)}>{text}</button>
        ))}
      </div>
    </div>
  );
}

export const SettingsView = ({ account }: { account?: React.ReactNode }) => {
  const { store } = useApp();
  const t = useT();
  const intensity = usePlayer((s) => s.intensity);
  const colorMode = usePlayer((s) => s.colorMode);
  const visualStyle = usePlayer((s) => s.visualStyle);
  const lang = usePlayer((s) => s.lang);
  const quality = usePlayer((s) => s.quality);
  const offset = usePlayer((s) => s.visualOffsetMs);
  const djMix = usePlayer((s) => s.djMix);
  const s = store.getState;
  const mod = IS_MAC ? '⌘' : 'Ctrl';
  const keys: [string[], StringKey][] = [
    [[t('kSpace')], 'kPlay'], [['←', '→'], 'kSeek'], [['M'], 'kMute'], [['L'], 'kLike'], [['D'], 'kDislike'], [['T'], 'kLyrics'],
    [[mod, 'K'], 'kSearch'], [[mod, 'B'], 'kSidebar'], [['Esc'], 'kClose'],
  ];
  return (
    <section className="view view--narrow" data-view="settings" aria-labelledby="h-settings">
      <header className="view__head"><h2 className="view__title" id="h-settings">{t('settings')}</h2></header>

      <div className="group">
        <p className="view__label">{t('visualizer')}</p>
        <Segmented<VisualStyle> label={t('visualStyle')} id="lblStyle" value={visualStyle} onChange={(v) => s().setVisualStyle(v)}
          options={[['pixels', t('stylePixels')], ['blob', t('styleBlob')], ['liquid', t('styleLiquid')], ['echo', t('styleEcho')]]} />
        <Segmented<Intensity> label={t('intensity')} id="lblIntensity" value={intensity} onChange={(v) => s().setIntensity(v)}
          options={[['calm', t('calm')], ['normal', t('normal')], ['vivid', t('vivid')]]} />
        <Segmented<ColorMode> label={t('color')} id="lblColor" value={colorMode} onChange={(v) => s().setColorMode(v)}
          options={[['cover', t('fromCover')], ['amber', t('amberColor')]]} />
      </div>

      <div className="group">
        <p className="view__label">{t('sync')}</p>
        <div className="setting">
          <span className="setting__name" title={t('visualOffsetHint')}>{t('visualOffset')}</span>
          <div className="seg stepper">
            <button className="seg__btn" type="button" aria-label={t('earlier')} onClick={() => s().setVisualOffset(offset - 20)}>−</button>
            <output className="stepper__value" aria-live="polite">{t('ms', offset)}</output>
            <button className="seg__btn" type="button" aria-label={t('later')} onClick={() => s().setVisualOffset(offset + 20)}>+</button>
          </div>
        </div>
      </div>

      <div className="group">
        <p className="view__label">{t('playback')}</p>
        <Segmented<'on' | 'off'> label={t('djMix')} id="lblMix" value={djMix ? 'on' : 'off'} onChange={(v) => s().setDjMix(v === 'on')}
          options={[['off', t('off')], ['on', t('on')]]} />
      </div>

      <div className="group">
        <p className="view__label">{t('quality')}</p>
        <Segmented<Quality> label={t('quality')} id="lblQuality" value={quality} onChange={(v) => s().setQuality(v)}
          options={[['lossless', t('lossless')], ['hq', t('high')], ['nq', t('normalQ')]]} />
      </div>

      <div className="group">
        <p className="view__label">{t('languageTitle')}</p>
        <Segmented<Lang> label={t('interface')} id="lblLang" value={lang} onChange={(v) => s().setLang(v)}
          options={[['en', 'EN', t('english')], ['ru', 'RU', t('russian')]]} />
      </div>

      {account}

      <div className="group">
        <p className="view__label">{t('shortcuts')}</p>
        <dl className="keys">
          {keys.map(([k, d]) => (
            <div key={d}><dt>{k.map((x) => <kbd key={x}>{x}</kbd>)}</dt><dd>{t(d)}</dd></div>
          ))}
        </dl>
      </div>
    </section>
  );
};
