// @vitest-environment jsdom
import { describe, expect, test } from 'vitest';
import { crestGeometry, crestStrength, noise, OceanView, TRAVEL_S } from './ocean';

describe('the beach from above', () => {
  test('a crest runs its whole way in 3.4 s and has arrived at the beach by the end', () => {
    expect(crestGeometry(0, 0.5, 500).advance).toBe(0);
    expect(crestGeometry(0.4, 0.5, 500).arrival).toBe(0); // still out at sea: its own bends
    expect(crestGeometry(1, 0.5, 500).arrival).toBeCloseTo(1, 6); // at the beach: the coastline's outline
    expect(crestGeometry(1, 1, 500).swash).toBeGreaterThan(crestGeometry(1, 0.2, 500).swash);
  });

  test('a harder beat and a higher Intensity make a stronger crest', () => {
    expect(crestStrength(0.9, 1)).toBeGreaterThan(crestStrength(0.4, 1));
    expect(crestStrength(0.6, 1.32)).toBeGreaterThan(crestStrength(0.6, 0.72));
    expect(crestStrength(2, 2)).toBe(1);
  });

  test('the noise is stable', () => {
    expect(noise(3, 4, 5)).toBe(noise(3, 4, 5));
    expect(noise(3, 4, 5)).not.toBe(noise(4, 3, 5));
  });

  test('crests follow the beats; on pause the running ones finish, and nothing new starts', () => {
    const art = document.createElement('canvas');
    document.body.append(art);
    const ocean = new OceanView(art);
    const beats = [{ t: 10, amp: 0.8, n: 1 }, { t: 11, amp: 0.8, n: 2 }];
    // playing at track time 12: both beats are under way
    expect(ocean.updateWaves(100, 12, true, false, beats, 'a')).toHaveLength(2);
    // paused one second later (wall clock): they carry on
    expect(ocean.updateWaves(101, 12, false, false, beats, 'a')).toHaveLength(2);
    // past their run they are gone, and the paused track raises nothing
    expect(ocean.updateWaves(100 + TRAVEL_S, 12, false, false, beats, 'a')).toHaveLength(0);
    // a new track drops whatever was running
    ocean.updateWaves(200, 50, true, false, [{ t: 49.5, amp: 1, n: 3 }], 'a');
    expect(ocean.updateWaves(200.1, 0.1, true, false, [], 'b')).toHaveLength(0);
    ocean.dispose();
  });
});
