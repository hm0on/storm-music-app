import { describe, expect, test } from 'vitest';
import { MediaClock } from './clock';

/* The media element reports time in coarse steps; the clock should read smoothly in between. */
const drive = (clock: MediaClock, from: number, to: number, opts: { step?: number; media?: (wall: number) => number; playing?: boolean } = {}) => {
  const { step = 250, media = (w: number) => w / 1000, playing = true } = opts;
  const out: { wall: number; t: number; truth: number }[] = [];
  for (let wall = from; wall <= to; wall += 16) {
    const reported = media(Math.floor(wall / step) * step); // updates only every `step` ms
    clock.sync(reported, wall, playing);
    out.push({ wall, t: clock.now(wall), truth: media(wall) });
  }
  return out;
};

describe('MediaClock', () => {
  test('reads smoothly between coarse media updates', () => {
    const c = new MediaClock();
    const samples = drive(c, 0, 4000).filter((s) => s.wall > 600);
    for (let i = 1; i < samples.length; i++) expect(samples[i].t).toBeGreaterThan(samples[i - 1].t);
    for (const s of samples) expect(Math.abs(s.t - s.truth)).toBeLessThan(0.04);
  });

  test('snaps to a seek', () => {
    const c = new MediaClock();
    drive(c, 0, 1000);
    c.sync(42, 1016, true);
    expect(c.now(1016)).toBeCloseTo(42, 2);
  });

  test('stops running ahead when playback stalls', () => {
    const c = new MediaClock();
    drive(c, 0, 1000);
    // buffering: the media time is stuck at 1.0 for two seconds
    let t = 0;
    for (let wall = 1016; wall <= 3000; wall += 16) {
      c.sync(1.0, wall, true);
      t = c.now(wall);
    }
    expect(t).toBeLessThan(1.2);
  });

  test('paused: the media time as is', () => {
    const c = new MediaClock();
    drive(c, 0, 1000);
    c.sync(0.75, 1100, false);
    expect(c.now(1500)).toBeCloseTo(0.75, 3);
  });
});
