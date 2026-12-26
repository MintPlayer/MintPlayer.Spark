import type { Entity } from './generated/entities/entity';
import { Arc, Circle, Line, Point } from './generated/entities/line';
import { LwPolyline, LwPolylineVertex } from './generated/entities/lwpolyline';
import { Polyline3D } from './generated/entities/polyline';
import { XY, XYZ } from './generated/math/points';
import { cornersOf } from './strip-section';

/** A line on the plan, looked across from its right to its left, and how far behind it is seen. In drawing units. */
export interface SideView {
  readonly from: readonly [number, number];
  readonly to: readonly [number, number];
  readonly depth: number;
}

type Place = readonly [number, number, number];

/** The places of a shape, with their heights; null for one that this can't show from the side. */
function pathOf(entity: Entity): { readonly places: readonly Place[]; readonly closed: boolean } | null {
  if (entity instanceof Line) return { places: [entity.startPoint, entity.endPoint].map(({ x, y, z }) => [x, y, z]), closed: false };
  if (entity instanceof Polyline3D) return { places: entity.vertices.map(({ location: { x, y, z } }) => [x, y, z]), closed: entity.isClosed() };
  // One that is drawn on a plane of its own, and not on the plan's.
  if ((entity instanceof Circle || entity instanceof LwPolyline) && entity.normal.z < 0.999999) return null;
  const drawn = cornersOf(entity);
  if (drawn === null) return null;
  const height = entity instanceof LwPolyline ? entity.elevation : entity instanceof Arc || entity instanceof Circle ? entity.center.z : 0;
  return { places: drawn.corners.map(([x, y]) => [x, y, height]), closed: drawn.closed };
}

/**
 * A shape of a plan seen from the side, as loose shapes (docs/mercator_3d_views_PRD.md D46): x is the distance along the line, y the height. What
 * lies before the line, beyond the depth or past the ends is cut off, so one shape can give several, or none. Null for a shape that it can't show.
 */
export function sideViewOf(entity: Entity, { from, to, depth }: SideView): Entity[] | null {
  const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const [ux, uy] = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
  /** Along the line, behind it, and the height. */
  const seen = ([x, y, z]: Place): Place => [(x - from[0]) * ux + (y - from[1]) * uy, (y - from[1]) * ux - (x - from[0]) * uy, z];
  if (entity instanceof Point) {
    const [x, behind, z] = seen([entity.location.x, entity.location.y, entity.location.z]);
    if (x < 0 || x > long || behind < 0 || behind > depth) return [];
    const point = new Point();
    point.location = new XYZ(x, z, 0);
    return [point];
  }
  const path = pathOf(entity);
  if (path === null) return null;
  const places = path.places.map(seen);
  if (path.closed && places.length > 1) places.push(places[0]);
  const runs: [number, number][][] = [];
  let open = false;
  for (let i = 0; i + 1 < places.length; i++) {
    const [a, b] = [places[i], places[i + 1]];
    const part = within(a, b, [long, depth]);
    if (part === null) {
      open = false;
      continue;
    }
    const at = (t: number): [number, number] => [a[0] + t * (b[0] - a[0]), a[2] + t * (b[2] - a[2])];
    if (!open || part[0] > 0) runs.push([at(part[0])]);
    runs.at(-1)!.push(at(part[1]));
    open = part[1] === 1;
  }
  return runs.flatMap((run): Entity[] => {
    // Level lines straight away from who looks are no more than a dot.
    const corners = run.filter(([x, y], i) => i === 0 || Math.hypot(x - run[i - 1][0], y - run[i - 1][1]) > 1e-9);
    if (corners.length < 2) return [];
    if (corners.length === 2) {
      const line = new Line();
      [line.startPoint, line.endPoint] = corners.map(([x, y]) => new XYZ(x, y, 0));
      return [line];
    }
    const polyline = new LwPolyline();
    polyline.vertices = corners.map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
    return [polyline];
  });
}

/** The part of a piece that lies between 0 and the given ends, along and behind, from 0 to 1; null when none does. */
function within(a: Place, b: Place, ends: readonly [number, number]): readonly [number, number] | null {
  let [start, end] = [0, 1];
  for (const axis of [0, 1] as const) {
    const step = b[axis] - a[axis];
    if (step === 0) {
      if (a[axis] < 0 || a[axis] > ends[axis]) return null;
      continue;
    }
    const [one, other] = [-a[axis] / step, (ends[axis] - a[axis]) / step];
    start = Math.max(start, Math.min(one, other));
    end = Math.min(end, Math.max(one, other));
  }
  return start > end ? null : [start, end];
}
