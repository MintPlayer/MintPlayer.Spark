import proj4, { type Converter } from 'proj4';
import { PROJECTED_CRS } from './crs';
import type { Vec2 } from './geometry';

/** WGS 84 geographic, longitude first, as proj4 names it. */
export const WGS84 = 'EPSG:4326';
/** ETRS89 geographic, longitude first: what a Belgian GNSS receiver gives (§5.25). */
export const ETRS89 = 'EPSG:4258';

/** NGI's BD72 → ETRS89 grid (D20): proj4's key for it, and its file as the app serves it (`/grids/`). */
export const BD72_GRID = 'be_ign_bd72lb72_etrs89lb08';
export const BD72_GRID_FILE = `${BD72_GRID}.tif`;

/**
 * NGI's grid as plain values: `loadBd72Grid` reads them from the file, and they can be posted to a worker, which then applies them
 * without geotiff.js. An image's first node is its north-west one, its rows run eastwards, and its steps are in degrees.
 */
export interface Bd72Grid {
  readonly images: readonly Bd72GridImage[];
}
export interface Bd72GridImage {
  readonly columns: number;
  readonly rows: number;
  /** West, south, east and north, in degrees. */
  readonly box: readonly number[];
  /** The steps in longitude and latitude. */
  readonly scale: readonly number[];
  /** What a node's latitude and longitude shift by, in seconds. */
  readonly latitude: ArrayLike<number>;
  readonly longitude: ArrayLike<number>;
}

/** The key of a BD72 CRS's definition through the grid, beside its seven-parameter one under its own code. */
const GRID_SUFFIX = '+grid';
/**
 * Within this many degrees of the grid's edge, a point is taken as outside: the grid's area is in BD72 geographic, the
 * test in ETRS89, and the two differ by about 0.0015° (S6). Belgium lies well inside the margin (§5.25).
 */
const GRID_MARGIN = 0.003;

let registered = false;
/** The grid's area, ETRS89 longitude and latitude in degrees, once it has loaded: [west, south, east, north]. */
let gridArea: [number, number, number, number] | null = null;
let grid: Bd72Grid | null = null;
const converters = new Map<string, Converter>();

function register(): void {
  if (registered) return;
  for (const crs of Object.values(PROJECTED_CRS)) proj4.defs(crs.code, crs.proj4);
  proj4.defs(ETRS89, '+proj=longlat +ellps=GRS80 +no_defs');
  registered = true;
}

function converter(from: string, to: string): Converter {
  const key = `${from}>${to}`;
  let found = converters.get(key);
  if (found === undefined) {
    register();
    found = proj4(from, to);
    converters.set(key, found);
  }
  return found;
}

/** A point through a converter, or NaNs where the projection has no answer. */
function forward(convert: Converter, point: Vec2): Vec2 {
  try {
    const moved = convert.forward([point[0], point[1]]) as number[] | undefined;
    return moved && Number.isFinite(moved[0]) && Number.isFinite(moved[1]) ? [moved[0], moved[1]] : [Number.NaN, Number.NaN];
  } catch {
    return [Number.NaN, Number.NaN];
  }
}

/** The datum a CRS is on, as far as the grid goes: WGS 84 counts as ETRS89, within a metre. */
function datumOf(code: string): string | undefined {
  return code === ETRS89 || code === WGS84 ? 'ETRS89' : PROJECTED_CRS[code]?.datum;
}

/** Whether a transformation crosses between BD72 and another datum: NGI's grid's domain, and its credit's (D20). */
export function crossesBd72(from: string, to: string): boolean {
  const a = datumOf(from);
  const b = datumOf(to);
  return a !== b && (a === 'BD72' || b === 'BD72');
}

/** Whether a transformation crosses BD72 without the grid: then it is decimetres off (S6), and shown as "≈". */
export function approximate(from: string, to: string): boolean {
  return gridArea === null && crossesBd72(from, to);
}

