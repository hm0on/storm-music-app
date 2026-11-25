import { openUrl } from '@tauri-apps/plugin-opener';
import { useEffect, useState } from 'react';
import { api, type DeviceCode } from '../api';
import { fmt, useApp, useT } from './context';

/* Device flow: show a short code, the user confirms it on ya.ru/device, we poll for the token. */
export const LoginView = () => {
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
              await store.getState().boot();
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
    <div className="login" data-tauri-drag-region>
      <div className="login__panel">
        <h1 className="login__title">{t('loginTitle')}</h1>
        <p className="login__hint">{t('loginHint')}</p>
        <p className="login__code" aria-live="polite">{code ? code.userCode : '········'}</p>
        <button className="login__open" type="button" disabled={!code}
          onClick={() => code && void openUrl(code.verificationUrl)}>{t('loginOpen')}</button>
        <p className="login__note" role="status">{t(note)}</p>
        {code && <p className="login__note">{t('loginExpires', fmt(left))}</p>}
      </div>
    </div>
  );
};

export const AccountSettings = () => {
  const { store } = useApp();
  const t = useT();
  const [login, setLogin] = useState('');
  useEffect(() => { api.account().then((a) => setLogin(a.login)).catch(() => {}); }, []);
  return (
    <div className="group">
      <p className="view__label">{t('account')}</p>
      <div className="setting">
        <span className="setting__name">{login || '—'}</span>
        <button className="seg__btn login__logout" type="button" onClick={async () => {
          await api.logout();
          store.getState().fail({ kind: 'unauthorized' });
          store.getState().showToast('');
        }}>{t('logout')}</button>
      </div>
    </div>
  );
};
