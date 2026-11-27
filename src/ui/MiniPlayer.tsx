/* On the phone, away from "Now playing": what is playing, in a glass capsule above the tabs.
   Tap it to go back to the player; play/pause and next on the right. */
import { current } from '../player/queue';
import { useApp, usePlayer, useT } from './context';
import { NextIcon, PauseIcon, PlayIcon } from './Icons';
import { TrackArt } from './TrackArt';

export const MiniPlayer = () => {
  const { store } = useApp();
  const t = useT();
  const queue = usePlayer((s) => s.queue);
  const playing = usePlayer((s) => s.playing);
  const elapsed = usePlayer((s) => s.elapsed);
  const track = queue ? current(queue) : null;
  if (!track) return null;
  const s = store.getState;
  const progress = track.durationMs ? Math.min(1, (elapsed * 1000) / track.durationMs) : 0;
  return (
    <div className="miniplayer lg" role="region" aria-label={t('nowPlaying')}
      style={{ '--p': String(progress) } as React.CSSProperties}>
      <button className="miniplayer__open" type="button" onClick={() => s().setView('now')} aria-label={t('nowPlaying')}>
        <TrackArt track={track} className="miniplayer__art" size={40} />
        <span className="miniplayer__text">
          <span className="miniplayer__title">{track.title}</span>
          <span className="miniplayer__artist">{track.artists.join(', ')}</span>
        </span>
      </button>
      <button className="icon-btn miniplayer__btn" type="button" data-state={playing ? 'playing' : 'paused'}
        aria-label={playing ? t('pause') : t('play')} onClick={() => s().togglePlay()}>
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <button className="icon-btn miniplayer__btn" type="button" aria-label={t('next')} onClick={() => s().nextTrack()}>
        <NextIcon />
      </button>
      <span className="miniplayer__progress" aria-hidden="true" />
    </div>
  );
};