/** The key of a CRS's definition for a transformation through the grid. */
function gridKey(code: string): string {
  return PROJECTED_CRS[code]?.proj4Grid ? `${code}${GRID_SUFFIX}` : code;
}

/**
 * A point of one CRS Mercator knows in another, through proj4js (D20, S6), and whether it is approximate. Between BD72
 * and ETRS89 it goes through NGI's grid once `loadBd72Grid` has read it, as PROJ's transformation does. Before that, and
 * outside the grid's area, where PROJ takes another operation, it applies the seven-parameter shift: 11–30 cm off (S6),
 * so approximate. Where a projection has no answer, the point is NaNs.
 */
export function transformPoint(from: string, to: string, point: Vec2): { point: Vec2; approximate: boolean } {
  if (!crossesBd72(from, to)) return { point: forward(converter(from, to), point), approximate: false };
  const area = gridArea;
  if (area !== null) {
    const [lon, lat] = from === ETRS89 ? point : forward(converter(from, ETRS89), point);
    const inside = lon >= area[0] + GRID_MARGIN && lon <= area[2] - GRID_MARGIN && lat >= area[1] + GRID_MARGIN && lat <= area[3] - GRID_MARGIN;
    if (inside) {
      const moved = forward(converter(gridKey(from), gridKey(to)), point);
      if (Number.isFinite(moved[0])) return { point: moved, approximate: false };
    }
  }
  return { point: forward(converter(from, to), point), approximate: true };
}

/** Points of one CRS in another, as `transformPoint` gives them. */
export function transform(from: string, to: string, points: readonly Vec2[]): Vec2[] {
  return points.map((p) => transformPoint(from, to, p).point);
}

/** Whether BD72's transformations go through NGI's grid. */
export function bd72GridLoaded(): boolean {
  return gridArea !== null;
}

/** NGI's grid once it has loaded, to hand to a worker, which can't read the file itself (`loadBd72Grid`). */
export function bd72Grid(): Bd72Grid | null {
  return grid;
}

/** The grid as proj4 asks for it: the part of a geotiff.js file it reads. */
function asTiff({ images }: Bd72Grid): Parameters<typeof proj4.nadgrid>[1] {
  const opened = images.map((image) => ({
    getWidth: () => image.columns,
    getHeight: () => image.rows,
    getBoundingBox: () => [...image.box],
    readRasters: async () => [image.latitude, image.longitude],
    fileDirectory: { getValue: () => image.scale },
  }));
  return { getImageCount: async () => opened.length, getImage: async (index: number) => opened[index] } as unknown as Parameters<typeof proj4.nadgrid>[1];
}

/**
 * Takes NGI's grid; from then on BD72 ↔ ETRS89 goes through it within its area, as PROJ's transformation does (S6: within
 * 0.064 mm). `loadBd72Grid` (`@mintplayer/mercator-core/bd72-grid`) reads it from the file's bytes.
 */
export async function applyBd72Grid(values: Bd72Grid): Promise<void> {
  register();
  const read = await proj4.nadgrid(BD72_GRID, asTiff(values)).ready;
  // proj4 holds a subgrid's corner in radians with longitude positive westward (its NTv2 convention).
  const toDegrees = 180 / Math.PI;
  let area: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const sub of read.subgrids) {
    const east = -sub.ll[0] * toDegrees;
    const west = -(sub.ll[0] + (sub.lim[0] - 1) * sub.del[0]) * toDegrees;
    const south = sub.ll[1] * toDegrees;
    const north = (sub.ll[1] + (sub.lim[1] - 1) * sub.del[1]) * toDegrees;
    area = [Math.min(area[0], west), Math.min(area[1], south), Math.max(area[2], east), Math.max(area[3], north)];
  }
  for (const crs of Object.values(PROJECTED_CRS)) {
    if (crs.proj4Grid) proj4.defs(`${crs.code}${GRID_SUFFIX}`, crs.proj4Grid);
  }
  gridArea = area;
  grid = values;
}
