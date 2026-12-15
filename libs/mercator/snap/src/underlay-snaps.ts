import type { Vec2 } from '@mintplayer/mercator-core';
import type { PdfUnderlay } from '@mintplayer/mercator-cad';
import type { SnapKind } from './snap-index';

// Snapping to the drawn lines of a PDF underlay (annotation PRD D26, F6). The lines are the PDF's own, extracted by the `underlay`
// library (`extractLines`) and indexed by `buildLineIndex` over the page's plane (page units, x right, y up, the page as it is
// shown). The app owns them, one set for each file and page: it gives this module a source that returns them for an underlay.

/** The lines of one page, as `extractLines` made them (x0, y0, x1, y1 each) and an index over them (`LineIndex.near`). */
export interface PageLines {
  readonly lines: Float32Array;
  near(x: number, y: number, radius: number, limit?: number): readonly { readonly id: number; readonly distance: number; readonly x: number; readonly y: number }[];
}

/** The page lines of an underlay, or null while they are not loaded (the snap is then absent, never wrong). */
export interface UnderlayLineSource {
  pageLines(underlay: PdfUnderlay): PageLines | null;
}

/** A point of an underlay's lines that a snap can take. */
export interface UnderlaySnap {
  readonly at: Vec2;
  readonly kind: Extract<SnapKind, 'endpoint' | 'midpoint' | 'nearest'>;
}

const MOST_LINES = 8;

/**
 * The snap points of an underlay's lines within `radius` (drawing units) of a world point: the ends and the middle of each line near it,
 * and the closest point on it. A line that is hidden by the underlay's clip, and the layers switched off, are the source's business:
 * it leaves them out of the lines it gives.
 */
export function underlaySnaps(underlay: Pick<PdfUnderlay, 'insertPoint' | 'rotation' | 'xScale' | 'yScale'>, source: PageLines | null, world: Vec2, radius: number): UnderlaySnap[] {
  if (source === null || !(radius > 0) || !(underlay.xScale > 0) || !(underlay.yScale > 0)) return [];
  const [c, s] = [Math.cos(underlay.rotation), Math.sin(underlay.rotation)];
  const [dx, dy] = [world[0] - underlay.insertPoint.x, world[1] - underlay.insertPoint.y];
  const page: Vec2 = [(c * dx + s * dy) / underlay.xScale, (-s * dx + c * dy) / underlay.yScale];
  // Page units for the radius: the larger scale's, so that nothing near is missed; the distance test below is in drawing units.
  const pageRadius = radius / Math.min(underlay.xScale, underlay.yScale);
  const toWorld = (x: number, y: number): Vec2 => {
    const [px, py] = [x * underlay.xScale, y * underlay.yScale];
    return [underlay.insertPoint.x + px * c - py * s, underlay.insertPoint.y + px * s + py * c];
  };
  const found: UnderlaySnap[] = [];
  const near = (p: Vec2): boolean => Math.hypot(p[0] - world[0], p[1] - world[1]) <= radius;
  for (const line of source.near(page[0], page[1], pageRadius, MOST_LINES)) {
    const at = line.id * 4;
    const [x0, y0, x1, y1] = [source.lines[at], source.lines[at + 1], source.lines[at + 2], source.lines[at + 3]];
    for (const [x, y, kind] of [[x0, y0, 'endpoint'], [x1, y1, 'endpoint'], [(x0 + x1) / 2, (y0 + y1) / 2, 'midpoint'], [line.x, line.y, 'nearest']] as const) {
      const p = toWorld(x, y);
      if (near(p)) found.push({ at: p, kind });
    }
  }
  return found;
}
