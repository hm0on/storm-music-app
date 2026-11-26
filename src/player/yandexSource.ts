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
  album(id: string) { return api.album(id); }
  waveSettings() { return api.waveSettings(); }
  albumTracks(id: string) { return api.albumTracks(id); }
  feedback(e: WaveEvent) { void api.waveFeedback(e).catch(() => { /* feedback is best effort */ }); }
}
