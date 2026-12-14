import type { Viewport } from '@mintplayer/mercator-cad';

// A viewport's scale as the surveyor says it: 1:n (annotation PRD D9). A viewport shows `viewHeight` of the model in `height` of
// the paper. The paper is in mm and the model in metres (the units of a plan, styles PRD D4), so 1 mm of paper at 1:1 is
// `unit` = 0.001 model units; a drawing in other units gives its own.

/** Model units that 1 mm of paper stands for at the scale 1:1: a drawing in metres. */
export const METRES_PER_MM = 0.001;

/** The n of 1:n of a viewport; null for one that shows nothing (no height). */
export function viewportScaleOf(viewport: Pick<Viewport, 'height' | 'viewHeight'>, unit = METRES_PER_MM): number | null {
  if (!(viewport.height > 0) || !(viewport.viewHeight > 0)) return null;
  return viewport.viewHeight / (viewport.height * unit);
}

/** Sets the viewport to 1:n, keeping its centre: the model height it shows becomes the paper height times n. False for a scale that is no positive number. */
export function setViewportScale(viewport: Pick<Viewport, 'height' | 'viewHeight'>, n: number, unit = METRES_PER_MM): boolean {
  if (!(n > 0) || !Number.isFinite(n) || !(viewport.height > 0)) return false;
  viewport.viewHeight = viewport.height * n * unit;
  return true;
}
