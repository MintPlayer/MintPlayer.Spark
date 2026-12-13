import { lccForward, PROJECTED_CRS, type ProjectedCrs } from './crs';
import type { Vec2 } from './geometry';

// Which system a list's coordinates are in (docs/mercator_surveying_PRD.md D10). Lambert 2008 was laid 500 km east and north of
// Lambert 72 so that the two can't be mistaken for each other, and a list never says which it has.

/** Where a system's valid area lies in its own coordinates: [minX, minY, maxX, maxY]. */
export function areaOf({ projection, bounds: [west, south, east, north] }: ProjectedCrs): readonly [number, number, number, number] {
  // The edges bend: their middles count too.
  const points = [west, (west + east) / 2, east].flatMap((lon) => [south, (south + north) / 2, north].map((lat) => lccForward(projection, lon, lat)));
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const AREAS = Object.values(PROJECTED_CRS).map((crs) => ({ code: crs.code, area: areaOf(crs) }));

/** A few points may be wrong, or lie outside: this share of them has to be in the area. */
const MOST = 0.9;

/** The projected CRS in whose area these points lie; null for a system of their own, and for no points. */
export function crsOfPoints(points: readonly Vec2[]): string | null {
  if (points.length === 0) return null;
  return AREAS.find(({ area: [x0, y0, x1, y1] }) => points.filter(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1).length >= points.length * MOST)?.code ?? null;
}

/** The projected CRS with this false origin, as an instrument's file names its projection; null for another one. */
export const crsOfOrigin = (falseEasting: number, falseNorthing: number): string | null =>
  Object.values(PROJECTED_CRS).find(({ projection }) => Math.abs(projection.falseEasting - falseEasting) < 1 && Math.abs(projection.falseNorthing - falseNorthing) < 1)?.code ?? null;
