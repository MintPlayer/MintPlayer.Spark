import type { Vec2 } from '@mintplayer/mercator-core';
import { SnapCellSet, type LayerFilter, type SnapKind, type SnapOptions, type SnapResult, type UnderlaySnap } from '@mintplayer/mercator-snap';

// Snapping to the drawn lines of a PDF underlay (annotation PRD D26, F6, M9). The corners and the centre of a picture, and of an underlay, are
// snaps of the drawing's own shapes already (`frames.ts` in the snap library, through the worker's packed snaps). The lines of a PDF are the
// page's, not the drawing's: they are made by pdf.js on the page, so this set of cells asks the pictures for them when the cells have no snap.

/** The order a snap of a line is preferred in, as the drawing's own snaps are (an end before a middle before the nearest point). */
const PREFERENCE: readonly SnapKind[] = ['endpoint', 'midpoint', 'nearest'];

/** The best snap among those of a PDF's lines: only the kinds the running snaps allow, the preferred kind first, then the closest. */
export function bestLineSnap(found: readonly UnderlaySnap[], cursor: Vec2, options: SnapOptions): SnapResult | null {
  let best: SnapResult | null = null;
  let rank = PREFERENCE.length;
  for (const snap of found) {
    if (options.kinds !== undefined && !options.kinds.has(snap.kind)) continue;
    const at = PREFERENCE.indexOf(snap.kind);
    const distance = Math.hypot(snap.at[0] - cursor[0], snap.at[1] - cursor[1]);
    if (best === null || at < rank || (at === rank && distance < best.distance)) {
      best = { kind: snap.kind, point: snap.at, ids: [], distance };
      rank = at;
    }
  }
  return best;
}

/**
 * The page's snaps, plus the lines of the PDF pages under the cursor. A snap of the drawing's own shapes wins: a PDF is a background, and
 * a line of it is taken only where nothing of the drawing is near. A kind of snap that is switched off finds nothing here either.
 */
export class PictureSnapCellSet extends SnapCellSet {
  constructor(private readonly lines: (world: Vec2, radius: number) => readonly UnderlaySnap[]) {
    super();
  }

  override snap(cursor: Vec2, radius: number, options: SnapOptions, drawn: Iterable<number>, hidden?: LayerFilter, edits?: string): SnapResult | null {
    const own = super.snap(cursor, radius, options, drawn, hidden, edits);
    if (own !== null) return own;
    return bestLineSnap(this.lines(cursor, radius), cursor, options);
  }
}
