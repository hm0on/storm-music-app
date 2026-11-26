/* Scrolling for one-line titles that do not fit: how far and how long. */

const SPEED_PX_S = 70;
const AIR_PX = 24; // scroll a little past the end so the last letter clears the fade
const PAUSES_S = 2.4; // keyframes hold at both ends; they take part of the duration
const MAX_S = 20;

export type Marquee = { overflow: boolean; shift: number; duration: number };

export const marquee = (contentWidth: number, boxWidth: number): Marquee => {
  const hidden = Math.ceil(contentWidth - boxWidth);
  if (hidden <= 1) return { overflow: false, shift: 0, duration: 0 };
  const shift = hidden + AIR_PX;
  return { overflow: true, shift, duration: Math.min(MAX_S, shift / SPEED_PX_S + PAUSES_S) };
};
