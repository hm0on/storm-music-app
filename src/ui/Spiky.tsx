import { SPIKY_GRID } from '../visual/mascot';

/* The creature itself: a tiny pixel canvas, drawn every frame by useVisual (see rasterSpiky). */
export const Spiky = () => (
  <canvas className="spiky" width={SPIKY_GRID.w} height={SPIKY_GRID.h} aria-hidden="true" />
);
