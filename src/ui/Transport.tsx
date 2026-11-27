import { forwardRef, useRef } from 'react';
import { current } from '../player/queue';
import { fmt, useApp, usePlayer, useT } from './context';
import { DislikeIcon, HeartIcon, LyricsIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, RepeatIcon, ShuffleIcon, VolumeOffIcon, VolumeOnIcon } from './Icons';
import { useSlider } from './useSlider';
import { AddToPlaylist } from './AddToPlaylist';

export type TransportRefs = { play: HTMLButtonElement | null; volume: HTMLDivElement | null };

const REPEAT_LABEL = { off: 'repeatOff', all: 'repeatAll', one: 'repeatOne' } as const;

export const Transport = forwardRef<HTMLDivElement, { visible: boolean; onSeekDrag: (on: boolean) => void; lensRefs: TransportRefs }>(
  ({ visible, onSeekDrag, lensRefs }, ref) => {
    const { store } = useApp();
    const t = useT();
    const playing = usePlayer((s) => s.playing);
    const elapsed = usePlayer((s) => s.elapsed);
    const volume = usePlayer((s) => s.volume);
    const muted = usePlayer((s) => s.muted);
    const queue = usePlayer((s) => s.queue);
    const lyricsOpen = usePlayer((s) => s.lyricsOpen);
    const track = queue ? current(queue) : null;
    const duration = track ? track.durationMs / 1000 : 0;
    const isWave = queue?.context.kind === 'wave';
    const seekRef = useRef<HTMLDivElement>(null);
    const dragging = useRef(false);
    const volRef = useRef<HTMLDivElement>(null);
    const level = muted ? 0 : volume;
    const silent = muted || volume === 0;
    const s = store.getState;

    useSlider(seekRef, {
      min: 0, max: () => duration, step: 5, bigStep: 30,
      get: () => s().elapsed,
      // pointer drags only move the playhead; keyboard steps seek right away
      set: (v) => (dragging.current ? s().scrub(v) : s().seekTo(v)),
      onStart: () => { dragging.current = true; onSeekDrag(true); },
      onEnd: () => { dragging.current = false; s().endScrub(); onSeekDrag(false); },
    });
    useSlider(volRef, {
      min: 0, max: () => 1, step: 0.05, bigStep: 0.2,
      get: () => (s().muted ? 0 : s().volume), set: (v) => s().setVolume(v),
    });

    const repeat = queue?.repeat ?? 'off';
    return (
      <div className="transport" id="transport" ref={ref} data-visible={String(visible)} role="region" aria-label={t('transport')}>
        <div className="transport__row">
          <button className="icon-btn icon-btn--mode dislike-btn" type="button" disabled={!track}
            aria-label={t('dislike')} data-tip={t('dislikeTip')} onClick={() => void s().dislike()}>
            <DislikeIcon />
          </button>
          <button className="icon-btn icon-btn--mode shuffle-btn" type="button" aria-pressed={queue?.shuffle ?? false}
            aria-label={t('shuffle')} data-tip={t('shuffle')} data-hidden={isWave || undefined} onClick={() => s().toggleShuffle()}>
            <ShuffleIcon />
          </button>
          <button className="icon-btn icon-btn--lg prev-btn" type="button" aria-label={t('prev')} data-tip={t('prev')} onClick={() => s().prevTrack()}>
            <PrevIcon />
          </button>
          <button className="play-btn glass" type="button" ref={(n) => { lensRefs.play = n; }}
            data-state={playing ? 'playing' : 'paused'} aria-label={playing ? t('pause') : t('play')}
            data-tip={playing ? t('pauseTip') : t('playTip')} onClick={() => s().togglePlay()}>
            <PlayIcon />
            <PauseIcon />
          </button>
          <button className="icon-btn icon-btn--lg next-btn" type="button" aria-label={t('next')} data-tip={t('next')} onClick={() => s().nextTrack()}>
            <NextIcon />
          </button>
          <button className="icon-btn icon-btn--mode" id="repeatBtn" type="button" data-mode={repeat}
            aria-label={t(REPEAT_LABEL[repeat])} data-tip={t(REPEAT_LABEL[repeat])} data-hidden={isWave || undefined} onClick={() => s().cycleRepeat()}>
            <RepeatIcon />
          </button>
          <button className="icon-btn icon-btn--mode like-btn" type="button" aria-pressed={track?.liked ?? false} disabled={!track}
            aria-label={track?.liked ? t('unlike') : t('like')} data-tip={t('likeTip')} onClick={() => void s().toggleLike()}>
            <HeartIcon />
          </button>
          <AddToPlaylist disabled={!track} />
          <button className="icon-btn icon-btn--mode lyrics-btn" type="button" aria-pressed={lyricsOpen}
            aria-label={t('lyrics')} data-tip={t('lyricsTip')} onClick={() => s().toggleLyrics()}>
            <LyricsIcon />
          </button>
        </div>

        <div className="seekrow">
          <span className="time time--elapsed" aria-hidden="true">{fmt(elapsed)}</span>
          <div className="seek slider" ref={seekRef} role="slider" tabIndex={0}
            aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.floor(elapsed)}
            aria-valuetext={t('seekValue', fmt(elapsed), fmt(duration))} aria-label={t('seek')}
            style={{ '--p': String(duration ? Math.min(1, elapsed / duration) : 0) } as React.CSSProperties}>
            <div className="slider__track"><div className="slider__fill" /><div className="slider__thumb" /></div>
          </div>
          <span className="time time--total" aria-hidden="true">{fmt(duration)}</span>
        </div>

        <div className="volume glass-surface" ref={(n) => { lensRefs.volume = n; }}>
          <button className="icon-btn icon-btn--sm" id="muteBtn" type="button" data-muted={String(silent)}
            aria-label={silent ? t('unmute') : t('mute')} data-tip={silent ? t('unmuteTip') : t('muteTip')} onClick={() => s().toggleMute()}>
            <VolumeOnIcon />
            <VolumeOffIcon />
          </button>
          <div className="slider slider--volume" ref={volRef} role="slider" tabIndex={0}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}
            aria-valuetext={t('volumeValue', Math.round(level * 100))} aria-label={t('volume')}
            style={{ '--p': String(level) } as React.CSSProperties}>
            <div className="slider__track"><div className="slider__fill" /><div className="slider__thumb" /></div>
          </div>
        </div>
      </div>
    );
  },
);
