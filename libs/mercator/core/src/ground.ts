import { BELGIAN_LAMBERT_2008, lccInverse, lccScaleFactor, PROJECTED_CRS } from './crs';
import type { Vec2 } from './geometry';
import { transformPoint } from './transforms';

// The distance on the ground beside the one in the drawing (docs/mercator_surveying_PRD.md D28). A map projection stretches, and it
// lies at sea level while the ground lies higher: over 100 m that is up to a centimetre in Belgium.

/**
 * How high sea level (the Ostend datum) lies above GRS80's ellipsoid in Belgium, in metres. It differs by a few metres over the
 * country, and 6 m is 1 mm over a kilometre, so one number does.
 */
const SEA_LEVEL = 43;

/** The earth's mean radius of curvature in the middle of Belgium, on GRS80: √(M·N) at 50.5° north, in metres. */
const RADIUS = 6_382_000;

/**
 * The distance on the ground between two places of a system Mercator knows, both at `height` above sea level; in metres, as the
 * coordinates are. Null for another system. The places are taken in Lambert 2008 first, whichever system they are in, so the two
 * Belgian systems give the same answer: the ground is the same.
 */
export function groundDistance(crs: string, from: Vec2, to: Vec2, height: number): number | null {
  if (!(crs in PROJECTED_CRS)) return null;
  const { code, projection } = BELGIAN_LAMBERT_2008;
  const [a, b] = [from, to].map((place) => transformPoint(crs, code, place).point);
  const grid = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!Number.isFinite(grid)) return null;
  const scaleAt = ([x, y]: Vec2): number => lccScaleFactor(projection, lccInverse(projection, x, y)[1]);
  // Simpson over the line: the scale changes with the latitude.
  const scale = (scaleAt(a) + 4 * scaleAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) + scaleAt(b)) / 6;
  return (grid / scale) * (1 + (height + SEA_LEVEL) / RADIUS);
}
