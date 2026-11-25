import { useEffect, useMemo } from 'react';
import { FakeEngine, FakeSource } from './player/fakeSource';
import { createPlayerStore } from './player/store';
import { AppContext } from './ui/context';
import { Player } from './ui/Player';

export const App = () => {
  const deps = useMemo(() => {
    const source = new FakeSource();
    const engine = new FakeEngine();
    const store = createPlayerStore({ source, engine, storage: window.localStorage });
    return { source, engine, store };
  }, []);

  useEffect(() => {
    deps.store.setState({ status: 'ready' });
    void deps.store.getState().startWave();
  }, [deps]);

  return (
    <AppContext.Provider value={deps}>
      <Player />
    </AppContext.Provider>
  );
};
