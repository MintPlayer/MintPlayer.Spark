import { Arc, Circle, draftEntity, Ellipse, Face3D, Line, LwPolyline, Point, polyline3D, setFaceCorners, XYZ, type Draft, type Entity } from '@mintplayer/mercator-cad';
import { distance, GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import { isLevel } from './heights';

// The heights of what a drawing tool draws (docs/mercator_leftovers_PRD.md D7, D28, D29). A command works in the plan, as the
// kernel does: the session keeps the height of every corner it was given, and the shape gets them here, when it is made.

/** A corner a command was given, and its height there: null when it has none. */
export type PlacedCorner = readonly [x: number, y: number, height: number | null];

/** What a draft became: `flat` when its corners have different heights and it could only take one (an arc among them). */
export interface PlacedEntity {
  readonly entity: Entity;
  readonly flat: boolean;
}

const at = (corner: PlacedCorner, place: readonly [number, number]): boolean => distance([corner[0], corner[1]], [place[0], place[1]]) <= GEOMETRY_TOLERANCE;

/**
 * The height of each place, from the corners in the order they were given. Read from the end: a place that was given twice, at two
 * heights, has the last one for the last corner there. undefined where no corner was given.
 */
export function heightsAlong(places: readonly Vec2[], corners: readonly PlacedCorner[]): (number | null | undefined)[] {
  const heights: (number | null | undefined)[] = places.map(() => undefined);
  let before = corners.length;
  const lastAt = (place: Vec2, end: number): number => {
    for (let i = end - 1; i >= 0; i--) if (at(corners[i], place)) return i;
    return -1;
  };
  for (let i = places.length - 1; i >= 0; i--) {
    let found = lastAt(places[i], before);
    if (found < 0) found = lastAt(places[i], corners.length);
    if (found < 0) continue;
    heights[i] = corners[found][2];
    before = found;
  }
  return heights;
}

/** The heights of a shape's corners as numbers: one that was not given has its neighbour's, and 0 is "no height". */
function filled(places: readonly Vec2[], corners: readonly PlacedCorner[]): number[] {
  const known = heightsAlong(places, corners);
  let last = known.find((height) => height !== undefined) ?? corners[0][2];
  return known.map((height) => {
    if (height !== undefined) last = height;
    return last ?? 0;
  });
}

/**
 * The entity of a draft, at the heights of the corners the command was given. A line takes its two; a polyline is flat at one
 * height or 3D at several, and one with an arc stays flat at its first corner's. A circle, an arc and an ellipse have one
 * height, the first corner's. A 3D face takes one for each corner. A ray, a construction line and a spline have none.
 */
export function placedEntity(draft: Draft, corners: readonly PlacedCorner[]): PlacedEntity {
  const entity = draftEntity(draft);
  const plain: PlacedEntity = { entity, flat: false };
  if (corners.length === 0) return plain;
  if (entity instanceof Line && draft.kind === 'line') {
    const [from, to] = filled([[...draft.from], [...draft.to]], corners);
    entity.startPoint = new XYZ(entity.startPoint.x, entity.startPoint.y, from);
    entity.endPoint = new XYZ(entity.endPoint.x, entity.endPoint.y, to);
    return plain;
  }
  if (entity instanceof LwPolyline && draft.kind === 'polyline') {
    if (draft.vertices.length === 0) return plain;
    const heights = filled(
      draft.vertices.map(([x, y]): Vec2 => [x, y]),
      corners,
    );
    const level = isLevel(heights);
    if (level || draft.vertices.some(([, , bulge]) => bulge !== 0)) {
      entity.elevation = heights[0];
      return { entity, flat: !level };
    }
    return {
      entity: polyline3D(
        draft.vertices.map(([x, y], i) => new XYZ(x, y, heights[i])),
        draft.closed,
      ),
      flat: false,
    };
  }
  if (entity instanceof Face3D && draft.kind === 'face') {
    const heights = filled(
      draft.corners.map(([x, y]): Vec2 => [x, y]),
      corners,
    );
    setFaceCorners(
      entity,
      draft.corners.map(([x, y], i) => new XYZ(x, y, heights[i])),
    );
    return plain;
  }
  if (entity instanceof Point && draft.kind === 'point') {
    entity.location = new XYZ(entity.location.x, entity.location.y, heightsAlong([[...draft.at]], corners)[0] ?? 0);
    return plain;
  }
  const height = corners[0][2] ?? 0;
  if (entity instanceof Circle || entity instanceof Arc || entity instanceof Ellipse) entity.center = new XYZ(entity.center.x, entity.center.y, height);
  return plain;
}
