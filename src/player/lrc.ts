/* Synced lyrics in LRC: "[mm:ss.xx] text", possibly several stamps per line. */

export type LyricLine = { t: number; text: string };
export type TimedWord = { text: string; at: number };
export type TimedLyricLine = LyricLine & { words: TimedWord[] | null };

const STAMP = /\[(\d{1,3}):(\d{1,2}(?:[.,]\d{1,3})?)\]/g;
const WORD_STAMP = /<(\d{1,3}):(\d{1,2}(?:[.,]\d{1,3})?)>/g;
const seconds = (m: RegExpMatchArray) => Number(m[1]) * 60 + Number(m[2].replace(',', '.'));

/** Enhanced LRC supplies optional word timestamps. Blank stamps end a sung phrase. */
export const parseTimedLrc = (lrc: string): TimedLyricLine[] => {
  const out = new Map<number, TimedLyricLine>();
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(STAMP)];
    if (!stamps.length) continue;
    const body = raw.replace(STAMP, '').trim();
    const text = body.replace(WORD_STAMP, '').trim().replace(/\s+/gu, ' ');
    const markers = [...body.matchAll(WORD_STAMP)];
    let words: TimedWord[] | null = null;
    if (markers.length) {
      const start = seconds(stamps[0]);
      const timed = (body.slice(0, markers[0].index).match(/\S+/gu) ?? []).map((text) => ({ text, at: 0 }));
      markers.forEach((marker, index) => {
        const from = (marker.index ?? 0) + marker[0].length;
        const at = Math.max(0, seconds(marker) - start, timed.at(-1)?.at ?? 0);
        for (const text of body.slice(from, markers[index + 1]?.index).match(/\S+/gu) ?? []) {
          timed.push({ text, at });
        }
      });
      if (timed.length) words = timed;
    }
    for (const stamp of stamps) {
      const t = seconds(stamp);
      if (text || !out.has(t)) out.set(t, { t, text, words });
    }
  }
  const lines = [...out.values()].sort((a, b) => a.t - b.t);
  return lines.some((line) => line.text) ? lines : [];
};

export const parseLrc = (lrc: string): LyricLine[] => parseTimedLrc(lrc)
  .filter((line) => line.text).map(({ t, text }) => ({ t, text }));

/** Index of the line being sung at `t` seconds, -1 before the first. */
export const lineAt = (lines: LyricLine[], t: number) => {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
};

/** In an instrumental gap (a stamp with no words) the line sung last stays the current one. */
export const sungAt = (lines: LyricLine[], index: number) => {
  let i = index;
  while (i >= 0 && !lines[i].text) i--;
  return i;
};
