import { forwardRef, useEffect, useRef, useState } from 'react';
import type { WaveSettings } from '../player/ports';
import { SC_WAVE } from '../player/services';
import { useApp, usePlayer, useT } from './context';
import { colorFor, iconFor, iconPath, PLAY_ICON } from './pixelIcons';
import { Spiky } from './Spiky';
import { createTapCounter, sayDoraPhrase } from './dora';

export type WaveRefs = { button: HTMLButtonElement | null; panel: HTMLDivElement | null };

/* "My Wave" in the top-right corner: what the wave is tuned to, and a panel to tune it —
   activity, character, mood, language. Every change restarts the wave right away. */
export const WaveControl = forwardRef<WaveRefs>((_, ref) => {
  const { store, source } = useApp();
  const t = useT();
  const options = usePlayer((s) => s.waveOptions);
  const waveOn = usePlayer((s) => s.queue?.context.kind === 'wave' && !s.queue.context.seeds);
  const scWaveOn = usePlayer((s) => s.queue?.context.kind === 'wave' && s.queue.context.seeds?.[0] === SC_WAVE);
  const playing = usePlayer((s) => s.playing);
  const services = usePlayer((s) => s.services);
  const waveService = usePlayer((s) => s.waveService);
  // whose wave this panel is about: the chosen service if it is connected, else the other one
  const both = services.yandex.connected && services.soundcloud.connected;
  const tab = services[waveService].connected ? waveService : waveService === 'yandex' ? 'soundcloud' : 'yandex';
  const yandexTab = tab === 'yandex';
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<WaveSettings | null>(null);
  const [hover, setHover] = useState<{ group: string; name: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const taps = useRef(createTapCounter());
  const refs = (ref as React.RefObject<WaveRefs>).current;

  useEffect(() => {
    if (!open || settings || !yandexTab) return;
    source.waveSettings().then(setSettings).catch((e) => store.getState().fail(e));
  }, [open, settings, source, store, yandexTab]);

  // close on Escape or a click elsewhere
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', down, true);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', down, true);
    };
  }, [open]);

  // the button names what the wave is tuned to, e.g. "Calm · Russian"
  const all = settings ? [...settings.activities, ...settings.groups.flatMap((g) => g.options)] : [];
  const nameOf = (seed: string) => all.find((o) => o.seed === seed)?.name;
  const summary = Object.values(options).map(nameOf).filter(Boolean).join(' · ');
  useEffect(() => {
    if (Object.keys(options).length && !settings) source.waveSettings().then(setSettings).catch(() => {});
  }, [options, settings, source]);

  const choose = (group: string, seed: string) => {
    void store.getState().setWaveOption(group, options[group] === seed ? null : seed);
  };

  const preview = (group: string, name: string | null) => setHover(name ? { group, name } : null);
  const plainNow = yandexTab ? waveOn && playing && Object.keys(options).length === 0 : scWaveOn && playing;
  const label = yandexTab ? `${t('myWave')} · ${summary || t('waveAny')}` : t('scWave');
  return (
    <div className="wave-ctl" ref={root}>
      <button className="wave-btn glass-surface" type="button" ref={(n) => { refs.button = n; }}
        aria-expanded={open} aria-label={label} title={label}
        onClick={() => {
          // five quick taps: Spiky jumps; Dora says something (and hops too)
          if (taps.current(performance.now())) {
            const st = store.getState();
            if (st.dora !== 'off') sayDoraPhrase(st.volume);
            st.poke();
            return;
          }
          setOpen((o) => !o);
        }}>
        <Spiky />
      </button>
      <div className="wave-panel glass-surface" ref={(n) => { refs.panel = n; }} hidden={!open}>
        {/* both services: whose wave the button plays */}
        {both && (
          <div className="seg wp-tabs" role="radiogroup" aria-label={t('waveFrom')}>
            {(['yandex', 'soundcloud'] as const).map((s) => (
              <button key={s} className="seg__btn" type="button" role="radio" aria-checked={tab === s}
                onClick={() => store.getState().setWaveService(s)}>{t(s === 'yandex' ? 'yandexMusic' : 'soundcloud')}</button>
            ))}
          </div>
        )}
        {/* the plain wave: no tuning at all, starts right away */}
        <button className="wp-plain" type="button" aria-current={plainNow || undefined} onClick={() => void store.getState().playDefaultWave()}>
          <svg className="px-icon wp-plain__icon" viewBox="0 0 11 11" aria-hidden="true" shapeRendering="crispEdges"><path d={iconPath(PLAY_ICON)} /></svg>
          <span className="wp-plain__text">
            <span className="wp-plain__title">{yandexTab ? t('plainWave') : t('scWave')}</span>
            <span className="wp-plain__sub">{plainNow ? t('plainWaveOn') : yandexTab ? t('plainWaveHint') : t('scWaveHint')}</span>
          </span>
        </button>
        {/* tuning (activity, mood, language) is Yandex's own */}
        {!yandexTab ? null : !settings ? (
          <p className="wave-panel__loading">{t('loading')}</p>
        ) : (
          <>
            {/* what you are doing: big tiles with a caption */}
            <div className="wp-acts" role="group" aria-label={t('waveActivity')}>
              {settings.activities.map((o) => (
                <button key={o.seed} className="wp-act" type="button" style={tint(o.seed)} aria-pressed={options.activity === o.seed}
                  title={o.name} onClick={() => choose('activity', o.seed)}>
                  <PixelIcon seed={o.seed} />
                  <span className="wp-act__name">{o.name}</span>
                </button>
              ))}
            </div>
            {/* character, mood, language: a row of icons each; the left side names the choice */}
            {settings.groups.map((g) => {
              const chosen = g.options.find((o) => options[g.key] === o.seed);
              const shown = hover?.group === g.key ? hover.name : chosen?.name ?? t('waveAny');
              return (
                <div className="wp-row" role="group" aria-label={g.name} key={g.key}>
                  <span className="wp-row__text">
                    <span className="wp-row__label">{g.name}</span>
                    <span className="wp-row__value" data-set={Boolean(chosen) || hover?.group === g.key}>{shown}</span>
                  </span>
                  <span className="wp-row__opts" onPointerLeave={() => preview(g.key, null)}>
                    {g.options.map((o) => (
                      <button key={o.seed} className="wp-opt" type="button" style={tint(o.seed)} aria-pressed={options[g.key] === o.seed}
                        aria-label={o.name} title={o.name}
                        onPointerEnter={() => preview(g.key, o.name)} onFocus={() => preview(g.key, o.name)} onBlur={() => preview(g.key, null)}
                        onClick={() => choose(g.key, o.seed)}>
                        <PixelIcon seed={o.seed} />
                      </button>
                    ))}
                  </span>
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
});

const PixelIcon = ({ seed }: { seed: string }) => (
  <svg className="px-icon" viewBox="0 0 11 11" aria-hidden="true" shapeRendering="crispEdges"><path d={iconPath(iconFor(seed))} /></svg>
);

/* buttons carry their icon's colour, used for the icon and the chosen state */
const tint = (seed: string) => ({ '--ic': colorFor(seed) }) as React.CSSProperties;
