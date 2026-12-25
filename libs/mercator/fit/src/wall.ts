import { fitStroke } from './stroke';
import type { Points } from './surface';

/** A wall is looked for this near to the line, at its ends too, in bands this wide. */
const REACH = 0.3;
const BAND = 0.02;
/** The length of a piece that has a wall or has none. */
const PIECE = 0.1;
const MOST_TURNS = 200;
/** So much of the line has to have a wall: windows and doors are open, but walls that are only crossed are no wall along it. */
const LEAST_COVERED = 0.35;
/** Of walls that are nearly as long, as the two faces of one are, the nearest is meant. */
const AS_LONG = 0.85;

/**
 * The wall along a line that was drawn from (0, 0) to (`long`, 0), in metres (docs/mercator_3d_views_PRD.md D43): how far it is turned from the
 * line, and how far beside it, to the left, the middle of it lies. Null when there is no wall along it.
 *
 * Every small turn is tried, and counted is how much of the line has points in one band. A fit alone is not enough: near a line that is some
 * degrees off, both faces of the wall cross the band, and it lays its line from the one to the other.
 */
export function wallAlong(points: Points, long: number): { readonly turn: number; readonly beside: number } | null {
  const half = long / 2;
  const pieces = Math.max(1, Math.ceil(long / PIECE));
  const bands = Math.ceil((2 * REACH) / BAND);
  const step = Math.max(BAND / 2 / half, REACH / half / MOST_TURNS);
  const tries: { slope: number; beside: number; covered: number }[] = [];
  const seen = new Uint8Array(pieces * bands);
  for (let turn = -Math.ceil(REACH / half / step); turn * step <= REACH / half; turn++) {
    const slope = turn * step;
    seen.fill(0);
    for (let i = 0; i < points.x.length; i++) {
      const band = Math.floor((points.y[i] - slope * (points.x[i] - half) + REACH) / BAND);
      const piece = Math.floor(points.x[i] / PIECE);
      if (band >= 0 && band < bands && piece >= 0 && piece < pieces) seen[band * pieces + piece] = 1;
    }
    // A wall may stand on the edge between two bands.
    for (let band = 0; band + 1 < bands; band++) {
      let covered = 0;
      for (let piece = 0; piece < pieces; piece++) covered += seen[band * pieces + piece] | seen[(band + 1) * pieces + piece];
      tries.push({ slope, beside: (band + 1) * BAND - REACH, covered: covered / pieces });
    }
  }
  const most = tries.reduce((high, { covered }) => Math.max(high, covered), 0);
  if (most < LEAST_COVERED) return null;
  let best = tries.filter(({ covered }) => covered >= AS_LONG * most).reduce((a, b) => (Math.abs(b.beside) < Math.abs(a.beside) - BAND || (Math.abs(b.beside) < Math.abs(a.beside) + BAND && b.covered > a.covered) ? b : a));
  // Then a line through its points, twice, as the first may have missed some at the ends.
  for (let i = 0; i < 2; i++) {
    const found = fitStroke(points, { from: [0, best.beside - best.slope * half], to: [long, best.beside + best.slope * half] }, 2 * BAND);
    if (found === null) return null;
    const slope = (found.to[1] - found.from[1]) / (found.to[0] - found.from[0]);
    best = { ...best, slope, beside: found.from[1] + (half - found.from[0]) * slope };
  }
  return { turn: Math.atan(best.slope), beside: best.beside };
}
