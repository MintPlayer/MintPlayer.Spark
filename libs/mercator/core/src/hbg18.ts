// NGI's Belgian hybrid quasi-geoid hBG18 (docs/mercator_surveying_PRD.md D27, D34), the second grid Mercator keeps beside the
// BD72 one (D20). NGI's own ReadMe: HDNG = hETRS89 - N, where N is the distance from the ellipsoid to the geoid, found by
// bilinear interpolation between the nodes, for Belgian territory only. HDNG is the Ostend height, the second general levelling
// (EPSG:5710). PROJ publishes the grid as `be_ign_hBG18.tif` and applies it the same way.

/** The grid's file as PROJ publishes it, and as the app serves it (`/grids/`). */
export const HBG18_FILE = 'be_ign_hBG18.tif';

/** The nodes of the grid, in degrees of ETRS89: the first is the north-west one, and a row runs eastwards. */
export interface Hbg18Grid {
  readonly west: number;
  readonly north: number;
  /** The distance between two nodes of a row, and between two rows, in degrees. */
  readonly stepLongitude: number;
  readonly stepLatitude: number;
  readonly columns: number;
  readonly rows: number;
  /** N in metres, row by row from the north. */
  readonly values: ArrayLike<number>;
}

let grid: Hbg18Grid | null = null;

/** Takes the grid, as `loadHbg18` (`@mintplayer/mercator-core/hbg18-grid`) reads it from the file's bytes. */
export function applyHbg18(read: Hbg18Grid): void {
  grid = read;
}

/** Whether hBG18 has been loaded. Before that, no height can be given. */
export const hbg18Loaded = (): boolean => grid !== null;

/** Forgets the grid. For tests. */
export function clearHbg18(): void {
  grid = null;
}

/**
 * The distance N from the ellipsoid to the geoid, in metres, at a place in ETRS89 degrees. Null outside the grid (1° to 7° E,
 * 48.5° to 52.5° N, of which only Belgian territory counts), and before it has loaded.
 */
export function geoidSeparation(longitude: number, latitude: number): number | null {
  if (grid === null || !Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  const { west, north, stepLongitude, stepLatitude, columns, rows, values } = grid;
  const column = (longitude - west) / stepLongitude;
  const row = (north - latitude) / stepLatitude;
  if (column < 0 || row < 0 || column > columns - 1 || row > rows - 1) return null;
  // On the last node the cell is the one before it, with the whole weight on the node.
  const c0 = Math.min(Math.floor(column), columns - 2);
  const r0 = Math.min(Math.floor(row), rows - 2);
  const fc = column - c0;
  const fr = row - r0;
  const at = (r: number, c: number): number => values[r * columns + c];
  const top = at(r0, c0) * (1 - fc) + at(r0, c0 + 1) * fc;
  const bottom = at(r0 + 1, c0) * (1 - fc) + at(r0 + 1, c0 + 1) * fc;
  return top * (1 - fr) + bottom * fr;
}

/**
 * The Ostend height for an ellipsoidal height above GRS80 at a place in ETRS89 degrees (D27). Null outside the grid, and
 * before it has loaded.
 */
export function ostendHeight(longitude: number, latitude: number, ellipsoidalHeight: number): number | null {
  const separation = geoidSeparation(longitude, latitude);
  return separation === null ? null : ellipsoidalHeight - separation;
}
