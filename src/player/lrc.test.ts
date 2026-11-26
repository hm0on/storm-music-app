import { describe, expect, test } from 'vitest';
import { lineAt, parseLrc } from './lrc';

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
