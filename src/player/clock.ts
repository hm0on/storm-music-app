/* A smooth clock for visuals. The media element reports its time in coarse steps (and jumps on
   seeks, stalls while buffering); animation needs a value that advances every frame. Between
   reports the clock runs on wall time, small drifts are slewed out, big jumps snap, and it never
   runs more than a moment ahead of a stalled player. */

const SNAP_S = 0.25; // a difference this large is a seek, not drift
const SLEW = 0.15; // share of a small drift corrected per new report
const MAX_AHEAD_S = 0.15; // how far past the last report the clock may run while stalled

export class MediaClock {
  private anchorMedia = 0;
  private anchorWall = 0;
  private lastReported = NaN;
  private lastReportWall = 0;
  private playing = false;

  /** Feed the player's current time once per frame. */
  sync(mediaTime: number, wallMs: number, playing: boolean) {
    const changed = mediaTime !== this.lastReported;
    if (changed) {
      this.lastReported = mediaTime;
      this.lastReportWall = wallMs;
    }
    if (!playing || !this.playing) {
      this.playing = playing;
      this.anchorMedia = mediaTime;
      this.anchorWall = wallMs;
      return;
    }
    const predicted = this.predict(wallMs);
    const drift = mediaTime - predicted;
    if (Math.abs(drift) > SNAP_S) {
      this.anchorMedia = mediaTime;
      this.anchorWall = wallMs;
    } else if (changed) {
      // a fresh report: lean towards it without a visible jump
      this.anchorMedia = predicted + drift * SLEW;
      this.anchorWall = wallMs;
    }
  }

  private predict(wallMs: number) {
    return this.anchorMedia + (wallMs - this.anchorWall) / 1000;
  }

  /** The smoothed media time at `wallMs`. */
  now(wallMs: number) {
    if (!this.playing) return this.anchorMedia;
    const t = this.predict(wallMs);
    // when reports stop arriving (buffering), hold near the last one instead of running on
    const stalledFor = (wallMs - this.lastReportWall) / 1000;
    if (stalledFor > 0.5) return Math.min(t, this.lastReported + MAX_AHEAD_S);
    return t;
  }
}
