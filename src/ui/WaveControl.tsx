import { forwardRef, useEffect, useRef, useState } from 'react';
import type { WaveSettings } from '../player/ports';
import { useApp, usePlayer, useT } from './context';
import { WaveIcon } from './Icons';

export type WaveRefs = { button: HTMLButtonElement | null; panel: HTMLDivElement | null };

/* "My Wave" in the top-right corner: what the wave is tuned to, and a panel to tune it —
   activity, character, mood, language. Every change restarts the wave right away. */
export const WaveControl = forwardRef<WaveRefs>((_, ref) => {
  const { store, source } = useApp();
  const t = useT();
  const options = usePlayer((s) => s.waveOptions);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<WaveSettings | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const refs = (ref as React.RefObject<WaveRefs>).current;

  useEffect(() => {
    if (!open || settings) return;
    source.waveSettings().then(setSettings).catch((e) => store.getState().fail(e));
  }, [open, settings, source, store]);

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

  const groups = settings ? [{ key: 'activity', name: t('waveActivity'), options: settings.activities }, ...settings.groups] : [];
  return (
    <div className="wave-ctl" ref={root}>
      <button className="wave-btn glass-surface" type="button" ref={(n) => { refs.button = n; }}
        aria-expanded={open} aria-label={t('waveSettings')} onClick={() => setOpen((o) => !o)}>
        <WaveIcon />
        <span className="wave-btn__text">
          <span className="wave-btn__title">{t('myWave')}</span>
          <span className="wave-btn__sub">{summary || t('waveAny')}</span>
        </span>
      </button>
      <div className="wave-panel glass-surface" ref={(n) => { refs.panel = n; }} hidden={!open}>
        {!settings ? (
          <p className="wave-panel__loading">{t('loading')}</p>
        ) : (
          <>
            {groups.map((g) => (
              <div className="wave-group" key={g.key}>
                <p className="view__label">{g.name}</p>
                <div className="chips">
                  {g.options.map((o) => (
                    <button key={o.seed} className="chip" type="button" aria-pressed={options[g.key] === o.seed}
                      onClick={() => choose(g.key, o.seed)}>{o.name}</button>
                  ))}
                </div>
              </div>
            ))}
            {Object.keys(options).length > 0 && (
              <button className="wave-reset" type="button" onClick={() => {
                for (const key of Object.keys(options)) void store.getState().setWaveOption(key, null);
              }}>{t('waveReset')}</button>
            )}
          </>
        )}
      </div>
    </div>
  );
});
