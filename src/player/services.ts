/* The music services the app can use: Yandex Music and SoundCloud, either or both. */
import type { Track } from './types';

export type ServiceName = 'yandex' | 'soundcloud';
export const SERVICES: ServiceName[] = ['yandex', 'soundcloud'];

/** SoundCloud ids carry this prefix; everything else is Yandex. */
export const SC_PREFIX = 'sc:';
export const serviceOf = (idOrTrack: string | Pick<Track, 'id'>): ServiceName =>
  (typeof idOrTrack === 'string' ? idOrTrack : idOrTrack.id).startsWith(SC_PREFIX) ? 'soundcloud' : 'yandex';

/** Seeds of the SoundCloud wave: from your likes, or from one track. */
export const SC_WAVE = 'sc:wave';
export const isScSeeds = (seeds?: string[]) => Boolean(seeds?.some((s) => s === SC_WAVE || s.startsWith(`track:${SC_PREFIX}`)));

export type Connected = Record<ServiceName, boolean>;
