import { useEffect, useRef, useState } from 'react';
import type { Playlist } from '../player/ports';
import { iconPath, PIXEL_ICONS } from './pixelIcons';
import { current, upcoming } from '../player/queue';
import type { Track } from '../player/types';
import type { ColorMode, DoraMode, Intensity, Lang, Quality, SpikyColor, SpikyFollow, VisualStyle } from '../player/store';
import { showDoraVideo } from './dora';
import { fmt, IS_MAC, useApp, usePlayer, useT } from './context';
import { TrackArt } from './TrackArt';
import type { StringKey } from '../i18n';
import { api, isTauri, type AudioOutput } from '../api';
import { favoritesKind, SC_WAVE, serviceOf, type ServiceName } from '../player/services';
import { ServicesSettings } from './LoginView';
import { ServiceBadge } from './ServiceBadge';
import { claudeCommand, setAgentsEnabled, useAgents } from './agents';
import { clearWallpaper, setWallDim, setWallpaperFile, useWallDim, useWallpaper, type WallDim } from './wallpaper';

/** The demo build (a plain browser) has no real services to sign in to. */
const fakeMode = !isTauri();

const artistsOf = (t: Track) => t.artists.join(', ');

export const LibraryView = () => {
  const { store } = useApp();
  const t = useT();
  const likes = usePlayer((s) => s.likes);
  const history = usePlayer((s) => s.history);
  const playlists = usePlayer((s) => s.playlists);
  const queue = usePlayer((s) => s.queue);
  const currentId = queue ? current(queue).id : null;
  const services = usePlayer((s) => s.services);
  // "Favorites" of each connected service sit with the playlists
  const favorites = (['yandex', 'soundcloud'] as const).filter((sv) => services[sv].connected);
  useEffect(() => { if (!store.getState().likes) void store.getState().loadLikes(); }, [store, services]);
  useEffect(() => { void store.getState().loadPlaylists(); }, [store, services.yandex.connected, services.soundcloud.connected]);

  return (
    <section className="view" data-view="library" aria-labelledby="h-library">
      <header className="view__head">
        <h2 className="view__title" id="h-library">{t('library')}</h2>
      </header>

      <p className="view__label">{t('history')}</p>
      {history.length ? (
        <ul className="strip">
          {history.slice(0, 24).map((tr, i) => (
            <li key={tr.id}>
              <button className="tile tile--small" type="button" aria-current={tr.id === currentId || undefined}
                aria-label={t('playTrack', tr.title, artistsOf(tr))} onClick={() => store.getState().playList(history, i, 'history')}>
                <TrackArt track={tr} className="tile__art" size={160} />
                <span className="tile__title">{tr.title}</span>
                <span className="tile__artist">{artistsOf(tr)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="rows__empty">{t('historyEmpty')}</p>}

      <p className="view__label">{t('playlists')}</p>
      <ul className="lib lib--playlists">
        <li><NewPlaylistTile /></li>
        {favorites.map((sv) => (
          <li key={sv}><FavoritesTile service={sv} count={likes ? likes.filter((tr) => serviceOf(tr) === sv).length : null} /></li>
        ))}
        {(playlists ?? []).map((p) => <li key={p.kind}><PlaylistTile playlist={p} /></li>)}
      </ul>

    </section>
  );
};

/* "New playlist": a + tile that turns into a name field in place */
const NewPlaylistTile = () => {
  const { store } = useApp();
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const both = usePlayer((s) => s.services.yandex.connected && s.services.soundcloud.connected);
  const [service, setService] = useState<ServiceName>('yandex');
  const close = () => { setEditing(false); setName(''); };
  const create = () => {
    if (name.trim()) void store.getState().createPlaylist(name, both ? service : undefined);
    close();
  };
  if (!editing) {
    return (
      <button className="tile" type="button" onClick={() => setEditing(true)}>
        <span className="tile__art art-new" aria-hidden="true"><PixelGlyph rows={PLUS} /></span>
        <span className="tile__title">{t('newPlaylist')}</span>
      </button>
    );
  }
  return (
    <form className="tile tile--form" onSubmit={(e) => { e.preventDefault(); create(); }}>
      <span className="tile__art art-new art-new--editing">
        <input className="new-pl__input" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={80}
          placeholder={t('playlistName')} aria-label={t('playlistName')}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}
          onBlur={() => { if (!name.trim()) close(); }} />
      </span>
      {both && (
        <span className="seg new-pl__where" role="radiogroup" aria-label={t('services')}>
          {(['yandex', 'soundcloud'] as const).map((s) => (
            <button key={s} className="seg__btn" type="button" role="radio" aria-checked={service === s}
              onMouseDown={(e) => e.preventDefault()} onClick={() => setService(s)}>{s === 'yandex' ? 'Я' : 'SC'}</button>
          ))}
        </span>
      )}
      <span className="new-pl__actions">
        <button className="pill pill--accent" type="submit" disabled={!name.trim()}>{t('create')}</button>
        <button className="pill" type="button" onClick={close}>{t('cancel')}</button>
      </span>
    </form>
  );
};

/* The cover of a "Favorites" playlist: a pixel heart on the service's colour. */
export const FavoritesArt = ({ service, className }: { service: ServiceName; className: string }) => (
  <span className={`${className} fav-art fav-art--${service}`} aria-hidden="true"><PixelGlyph rows={PIXEL_ICONS.favorite} /></span>
);

/* "Favorites" of one service: liked tracks, opened like a playlist. */
const FavoritesTile = ({ service, count }: { service: ServiceName; count: number | null }) => {
  const { store } = useApp();
  const t = useT();
  return (
    <button className="tile" type="button" aria-label={t('openPlaylist', `${t('favorites')} · ${t(service === 'yandex' ? 'yandexMusic' : 'soundcloud')}`)}
      onClick={() => store.getState().openPlaylist(favoritesKind(service))}>
      <FavoritesArt service={service} className="tile__art" />
      <span className="tile__title">{t('favorites')} <ServiceBadge service={service} always /></span>
      <span className="tile__artist">{count !== null ? t('tracksCount', count) : '…'}</span>
    </button>
  );
};

/* a playlist tile with a delete button that asks first */
const PlaylistTile = ({ playlist: p }: { playlist: Playlist }) => {
  const { store } = useApp();
  const t = useT();
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="pl-tile">
      <button className="tile" type="button" aria-label={t('openPlaylist', p.title)} onClick={() => store.getState().openPlaylist(p.kind)}>
        {p.coverUrl ? <img className="tile__art" src={p.coverUrl} alt="" loading="lazy" draggable={false} /> : <span className="tile__art art-empty" />}
        <span className="tile__title">{p.title}</span>
        <span className="tile__artist"><ServiceBadge id={p.kind} />{p.trackCount !== null ? t('tracksCount', p.trackCount) : ''}</span>
      </button>
      {confirm ? (
        <div className="pl-tile__confirm" role="group" aria-label={t('deletePlaylist', p.title)}>
          <p>{t('deleteConfirm')}</p>
          <button className="pill pill--danger" type="button" autoFocus onClick={() => { setConfirm(false); void store.getState().deletePlaylist(p.kind); }}>{t('remove')}</button>
          <button className="pill" type="button" onClick={() => setConfirm(false)}>{t('cancel')}</button>
        </div>
      ) : (
        <button className="pl-tile__del" type="button" aria-label={t('deletePlaylist', p.title)} title={t('deletePlaylist', p.title)} onClick={() => setConfirm(true)}>
          <PixelGlyph rows={CROSS} />
        </button>
      )}
    </div>
  );
};

const PLUS = ['.......', '...#...', '...#...', '.#####.', '...#...', '...#...', '.......'];
const CROSS = ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'];
export const PixelGlyph = ({ rows, className = '' }: { rows: string[]; className?: string }) => (
  <svg className={`px-glyph ${className}`} viewBox={`0 0 ${rows[0].length} ${rows.length}`} aria-hidden="true" shapeRendering="crispEdges"><path d={iconPath(rows)} /></svg>
);

export const QueueRow = ({ track, now, onPlay }: { track: Track; now: boolean; onPlay?: () => void }) => {
  const t = useT();
  return (
    <li>
      <button className={`row${now ? ' row--now' : ''}`} type="button" aria-current={now || undefined}
        aria-label={t('playTrack', track.title, artistsOf(track))} onClick={onPlay}>
        <TrackArt track={track} className="row__art" size={52} />
        <span className="row__text"><span className="row__title">{track.title}</span><span className="row__artist"><ServiceBadge id={track.id} />{artistsOf(track)}</span></span>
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
        {queue.context.kind === 'wave' && (
          <p className="view__sub">{queue.context.seeds?.[0] === SC_WAVE ? t('scWave') : queue.context.seeds ? t('trackWave', queue.tracks[0].title) : t('wave')}</p>
        )}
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

/* Your own wallpaper: pick a picture, take it away, and how much it is dimmed under the waves. */
const WallpaperSetting = () => {
  const { store } = useApp();
  const t = useT();
  const wall = useWallpaper();
  const dim = useWallDim();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="setting">
        <span className="setting__name">
          {t('wallpaper')}
          {!wall && <span className="setting__sub">{t('wallpaperNone')}</span>}
        </span>
        <span className="wall-set">
          {wall && <span className="wall-set__thumb" style={{ backgroundImage: `url("${wall.url}")` }} aria-hidden="true" />}
          <button className="seg__btn" type="button" onClick={() => input.current?.click()}>{t('wallpaperPick')}</button>
          {wall && <button className="seg__btn" type="button" onClick={() => void clearWallpaper()}>{t('wallpaperRemove')}</button>}
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) setWallpaperFile(file).catch(() => store.getState().showToast('wallpaperBad'));
          }} />
        </span>
      </div>
      {wall && (
        <Segmented<WallDim> label={t('wallDim')} id="lblWallDim" value={dim} onChange={setWallDim}
          options={[['soft', t('dimSoft')], ['medium', t('dimMedium')], ['strong', t('dimStrong')]]} />
      )}
    </>
  );
};

/* AI agents (MCP): on/off, and the command that adds Storm to Claude Code. */
const AgentsSettings = () => {
  const { store } = useApp();
  const t = useT();
  const { enabled, url } = useAgents();
  return (
    <div className="group">
      <p className="view__label">{t('agents')}</p>
      <Segmented<'on' | 'off'> label={t('agentsAccess')} id="lblAgents" value={enabled ? 'on' : 'off'}
        onChange={(v) => void setAgentsEnabled(v === 'on').catch((e) => store.getState().fail(e))}
        options={[['off', t('off')], ['on', t('on')]]} />
      <p className="setting__note">{t('agentsHint')}</p>
      {enabled && url && (
        <div className="setting agents">
          <code className="agents__cmd">{claudeCommand(url)}</code>
          <button className="seg__btn" type="button" onClick={() => {
            void navigator.clipboard.writeText(claudeCommand(url)).then(() => store.getState().showToast('agentsCopied'));
          }}>{t('agentsCopy')}</button>
        </div>
      )}
    </div>
  );
};

/* Which speaker plays: the Mac's sound outputs (the list refreshes each time Settings opens). */
const OutputPicker = () => {
  const { store } = useApp();
  const t = useT();
  const [outputs, setOutputs] = useState<AudioOutput[]>([]);
  const load = () => api.audioOutputs().then(setOutputs).catch(() => setOutputs([]));
  useEffect(() => { void load(); }, []);
  if (!outputs.length) return null;
  const current = outputs.find((o) => o.current);
  return (
    <div className="setting">
      <label className="setting__name" htmlFor="audioOut">
        {t('audioOutput')}
        <span className="setting__sub">{t('audioOutputHint')}</span>
      </label>
      <select id="audioOut" className="select" value={current?.id ?? ''} onFocus={() => void load()}
        onChange={(e) => {
          api.setAudioOutput(Number(e.target.value)).then(load).catch((err) => store.getState().fail(err));
        }}>
        {!current && <option value="">—</option>}
        {outputs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </div>
  );
};

export const SettingsView = () => {
  const { store } = useApp();
  const t = useT();
  const intensity = usePlayer((s) => s.intensity);
  const colorMode = usePlayer((s) => s.colorMode);
  const visualStyle = usePlayer((s) => s.visualStyle);
  const lang = usePlayer((s) => s.lang);
  const quality = usePlayer((s) => s.quality);
  const offset = usePlayer((s) => s.visualOffsetMs);
  const djMix = usePlayer((s) => s.djMix);
  const spikyHop = usePlayer((s) => s.spikyHop);
  const spikyColor = usePlayer((s) => s.spikyColor);
  const spikyFollow = usePlayer((s) => s.spikyFollow);
  const dora = usePlayer((s) => s.dora);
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
        <Segmented<'on' | 'off'> label={t('spikyHop')} id="lblSpikyHop" value={spikyHop ? 'on' : 'off'} onChange={(v) => s().setSpikyHop(v === 'on')}
          options={[['off', t('off')], ['on', t('on')]]} />
        <Segmented<SpikyFollow> label={t('spikyFollow')} id="lblSpikyFollow" value={spikyFollow} onChange={(v) => s().setSpikyFollow(v)}
          options={[['words', t('byWords')], ['beat', t('toBeat')]]} />
        <WallpaperSetting />
        <Segmented<SpikyColor> label={t('spikyColor')} id="lblSpikyColor" value={spikyColor} onChange={(v) => s().setSpikyColor(v)}
          options={[['orange', t('orangeColor')], ['cover', t('fromCover')]]} />
      </div>

      <div className="group">
        <p className="view__label">{t('doraTitle')}</p>
        <Segmented<DoraMode> label={t('doraMode')} id="lblDora" value={dora} onChange={(v) => s().setDora(v)}
          options={[['off', t('off')], ['partial', t('doraPartial')], ['full', t('doraFull')]]} />
        <p className="setting__note">{t(dora === 'full' ? 'doraFullHint' : dora === 'partial' ? 'doraPartialHint' : 'doraOffHint')}</p>
        {dora === 'full' && (
          <div className="setting">
            <span className="setting__name">{t('doraVideo')}</span>
            <button className="pill" type="button" onClick={showDoraVideo}>{t('doraShowVideo')}</button>
          </div>
        )}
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
        {!fakeMode && <OutputPicker />}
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

      {!fakeMode && <ServicesSettings />}
      {!fakeMode && <AgentsSettings />}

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
