import type { Track } from '../player/types';

export const TrackArt = ({ track, className, size }: { track: Track; className: string; size: number }) =>
  track.coverUrl
    ? <img className={className} src={track.coverUrl} alt="" width={size} height={size} loading="lazy" draggable={false} />
    : <span className={`${className} art-empty`} aria-hidden="true" />;
