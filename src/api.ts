/* Typed wrappers over the Rust commands (src-tauri/src/commands.rs). Errors arrive as
   `{ kind: 'unauthorized' | 'network' | 'api', message }`. */
import { invoke } from '@tauri-apps/api/core';
import type { AlbumPage, Artist, ArtistPage, Playlist, WaveBatch, WaveEvent, WaveSettings } from './player/ports';
import type { Track } from './player/types';

export type DeviceCode = { userCode: string; verificationUrl: string; expiresIn: number; interval: number };
export type Account = { uid: number; login: string; hasPlus: boolean };
export type AuthPoll = { status: 'pending' | 'done' | 'expired' };

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export const api = {
  authStatus: () => invoke<boolean>('auth_status'),
  account: () => invoke<Account>('account'),
  authStart: () => invoke<DeviceCode>('auth_start'),
  authPoll: () => invoke<AuthPoll>('auth_poll'),
  logout: () => invoke<void>('logout'),
  waveNew: (seeds?: string[]) => invoke<WaveBatch>('wave_new', { seeds: seeds ?? null }),
  waveTracks: (session: string, queue: string[]) => invoke<WaveBatch>('wave_tracks', { session, queue }),
  waveFeedback: (event: WaveEvent) => invoke<void>('wave_feedback', { event }),
  likes: () => invoke<Track[]>('likes'),
  setLiked: (id: string, on: boolean) => invoke<void>('set_liked', { id, on }),
  search: (q: string) => invoke<{ tracks: Track[]; artists: Artist[] }>('search', { q }),
  artist: (id: string) => invoke<ArtistPage>('artist', { id }),
  dislike: (id: string) => invoke<void>('dislike', { id }),
  lyrics: (id: string) => invoke<string | null>('lyrics', { id }),
  playlists: () => invoke<Playlist[]>('playlists'),
  playlistTracks: (kind: string) => invoke<Track[]>('playlist_tracks', { kind }),
  createPlaylist: (title: string) => invoke<Playlist>('create_playlist', { title }),
  deletePlaylist: (kind: string) => invoke<void>('delete_playlist', { kind }),
  addToPlaylist: (kind: string, trackId: string, albumId: string) => invoke<void>('add_to_playlist', { kind, trackId, albumId }),
  album: (id: string) => invoke<AlbumPage>('album', { id }),
  waveSettings: () => invoke<WaveSettings>('wave_settings'),
  albumTracks: (id: string) => invoke<Track[]>('album_tracks', { id }),
  streamBase: () => invoke<string>('stream_base'),
};
