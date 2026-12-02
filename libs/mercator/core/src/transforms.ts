import proj4 from 'proj4';
import { PROJECTED_CRS } from './crs';
import type { Vec2 } from './geometry';

/** WGS 84 geographic, longitude first, as proj4 names it. */
export const WGS84 = 'EPSG:4326';

let registered = false;

function register(): void {
  if (registered) return;
  for (const crs of Object.values(PROJECTED_CRS)) proj4.defs(crs.code, crs.proj4);
  registered = true;
}

/**
 * Transforms points between two CRSs Mercator knows, through proj4js (D20, S6). Between BD72 and ETRS89 this applies
 * the seven-parameter shift of the proj4 definition: S6 measures how far that is from NGI's grid-based transformation.
 */
export function transform(from: string, to: string, points: readonly Vec2[]): Vec2[] {
  register();
  const converter = proj4(from, to);
  return points.map((p) => {
    const [x, y] = converter.forward([p[0], p[1]]);
    return [x, y] as Vec2;
  });
}
