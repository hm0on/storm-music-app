import { useEffect, useMemo } from 'react';
import { api, isTauri } from './api';
import { FakeEngine, FakeSource } from './player/fakeSource';
import { createPlayerStore } from './player/store';
import { YandexSource } from './player/yandexSource';
import { AppContext, usePlayer } from './ui/context';
import { AccountSettings, LoginView } from './ui/LoginView';
import { Player } from './ui/Player';

const Shell = ({ fake }: { fake: boolean }) => {
  const status = usePlayer((s) => s.status);
  if (status === 'login') return <LoginView />;
  if (status === 'boot') return <div className="player" />;
  return <Player account={fake ? undefined : <AccountSettings />} />;
};

/* Inside Tauri the app plays Yandex Music; in a plain browser (or with ?fake) it runs offline. */
export const App = () => {
  const deps = useMemo(() => {
    const fake = !isTauri() || new URLSearchParams(window.location.search).has('fake');
    const source = fake ? new FakeSource() : new YandexSource();
    const engine = new FakeEngine();
    const store = createPlayerStore({
      source,
      engine,
      auth: fake ? undefined : { status: api.authStatus, account: api.account },
      storage: window.localStorage,
    });
    return { fake, source, engine, store };
  }, []);

  useEffect(() => { void deps.store.getState().boot(); }, [deps]);

  return (
    <AppContext.Provider value={deps}>
      <Shell fake={deps.fake} />
    </AppContext.Provider>
  );
};
