import { parseTimedLrc, type TimedLyricLine, type TimedWord } from './lrc';
import type { Source } from './ports';
import type { Track } from './types';

export const LAST_LINE_S = 6;

export type KineticLine = Omit<TimedLyricLine, 'words'> & {
  next: number;
  words: TimedWord[];
  focus: number;
  layout: 'stack' | 'steps' | 'split' | 'headline' | 'flow';
  from: number;
};

const layouts = ['stack', 'steps', 'split', 'headline'] as const;
export const layoutLyrics = (lines: TimedLyricLine[]): KineticLine[] => lines.map((line, index) => {
  const next = lines[index + 1]?.t ?? line.t + LAST_LINE_S;
  const tokens = line.words?.map((word) => word.text) ?? line.text.match(/\S+/gu) ?? [];
  const weights = tokens.map((word) => 1.1 + Math.sqrt([...word].length) * 0.35);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const span = Math.max(0.06, Math.min(next - line.t, 6.8, 1 + 0.7 * tokens.length));
  const revealSpan = span * (next - line.t > span ? 0.94 : 0.88);
  let position = 0;
  const words = line.words ?? tokens.map((text, i) => {
    const at = position * revealSpan / total;
    position += weights[i];
    return { text, at };
  });
  let focus = -1;
  let longest = -1;
  for (const [index, word] of tokens.entries()) {
    const letters = [...word.replace(/[^\p{L}\p{N}]/gu, '')].length;
    if (letters > longest) { focus = index; longest = letters; }
  }
  const hash = [...line.text].reduce((value, char) =>
    (Math.imul(value, 31) + (char.codePointAt(0) ?? 0)) >>> 0, index + 1);
  const layout = line.text.length > 36 || tokens.length > 7 ? 'flow' :
    tokens.length < 3 ? 'headline' : layouts[hash % layouts.length];
  return { ...line, next, words, focus, layout, from: hash % 2 ? 1 : -1 };
});

const LOOKUP_TIMEOUT_MS = 4800;

type LrclibTrack = { trackName?: string; artistName?: string; duration?: number; syncedLyrics?: string };
const normalized = (value?: string) => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');

export async function fetchTimedLyrics(source: Source, track: Track, signal: AbortSignal, demo: boolean) {
  let nativeFailed = false;
  const nativeLyrics = await source.lyrics(track.id).catch(() => { nativeFailed = true; return null; });
  const fromPlayer = nativeLyrics ? parseTimedLrc(nativeLyrics) : [];
  if (fromPlayer.length || signal.aborted || demo) return fromPlayer;

  const title = track.title.trim();
  const artist = track.artists[0]?.trim();
  const duration = track.durationMs / 1000;
  if (!title || !artist || !Number.isFinite(duration) || duration <= 0) {
    if (nativeFailed) throw new Error('Track lyrics lookup failed');
    return [];
  }

  // Only public track metadata is sent, and only if the player has no synced text.
  const url = new URL('https://lrclib.net/api/search');
  url.search = new URLSearchParams({ track_name: title, artist_name: artist }).toString();
  // the track changing or a slow answer both end the lookup (by hand: older WebViews have no AbortSignal.any)
  const lookup = new AbortController();
  const stop = () => lookup.abort();
  const timer = setTimeout(stop, LOOKUP_TIMEOUT_MS);
  signal.addEventListener('abort', stop, { once: true });
  let records: LrclibTrack[];
  try {
    const response = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { 'X-User-Agent': 'Storm/0.1.1 (https://github.com/hm0on/storm-music-app)' },
      signal: lookup.signal,
    });
    if (!response.ok) throw new Error('Synced lyrics lookup failed');
    records = await response.json() as LrclibTrack[];
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
  if (!Array.isArray(records)) throw new Error('Invalid lyrics response');
  const artistMatches = (name?: string) => {
    const value = normalized(name);
    return value === normalized(artist) ||
      value.split(/,\s*|\s+(?:feat\.?|ft\.?|&)\s+/u).includes(normalized(artist));
  };
  const gap = (record: LrclibTrack) => Math.abs(Number(record.duration) - duration);
  const matches = records.filter((record) => typeof record?.syncedLyrics === 'string' &&
    normalized(record.trackName) === normalized(title) && artistMatches(record.artistName) && gap(record) <= 3);
  matches.sort((a, b) => gap(a) - gap(b));
  return parseTimedLrc(matches[0]?.syncedLyrics ?? '');
}
