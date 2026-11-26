/* Yandex and SoundCloud as one Source. A track, artist, album or playlist belongs to the service
   its id says (`sc:` = SoundCloud); lists that span services (search, likes, playlists) ask
   every connected service at once, and one failing does not hide the other's results. */
import { isScSeeds, serviceOf, type Connected, type ServiceName } from './services';
import type { Playlist, Source, WaveEvent } from './ports';
import type { Track } from './types';

export class MultiSource implements Source {
  constructor(
    private yandex: Source,
    private sc: Source,
    private connected: () => Connected,
    /** Errors of the services asked in a combined call (the call itself still succeeds). */
    private report: (e: unknown) => void,
  ) {}

  private of(id: string) {
    return serviceOf(id) === 'soundcloud' ? this.sc : this.yandex;
  }

  /** Every connected service, Yandex first; a failure leaves that service out. */
  private async gather<T>(ask: (s: Source) => Promise<T>): Promise<T[]> {
    const c = this.connected();
    const asked = [c.yandex ? this.yandex : null, c.soundcloud ? this.sc : null].filter((s): s is Source => s !== null);
    const results = await Promise.allSettled(asked.map(ask));
    const out: T[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled') out.push(r.value);
      else this.report(r.reason);
    }
    return out;
  }

  wave(seeds?: string[]) {
    return isScSeeds(seeds) ? this.sc.wave(seeds) : this.yandex.wave(seeds);
  }
  waveMore(sessionId: string, queue: string[]) {
    return this.of(sessionId).waveMore(sessionId, queue);
  }
  feedback(e: WaveEvent) {
    if (serviceOf(e.sessionId) === 'yandex') this.yandex.feedback(e);
  }

  async likes() {
    return (await this.gather((s) => s.likes())).flat();
  }
  async search(q: string) {
    const found = await this.gather((s) => s.search(q));
    // take turns, so both services show near the top
    const tracks: Track[] = [];
    const longest = Math.max(0, ...found.map((f) => f.tracks.length));
    for (let i = 0; i < longest; i++) for (const f of found) if (f.tracks[i]) tracks.push(f.tracks[i]);
    return { tracks, artists: found.flatMap((f) => f.artists) };
  }
  /** Search one service only (e.g. the same artist on the other service). */
  searchIn(service: ServiceName, q: string) {
    return (service === 'soundcloud' ? this.sc : this.yandex).search(q);
  }
  async playlists() {
    return (await this.gather((s) => s.playlists())).flat();
  }
  async waveSettings() {
    return this.connected().yandex ? this.yandex.waveSettings() : { activities: [], groups: [] };
  }

  setLiked(t: Track, on: boolean) { return this.of(t.id).setLiked(t, on); }
  artist(id: string) { return this.of(id).artist(id); }
  dislike(t: Track) { return this.of(t.id).dislike(t); }
  /** SoundCloud has no lyrics. */
  async lyrics(id: string) { return serviceOf(id) === 'soundcloud' ? null : this.yandex.lyrics(id); }
  playlistTracks(kind: string) { return this.of(kind).playlistTracks(kind); }
  deletePlaylist(kind: string) { return this.of(kind).deletePlaylist(kind); }
  album(id: string) { return this.of(id).album(id); }
  albumTracks(id: string) { return this.of(id).albumTracks(id); }

  async addToPlaylist(kind: string, track: Track) {
    if (serviceOf(kind) !== serviceOf(track)) throw { kind: 'api', message: 'otherService' };
    return this.of(kind).addToPlaylist(kind, track);
  }
  /** A new playlist: in Yandex when it is connected, otherwise in SoundCloud. */
  createPlaylist(title: string) {
    return this.createPlaylistIn(this.connected().yandex ? 'yandex' : 'soundcloud', title);
  }
  createPlaylistIn(service: ServiceName, title: string): Promise<Playlist> {
    return (service === 'soundcloud' ? this.sc : this.yandex).createPlaylist(title);
  }
}
