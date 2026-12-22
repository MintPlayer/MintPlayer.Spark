import { areaOf, PieceLattice, type PieceMap, PROJECTED_CRS, transformPoint } from '@mintplayer/mercator-core';
import type { Box2 } from '@mintplayer/mercator-enclosure';
import { type Bend, mat4Identity, mat4Multiply, mat4Translate, type Mat4 } from '@mintplayer/mercator-view3d';
import { inMillimetres } from '../viewer/space/drawing-in-space';
import type { StoredDrawing } from '../viewer/space/stored-drawings';
import type { WorkerSpace } from '../viewer/space/worker-space';

// Drawings at their own coordinates in a project's 3D (docs/mercator_3d_views_PRD.md D27). The project has a point of the ground that lies at 0, so that
// an enclosure of 10 cm and a survey 230 km from where its coordinates start stand together.

/** The point that lies at 0 in a project's 3D, in metres. */
export interface ProjectOrigin {
  readonly crs: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** How many cells are read to find the ground: nearest the middle first, a few at a time. */
const AT_ONCE = 4;
const AT_MOST = 12;

const middle = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1];

/** The middle of a drawing, in its own units: of most of it, because one stray at 0,0 would pull the middle of its box away. */
function middleOf({ cells }: Pick<WorkerSpace, 'cells'>): readonly [number, number] | null {
  if (cells.length === 0) return null;
  return [middle(cells.map(({ box }) => (box[0] + box[2]) / 2)), middle(cells.map(({ box }) => (box[1] + box[3]) / 2))];
}

/** Round all of a drawing, in millimetres; null for an empty one. */
export const boxOf = ({ space, unit }: Pick<StoredDrawing, 'space' | 'unit'>): Box2 | null => boxRound(space.cells, unit);

function boxRound(cells: WorkerSpace['cells'], unit: number): Box2 | null {
  if (cells.length === 0) return null;
  const side = (at: 0 | 1 | 2 | 3, of: (...values: number[]) => number): number => cells.reduce((all, { box }) => of(all, box[at]), cells[0].box[at]) * unit;
  return [side(0, Math.min), side(1, Math.min), side(2, Math.max), side(3, Math.max)];
}

/**
 * Whether a drawing's coordinates say where it lies: its middle is where its system is used. What it says of itself isn't enough, because every new
 * drawing says Lambert 72, also one of an enclosure.
 */
export function hasCoordinates({ space, crs, unit }: Pick<StoredDrawing, 'space' | 'crs' | 'unit'>): boolean {
  const at = middleOf(space);
  return at !== null && liesIn(crs, (at[0] * unit) / 1000, (at[1] * unit) / 1000);
}

/** Whether a point, in metres, is where this system is used. */
export function liesIn(crs: string, x: number, y: number): boolean {
  const system = PROJECTED_CRS[crs];
  if (system === undefined) return false;
  const [left, bottom, right, top] = areaOf(system);
  return x >= left && x <= right && y >= bottom && y <= top;
}

/** How far to the left of the point at 0 a drawing with coordinates in its system begins, in millimetres, without what strayed out of where the system is used. */
export function leftOf({ space, unit }: Pick<StoredDrawing, 'space' | 'unit'>, { crs, x }: ProjectOrigin): number {
  const [west, south, east, north] = areaOf(PROJECTED_CRS[crs]).map((metres) => (metres * 1000) / unit);
  const box = boxRound(
    space.cells.filter(({ box }) => box[0] >= west && box[1] >= south && box[2] <= east && box[3] <= north),
    unit,
  );
  return box === null ? 0 : box[0] - x * 1000;
}

/** The point for a project whose first drawing with coordinates this is: the middle of it and the height that things have there, in whole metres. */
export async function originFrom({ space, crs, unit }: StoredDrawing): Promise<ProjectOrigin> {
  const [x, y] = middleOf(space) ?? [0, 0];
  const near = space.cells
    .map(({ id, box }) => ({ id, far: Math.hypot((box[0] + box[2]) / 2 - x, (box[1] + box[3]) / 2 - y) }))
    .sort((a, b) => a.far - b.far)
    .slice(0, AT_MOST);
  let ground: number | null = null;
  for (let at = 0; ground === null && at < near.length; at += AT_ONCE) {
    const contents = await space.read(near.slice(at, at + AT_ONCE).map(({ id }) => id));
    const heights = contents.flatMap(({ heights }) => [...heights]);
    if (heights.length > 0) ground = middle(heights);
  }
  const metres = unit / 1000;
  return { crs, x: Math.round(x * metres), y: Math.round(y * metres), z: Math.floor((ground ?? 0) * metres) };
}

/** Where a drawing stands with its own coordinates; its heights are `stretch` times larger, from the height that lies at 0. */
export const placeByCoordinates = ({ x, y, z }: ProjectOrigin, unit: number, stretch: number): Mat4 =>
  mat4Multiply(mat4Translate(-x * 1000, -y * 1000, -z * 1000 * stretch), inMillimetres(unit, stretch));

/** A member's coordinates converted into the project's system (docs/mercator_field_scans_PRD.md D41), in the member's own numbers. */
export interface Conversion extends Bend {
  /** The member's own system. */
  readonly from: string;
  /** Across BD72 without NGI's grid: decimetres off (D20). */
  readonly approximate: boolean;
}

/** The conversion of a member in `from`, whose unit is `unit` millimetres, into `to`: through the map of each piece of 50 m. */
export function conversionOf(from: string, to: string, unit: number): Conversion {
  const lattice = new PieceLattice(from, to, unit / 1000);
  return {
    from,
    approximate: lattice.approximate,
    point: (x, y) => lattice.point(x, y),
    points: ([x, y], positions) => lattice.points([x, y], positions),
    near: (x, y) => matrixOf(lattice.mapAt(x, y)),
  };
}

/** A piece's map as a matrix of the member's numbers: its plan through the map, its heights as they are. */
function matrixOf(map: PieceMap | null): Mat4 {
  if (map === null) return mat4Identity();
  const {
    from: [fx, fy],
    to: [tx, ty],
    linear: [a, b, c, d],
  } = map;
  return Float64Array.of(a, c, 0, 0, b, d, 0, 0, 0, 0, 1, 0, tx - a * fx - b * fy, ty - c * fx - d * fy, 0, 1);
}

/** The same point of the ground in another system. */
export function originIn(crs: string, { crs: from, x, y, z }: ProjectOrigin): ProjectOrigin {
  // Without the correction grid it can be 30 cm off, and that is as good a point as any.
  const [toX, toY] = transformPoint(from, crs, [x, y]).point;
  return { crs, x: Math.round(toX), y: Math.round(toY), z };
}
