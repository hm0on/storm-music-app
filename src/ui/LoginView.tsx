import { openUrl } from '@tauri-apps/plugin-opener';
import { useEffect, useState } from 'react';
import { api, type DeviceCode } from '../api';
import type { ServiceName } from '../player/services';
import { fmt, useApp, usePlayer, useT } from './context';

/* Yandex device flow: show a short code, the user confirms it on ya.ru/device, we poll for the token. */
export const YandexLogin = () => {
  const { store } = useApp();
  const t = useT();
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [note, setNote] = useState<'loginWaiting' | 'loginExpired' | 'errorNetwork'>('loginWaiting');
  const [round, setRound] = useState(0);
  const [deadline, setDeadline] = useState(0);
  const [, setTick] = useState(0);
  useEffect(() => { const id = window.setInterval(() => setTick((n) => n + 1), 1000); return () => window.clearInterval(id); }, []);
  const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));

  useEffect(() => {
    let alive = true;
    let timer = 0;
    api.authStart()
      .then((c) => {
        if (!alive) return;
        setCode(c);
        setDeadline(Date.now() + c.expiresIn * 1000);
        const poll = async () => {
          try {
            const r = await api.authPoll();
            if (!alive) return;
            if (r.status === 'done') {
              await store.getState().connected('yandex');
              return;
            }
            if (r.status === 'expired') {
              setNote('loginExpired');
              setRound((n) => n + 1);
              return;
            }
          } catch {
            if (alive) setNote('errorNetwork');
          }
          if (alive) timer = window.setTimeout(poll, Math.max(2, c.interval) * 1000);
        };
        timer = window.setTimeout(poll, Math.max(2, c.interval) * 1000);
      })
      .catch(() => alive && setNote('errorNetwork'));
    return () => { alive = false; window.clearTimeout(timer); };
  }, [round, store]);

  return (
    <div className="login__yandex">
      <p className="login__hint">{t('loginHint')}</p>
      <p className="login__code" aria-live="polite">{code ? code.userCode : '········'}</p>
      <button className="login__open" type="button" disabled={!code}
        onClick={() => code && void openUrl(code.verificationUrl)}>{t('loginOpen')}</button>
      <p className="login__note" role="status">{t(note)}</p>
      {code && <p className="login__note">{t('loginExpires', fmt(left))}</p>}
    </div>
  );
};

const NAME = { yandex: 'yandexMusic', soundcloud: 'soundcloud' } as const;

/* One service on the connect screen: a button, then its sign-in (the Yandex code, or a note
   about the SoundCloud window). */
const ServiceCard = ({ service }: { service: ServiceName }) => {
  const { store } = useApp();
  const t = useT();
  const connecting = usePlayer((s) => s.connecting);
  const busy = connecting === service;
  return (
    <section className={`login__card login__card--${service}`} aria-labelledby={`lc-${service}`}>
      <h2 className="login__name" id={`lc-${service}`}>{t(NAME[service])}</h2>
      {busy && service === 'yandex' && <YandexLogin />}
      {busy && service === 'soundcloud' && <p className="login__note" role="status">{t('scWaiting')}</p>}
      {busy ? (
        <button className="login__cancel" type="button" onClick={() => store.getState().cancelConnect()}>{t('cancel')}</button>
      ) : (
        <button className="login__open" type="button" disabled={connecting !== null} onClick={() => void store.getState().connect(service)}>{t('connect')}</button>
      )}
    </section>
  );
};

/* First start, or every service signed out: connect Yandex Music, SoundCloud, or both. */
export const ConnectView = () => {
  const t = useT();
  return (
    <div className="login" data-tauri-drag-region>
      <div className="login__panel login__panel--wide">
        <h1 className="login__title">{t('connectTitle')}</h1>
        <p className="login__hint">{t('connectHint')}</p>
        <div className="login__cards">
          <ServiceCard service="yandex" />
          <ServiceCard service="soundcloud" />
        </div>
      </div>
    </div>
  );
};

/* Yandex sign-in started from Settings: the code panel over the player. */
export const YandexLoginOverlay = () => {
  const { store } = useApp();
  const t = useT();
  return (
    <div className="login login--overlay" role="dialog" aria-modal="true" aria-label={t('loginTitle')}
      onKeyDown={(e) => { if (e.key === 'Escape') store.getState().cancelConnect(); }}>
      <div className="login__panel">
        <h1 className="login__title">{t('loginTitle')}</h1>
        <YandexLogin />
        <button className="login__cancel" type="button" autoFocus onClick={() => store.getState().cancelConnect()}>{t('cancel')}</button>
      </div>
    </div>
  );
};

/* Settings: each service with who is signed in, and a button to connect or sign out. */
export const ServicesSettings = () => {
  const { store } = useApp();
  const t = useT();
  const services = usePlayer((s) => s.services);
  const connecting = usePlayer((s) => s.connecting);
  return (
    <div className="group">
      <p className="view__label">{t('services')}</p>
      {(['yandex', 'soundcloud'] as const).map((s) => {
        const info = services[s];
        const busy = connecting === s;
        return (
          <div className="setting" key={s}>
            <span className="setting__name">
              {t(NAME[s])}
              <span className="setting__sub">{info.connected ? t('signedInAs', info.login ?? '…') : busy && s === 'soundcloud' ? t('scWaiting') : t('notConnected')}</span>
            </span>
            {info.connected ? (
              <button className="seg__btn login__logout" type="button" onClick={() => void store.getState().disconnect(s)}>{t('logout')}</button>
            ) : busy ? (
              <button className="seg__btn" type="button" onClick={() => store.getState().cancelConnect()}>{t('cancel')}</button>
            ) : (
              <button className="seg__btn login__connect" type="button" disabled={connecting !== null} onClick={() => void store.getState().connect(s)}>{t('connect')}</button>
            )}
          </div>
        );
      })}
    </div>
  );
};
