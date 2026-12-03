import { describe, expect, test } from 'vitest';
import { layoutLyrics } from './kineticLyrics';
import { lineAt, parseLrc, parseTimedLrc, sungAt } from './lrc';

const LRC = `[ar:Somebody]
[ti:Song]
[00:02.59] First line
[00:03.37] Second line
[00:05.75][01:05.75] Chorus (twice)
[00:07.58]
[01:10.1] Last`;

describe('parseLrc', () => {
  test('reads timed lines in order, skipping tags and blank lines', () => {
    const lines = parseLrc(LRC);
    expect(lines.map((l) => l.text)).toEqual(['First line', 'Second line', 'Chorus (twice)', 'Chorus (twice)', 'Last']);
    expect(lines[0].t).toBeCloseTo(2.59);
    expect(lines[3].t).toBeCloseTo(65.75);
    expect(lines[4].t).toBeCloseTo(70.1);
  });

  test('returns nothing for plain text without timestamps', () => {
    expect(parseLrc('just words\nmore words')).toEqual([]);
  });
});

describe('lineAt', () => {
  const lines = parseLrc(LRC);
  test('before the first line there is none', () => expect(lineAt(lines, 1)).toBe(-1));
  test('the line whose time has come', () => {
    expect(lineAt(lines, 3.0)).toBe(0);
    expect(lineAt(lines, 3.37)).toBe(1);
    expect(lineAt(lines, 66)).toBe(3);
    expect(lineAt(lines, 500)).toBe(4);
  });
});

describe('kinetic lyric timing', () => {
  test('uses the word timestamps, including adjacent markers in lyrics without spaces', () => {
    const lines = layoutLyrics(parseTimedLrc('[00:04.10]<00:04.10>今<00:04.50>日\n[00:07.00]\n[00:08.00]次'));
    expect(lines[0].words.map((word) => word.text)).toEqual(['今', '日']);
    expect(lines[0].words[1].at).toBeCloseTo(0.4);
    expect(lines[0].next).toBe(7);
    expect(lines[1].words).toEqual([]);
  });

  test('spreads line-level lyrics across the phrase without crossing the next line', () => {
    const [line] = layoutLyrics(parseTimedLrc('[00:04.00]One more word\n[00:05.00]Next'));
    expect(line.words[0].at).toBe(0);
    expect(line.words[1].at).toBeLessThan(line.words[2].at);
    expect(line.words[2].at).toBeLessThan(line.next - line.t);
  });
});

describe('sungAt', () => {
  test('an instrumental gap keeps the line sung last', () => {
    const lines = parseTimedLrc('[00:01.00]First\n[00:03.00]\n[00:09.00]Second');
    expect(lines.map((l) => l.text)).toEqual(['First', '', 'Second']);
    expect(sungAt(lines, lineAt(lines, 5))).toBe(0);
    expect(sungAt(lines, lineAt(lines, 10))).toBe(2);
    expect(sungAt(lines, lineAt(lines, 0.5))).toBe(-1);
  });
});
