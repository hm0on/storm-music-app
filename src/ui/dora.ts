/* Dora mode: Dora (the singer) takes Spiky's place on the wave button, the interface turns pink,
   five quick taps on her play one of her phrases; in the full mode a short Dora video may also
   pop up in the player now and then (a 1% chance every five minutes). */
import face from '../assets/dora/face.png';
import hello from '../assets/dora/phrase-hello.mp3';
import phrase2 from '../assets/dora/phrase-2.mp3';
import video1 from '../assets/dora/video-1.mp4';
import video2 from '../assets/dora/video-2.mp4';
import video3 from '../assets/dora/video-3.mp4';

export const DORA_FACE = face;
export const DORA_PHRASES = [hello, phrase2];
export const DORA_VIDEOS = [video1, video2, video3];
export const DORA_VIDEO_EVERY_MS = 5 * 60_000;
export const DORA_VIDEO_CHANCE = 0.01;
/** Dora's pink, for the interface colour. */
export const DORA_PINK = '#ff4fa3';

/** Counts quick taps: true on the `need`-th tap in a row, each within `gapMs` of the last. */
export const createTapCounter = (need = 5, gapMs = 450) => {
  let count = 0;
  let last = -Infinity;
  return (now: number) => {
    count = now - last <= gapMs ? count + 1 : 1;
    last = now;
    if (count < need) return false;
    count = 0;
    return true;
  };
};

/** One roll of the five-minute die: does a video play now? */
export const rollDoraVideo = (rnd: () => number = Math.random) => rnd() < DORA_VIDEO_CHANCE;

export const pickOne = <T,>(items: T[], rnd: () => number = Math.random): T => items[Math.floor(rnd() * items.length)];

let voice: HTMLAudioElement | null = null;
/** One of Dora's phrases, over the music (a new tap cuts the previous one short). */
export const sayDoraPhrase = (volume: number) => {
  voice?.pause();
  voice = new Audio(pickOne(DORA_PHRASES));
  voice.volume = Math.min(1, Math.max(0.15, volume));
  void voice.play().catch(() => {});
};

/** Ask the player to show a Dora video now (the Settings button, and the five-minute roll). */
export const DORA_VIDEO_EVENT = 'storm:dora-video';
export const showDoraVideo = () => window.dispatchEvent(new Event(DORA_VIDEO_EVENT));
