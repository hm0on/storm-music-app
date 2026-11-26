import { describe, expect, test } from 'vitest';
import { advanceOnEnd, appendWave, listQueue, needsMoreWave, next, prev, setShuffle, upcoming, waveQueue, insertTracks } from './queue';
import type { Track } from './types';

const tr = (id: string): Track => ({
  id, albumId: null, title: id, artists: ['a'], artistIds: ['1'], durationMs: 1000, coverUrl: null, accentColor: null, params: null, loudnessLufs: null, liked: false,
});
const four = ['a', 'b', 'c', 'd'].map(tr);

describe('wave', () => {
  const q = waveQueue('s1', 'b1', four);

  test('needs more when two or fewer tracks remain after the current one', () => {
    expect(needsMoreWave({ ...q, index: 0 })).toBe(false);
    expect(needsMoreWave({ ...q, index: 1 })).toBe(true);
  });

  test('shuffle and repeat are ignored', () => {
    const s = setShuffle({ ...q, repeat: 'one' }, true, () => 0);
    expect(s.shuffle).toBe(false);
    expect(advanceOnEnd({ ...s, repeat: 'one' })).not.toBe('restart');
  });

  test('ends with null at the last track and continues after appendWave', () => {
    const last = { ...q, index: 3 };
    expect(next(last)).toBeNull();
    const more = appendWave(last, [tr('e')], 'b2');
    expect(next(more)!.tracks[next(more)!.index].id).toBe('e');
    expect(more.context).toEqual({ kind: 'wave', sessionId: 's1', batchId: 'b2' });
  });

  test('appendWave skips tracks already in the queue', () => {
    expect(appendWave(q, [tr('a'), tr('e')], 'b2').tracks.map((t) => t.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('list', () => {
  const q = listQueue(four, 3, 'likes');

  test('repeat all wraps to the start', () => {
    const n = advanceOnEnd({ ...q, repeat: 'all' });
    expect(n !== null && n !== 'restart' && n.index).toBe(0);
  });

  test('repeat off ends with null', () => expect(advanceOnEnd({ ...q, repeat: 'off' })).toBeNull());

  test('repeat one restarts', () => expect(advanceOnEnd({ ...q, repeat: 'one' })).toBe('restart'));

  test('manual next always wraps', () => expect(next({ ...q, repeat: 'off' })!.index).toBe(0));

  test('upcoming with repeat all lists the rest then wraps', () => {
    expect(upcoming({ ...listQueue(four, 1, 'likes'), repeat: 'all' }).map((t) => t.id)).toEqual(['c', 'd', 'a']);
    expect(upcoming({ ...listQueue(four, 1, 'likes'), repeat: 'off' }).map((t) => t.id)).toEqual(['c', 'd']);
  });

  test('shuffle keeps the current track first', () => {
    const s = setShuffle(listQueue(four, 2, 'search'), true, () => 0.5);
    expect(s.order[0]).toBe(2);
    expect([...s.order].sort()).toEqual([0, 1, 2, 3]);
  });

  test('prev restarts when more than 3 seconds have played', () => {
    expect(prev(q, 5).restart).toBe(true);
    expect(prev(q, 5).q.index).toBe(3);
    expect(prev(q, 1)).toEqual({ q: { ...q, index: 2 }, restart: false });
  });
});

describe('inserting tracks', () => {
  const t = (id: string) => ({ id, albumId: null, title: id, artists: [], artistIds: [], durationMs: 1, coverUrl: null, accentColor: null, params: null, loudnessLufs: null, liked: false });

  test('next goes right after the current track; end goes last', () => {
    let q = listQueue([t('a'), t('b'), t('c')], 0, 'likes');
    q = insertTracks(q, [t('x')], 'next');
    expect(upcoming(q).map((x) => x.id).slice(0, 3)).toEqual(['x', 'b', 'c']);
    q = insertTracks(q, [t('y'), t('z')], 'end');
    expect(upcoming(q).map((x) => x.id).slice(0, 5)).toEqual(['x', 'b', 'c', 'y', 'z']);
  });

  test('a track put next in a wave stays next when more of the wave arrives', () => {
    let q = waveQueue('s', 'b', [t('w1'), t('w2')]);
    q = insertTracks(q, [t('mine')], 'next');
    q = appendWave(q, [t('w3')], 'b2');
    expect(upcoming(q).map((x) => x.id)).toEqual(['mine', 'w2', 'w3']);
  });
});
