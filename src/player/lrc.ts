/* Synced lyrics in LRC: "[mm:ss.xx] text", possibly several stamps per line. */

export type LyricLine = { t: number; text: string };

const STAMP = /\[(\d{1,2}):(\d{1,2}(?:[.,]\d{1,3})?)\]/g;

export const parseLrc = (lrc: string): LyricLine[] => {
  const out: LyricLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(STAMP)];
    if (!stamps.length) continue;
    const text = raw.replace(STAMP, '').trim();
    if (!text) continue; // instrumental gaps keep the previous line lit
    for (const m of stamps) out.push({ t: Number(m[1]) * 60 + Number(m[2].replace(',', '.')), text });
  }
  return out.sort((a, b) => a.t - b.t);
};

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
