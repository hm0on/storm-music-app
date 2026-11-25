/* Fictional catalog. Each track carries its own ripple preset:
   bpm      – beat rate that launches rings
   life     – how many beats a ring lives before it fades out
   speed    – ease-out exponent of the ring radius (higher = faster burst, slower drift)
   thick    – band thickness per beat, in cells (cycled)
   amp      – brightness per beat (cycled, gives accents)
   segs     – [min, max] angular segments a ring is split into
   gap      – base probability that a segment is missing (grows outward)
   tail     – length of the fragment trail behind the leading edge, in cells
   offbeat  – brightness of half-beat rings (0 = none)
   reach    – multiplier of the maximum radius
   Each track also has a generated pixel cover (motif + OKLCH hues); the ripple's colour is
   extracted from that cover at runtime. */
window.NocturneData = {
  START: { index: 0, elapsed: 72.4 },
  TRACKS: [
    {
      id: 'low-signal', title: 'Low Signal', artist: 'Mira Voss', duration: 228,
      cover: { motif: 'horizon', hue: 62, hue2: 28 },
      preset: { seed: 11, bpm: 84, life: 5, speed: 1.7, reach: 1, thick: [3, 1, 2, 1], amp: [1, 0.55, 0.82, 0.5], segs: [9, 16], gap: 0.3, tail: 9, offbeat: 0 },
    },
    {
      id: 'sodium-hours', title: 'Sodium Hours', artist: 'The Quiet Relay', duration: 252,
      cover: { motif: 'sodium', hue: 88, hue2: 60 },
      preset: { seed: 23, bpm: 96, life: 4.5, speed: 1.4, reach: 0.96, thick: [2, 2, 1], amp: [1, 0.7, 0.6], segs: [5, 9], gap: 0.38, tail: 6, offbeat: 0.42 },
    },
    {
      id: 'afterglow-telemetry', title: 'Afterglow Telemetry', artist: 'Juno Kestrel', duration: 201,
      cover: { motif: 'telemetry', hue: 352, hue2: 300 },
      preset: { seed: 37, bpm: 110, life: 6, speed: 2.0, reach: 1.04, thick: [1, 1, 3, 1, 1, 2], amp: [1, 0.5, 0.9, 0.5, 0.65, 0.5], segs: [14, 24], gap: 0.2, tail: 4, offbeat: 0 },
    },
    {
      id: 'night-shift-cartography', title: 'Night Shift Cartography', artist: 'Okoye & Lark', duration: 304,
      cover: { motif: 'contour', hue: 192, hue2: 150 },
      preset: { seed: 41, bpm: 72, life: 4, speed: 1.3, reach: 1, thick: [4, 1.5], amp: [1, 0.6], segs: [4, 7], gap: 0.45, tail: 14, offbeat: 0 },
    },
    {
      id: 'static-lullaby', title: 'Static Lullaby', artist: 'Ines Marlowe', duration: 178,
      cover: { motif: 'static', hue: 300, hue2: 255 },
      preset: { seed: 53, bpm: 64, life: 3.6, speed: 1.15, reach: 0.92, thick: [2.5], amp: [0.9], segs: [10, 12], gap: 0.16, tail: 18, offbeat: 0 },
    },
    {
      id: 'harbor-frequency', title: 'Harbor Frequency', artist: 'Teodor Ash', duration: 276,
      cover: { motif: 'harbor', hue: 165, hue2: 220 },
      preset: { seed: 67, bpm: 102, life: 5.5, speed: 1.8, reach: 1, thick: [1.5, 1, 1], amp: [1, 0.55, 0.55], segs: [6, 20], gap: 0.32, tail: 7, offbeat: 0.5 },
    },
    {
      id: 'ember-protocol', title: 'Ember Protocol', artist: 'Vela Nights', duration: 219,
      cover: { motif: 'ember', hue: 30, hue2: 70 },
      preset: { seed: 79, bpm: 120, life: 7, speed: 2.2, reach: 1.06, thick: [2, 1, 1, 1], amp: [1, 0.45, 0.7, 0.45], segs: [12, 18], gap: 0.25, tail: 5, offbeat: 0 },
    },
    {
      id: 'long-wave-goodnight', title: 'Long Wave Goodnight', artist: 'Saskia Oro', duration: 370,
      cover: { motif: 'longwave', hue: 272, hue2: 320 },
      preset: { seed: 97, bpm: 58, life: 3.2, speed: 1.2, reach: 0.98, thick: [5, 2], amp: [1, 0.62], segs: [3, 5], gap: 0.5, tail: 20, offbeat: 0 },
    },
  ],
};
