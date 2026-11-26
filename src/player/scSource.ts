import { api } from '../api';
import { SC_WAVE } from './services';
import type { Source, WaveBatch } from './ports';
import type { Track } from './types';

const LIKES_TO_START_FROM = 20;
const MORE_PER_BATCH = 12;

/* SoundCloud through the Rust core. It has no wave of its own, so the app makes one: start
   from one of your recent likes (or the track you picked) and keep following related tracks. */
export class ScSource implements Source {
  async wave(seeds?: string[]): Promise<WaveBatch> {
    const seed = seeds?.[0] ?? SC_WAVE;
    let from: string;
    if (seed.startsWith('track:')) {
      from = seed.slice('track:'.length);
    } else {
      const likes = await api.scLikes();
      if (!likes.length) throw { kind: 'api', message: 'scNoLikes' };
      const recent = likes.slice(0, LIKES_TO_START_FROM);
      from = recent[Math.floor(Math.random() * recent.length)].id;
    }
    const tracks = await api.scRelated(from);
    if (!tracks.length) throw { kind: 'api', message: 'scNoRelated' };
    return { sessionId: `sc:${seed}:${from}:${Date.now()}`, batchId: 'sc-0', tracks };
  }

  /** More of the wave: related to the latest tracks, leaving out what is already queued. */
  async waveMore(_sessionId: string, queue: string[]) {
    const known = new Set(queue);
    for (const id of queue.slice(-4).reverse()) {
      const fresh = (await api.scRelated(id)).filter((t) => !known.has(t.id));
      if (fresh.length) return { batchId: `sc-${queue.length}`, tracks: fresh.slice(0, MORE_PER_BATCH) };
    }
    return { batchId: `sc-${queue.length}`, tracks: [] };
  }

  feedback() { /* SoundCloud has no wave to tell */ }
  likes() { return api.scLikes(); }
  search(q: string) { return api.scSearch(q); }
  setLiked(t: Track, on: boolean) { return api.scSetLiked(t.id, on); }
  artist(id: string) { return api.scArtist(id); }
  async dislike() { /* no dislikes on SoundCloud: the track is just skipped */ }
  async lyrics() { return null; }
  playlists() { return api.scPlaylists(); }
  playlistTracks(kind: string) { return api.scPlaylistTracks(kind); }
  createPlaylist(title: string) { return api.scCreatePlaylist(title); }
  deletePlaylist(kind: string) { return api.scDeletePlaylist(kind); }
  addToPlaylist(kind: string, track: Track) { return api.scAddToPlaylist(kind, track.id); }
  album(id: string) { return api.scAlbum(id); }
  async albumTracks(id: string) { return (await api.scAlbum(id)).tracks; }
  async waveSettings() { return { activities: [], groups: [] }; }
}
