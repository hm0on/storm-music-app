import { openUrl } from '@tauri-apps/plugin-opener';
import { useEffect, useState } from 'react';
import { api, type DeviceCode } from '../api';
import type { ServiceName } from '../player/services';
import { fmt, IS_ANDROID, useApp, usePlayer, useT } from './context';
import { ServiceLogo } from './ServiceLogo';
import { Logo } from './Sidebar';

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

  const [copied, setCopied] = useState(false);
  const open = async () => {
    if (!code) return;
    // on a phone the code is typed on another screen: carry it there in the clipboard
    try { await navigator.clipboard.writeText(code.userCode); setCopied(true); } catch { /* opened anyway */ }
    void openUrl(code.verificationUrl);
  };

  return (
    <div className="signin">
      <p className="signin__hint">{t('loginHint')}</p>
      <p className="signin__code" aria-live="polite">
        {(code ? code.userCode : '········').split('').map((c, i) => <span key={i}>{c}</span>)}
      </p>
      <button className="signin__go" type="button" disabled={!code} onClick={() => void open()}>
        {code ? t('loginCopyOpen') : t('loginWaiting')}
      </button>
      <p className="signin__note" role="status">
        {copied ? t('codeCopied') : t(note)}
        {code && <> · {t('loginExpires', fmt(left))}</>}
      </p>
    </div>
  );
};

const NAME = { yandex: 'yandexMusic', soundcloud: 'soundcloud' } as const;
const SUB = { yandex: 'connectYandexSub', soundcloud: 'connectScSub' } as const;

/* One service on the connect screen: its mark, name and how it signs in, a button; while
   connecting, the Yandex code (or a note about the SoundCloud page) opens up under it. */
const ServiceCard = ({ service }: { service: ServiceName }) => {
  const { store } = useApp();
  const t = useT();
  const connecting = usePlayer((s) => s.connecting);
  const connected = usePlayer((s) => s.services[service].connected);
  const busy = connecting === service;
  return (
    <section className={`svc-card lg svc-card--${service}`} data-busy={busy || undefined} aria-labelledby={`lc-${service}`}>
      <div className="svc-card__row">
        <span className="svc-card__mark"><ServiceLogo service={service} className="svc-card__logo" /></span>
        <span className="svc-card__text">
          <h2 className="svc-card__name" id={`lc-${service}`}>{t(NAME[service])}</h2>
          <span className="svc-card__sub">{connected ? t('connectedMark') : t(SUB[service])}</span>
        </span>
        {busy ? (
          <button className="svc-card__btn svc-card__btn--quiet" type="button" onClick={() => store.getState().cancelConnect()}>{t('cancel')}</button>
        ) : connected ? (
          <span className="svc-card__done" aria-hidden="true">✓</span>
        ) : (
          <button className="svc-card__btn" type="button" disabled={connecting !== null} onClick={() => void store.getState().connect(service)}>{t('connect')}</button>
        )}
      </div>
      {busy && service === 'yandex' && <YandexLogin />}
      {busy && service === 'soundcloud' && <p className="signin__note" role="status">{t('scWaiting')}</p>}
      {/* Google refuses its sign-in inside an app's web view on Android */}
      {IS_ANDROID && service === 'soundcloud' && !connected && <p className="signin__note">{t('scAndroidNote')}</p>}
    </section>
  );
};

/* First start, or every service signed out: connect Yandex Music, SoundCloud, or both. */
export const ConnectView = () => {
  const t = useT();
  return (
    <div className="login connect" data-tauri-drag-region>
      <div className="connect__panel">
        <Logo />
        <h1 className="connect__title">{t('connectTitle')}</h1>
        <p className="connect__hint">{t('connectHint')}</p>
        <div className="connect__cards">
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
      <div className="connect__sheet lg">
        <h1 className="connect__title connect__title--sm">{t('loginTitle')}</h1>
        <YandexLogin />
        <button className="svc-card__btn svc-card__btn--quiet" type="button" autoFocus onClick={() => store.getState().cancelConnect()}>{t('cancel')}</button>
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
