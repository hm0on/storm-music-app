import { api } from '../api';
import type { Source, WaveEvent } from './ports';
import type { Track } from './types';

/* The Source the app runs on: everything goes through the Rust core. */
export class YandexSource implements Source {
  wave(seeds?: string[]) { return api.waveNew(seeds); }
  async waveMore(sessionId: string, queue: string[]) {
    const { batchId, tracks } = await api.waveTracks(sessionId, queue);
    return { batchId, tracks };
  }
  likes() { return api.likes(); }
  search(q: string) { return api.search(q); }
  setLiked(t: Track, on: boolean) { return api.setLiked(t.id, on); }
  artist(id: string) { return api.artist(id); }
  dislike(t: Track) { return api.dislike(t.id); }
  lyrics(id: string) { return api.lyrics(id); }
  playlists() { return api.playlists(); }
  playlistTracks(kind: string) { return api.playlistTracks(kind); }
  createPlaylist(title: string) { return api.createPlaylist(title); }
  deletePlaylist(kind: string) { return api.deletePlaylist(kind); }
  async addToPlaylist(kind: string, track: Track) {
    if (!track.albumId) throw new Error('track has no album');
    await api.addToPlaylist(kind, track.id, track.albumId);
  }
  album(id: string) { return api.album(id); }
  waveSettings() { return api.waveSettings(); }
  albumTracks(id: string) { return api.albumTracks(id); }
  // best effort, but never silent: a refused event means the wave stops learning
  feedback(e: WaveEvent) { void api.waveFeedback(e).catch((err) => console.warn('wave feedback refused', e.kind, err)); }
}
