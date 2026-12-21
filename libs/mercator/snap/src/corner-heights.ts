import { Face3D, faceCorners, isSurveyPoint, Line, LwPolyline, Point, Polyline3D, polyline3D, setFaceCorners, setSurveyPoint, surveyPointOf, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { entityPolyline } from './entity-polyline';
import { elevationOf, isLevel, turnedHeight } from './heights';
import { like } from './kernel-edits';
import { symbolInsert } from './point-symbols';

// The heights of a shape's corners, one by one (docs/mercator_leftovers_PRD.md D27, D28, D30). A corner has the number that
// `vertexSlots` gives it. null is "no height"; a DXF writes that as 0, so only a survey point can be at exactly 0.

/** Corners closer than this in height are at one height, as two points closer than this are at one place (D28): half a millimetre. */
export const SAME_HEIGHT = 0.0005;

const given = (z: number): number | null => (z === 0 ? null : z);

/** Whether two heights are one: both none, or within half a millimetre of each other. */
export const sameHeight = (a: number | null, b: number | null): boolean => (a === null || b === null ? a === b : Math.abs(a - b) <= SAME_HEIGHT);

/** The height of each corner of an entity; empty for one without corners that can be linked. */
export function cornerHeights(entity: Entity): (number | null)[] {
  if (entity instanceof Line) return [given(entity.startPoint.z), given(entity.endPoint.z)];
  if (entity instanceof Polyline3D) return entityPolyline(entity) === null ? [] : entity.vertices.map((vertex) => given(vertex.location.z));
  if (entity instanceof Face3D) return faceCorners(entity).map(({ z }) => given(z));
  if (entity instanceof LwPolyline) {
    const height = given(turnedHeight(entity, elevationOf(entity)));
    return entity.vertices.map(() => height);
  }
  if (entity instanceof Point) return [given(entity.location.z)];
  if (symbolInsert(entity)) return [isSurveyPoint(entity) ? surveyPointOf(entity).height : given(entity.insertPoint.z)];
  return [];
}

/**
 * Gives corners of an entity another height, and answers with the entity that has them. That is the entity itself, changed in
 * place; but a flat polyline whose corners now differ becomes a 3D one in its place, with its handle (D7). Null when the shape
 * can't do it: a polyline with an arc has one height for all of it. Give it a copy, not a document's own entity.
 */
export function withCornerHeights(entity: Entity, heights: ReadonlyMap<number, number | null>): Entity | null {
  if (heights.size === 0) return entity;
  const of = (index: number, now: number): number => (heights.has(index) ? (heights.get(index) ?? 0) : now);
  if (entity instanceof Line) {
    const { startPoint: s, endPoint: e } = entity;
    entity.startPoint = new XYZ(s.x, s.y, of(0, s.z));
    entity.endPoint = new XYZ(e.x, e.y, of(1, e.z));
    return entity;
  }
  if (entity instanceof Polyline3D) {
    entity.vertices.forEach((vertex, index) => {
      vertex.location = new XYZ(vertex.location.x, vertex.location.y, of(index, vertex.location.z));
    });
    return entity;
  }
  if (entity instanceof Face3D) {
    setFaceCorners(
      entity,
      faceCorners(entity).map(({ x, y, z }, index) => new XYZ(x, y, of(index, z))),
    );
    return entity;
  }
  if (entity instanceof LwPolyline) return flatWith(entity, of);
  if (entity instanceof Point) {
    entity.location = new XYZ(entity.location.x, entity.location.y, of(0, entity.location.z));
    return entity;
  }
  if (symbolInsert(entity)) {
    if (isSurveyPoint(entity)) setSurveyPoint(entity, { height: heights.get(0) ?? null });
    else entity.insertPoint = new XYZ(entity.insertPoint.x, entity.insertPoint.y, of(0, entity.insertPoint.z));
    return entity;
  }
  return null;
}

function flatWith(entity: LwPolyline, of: (index: number, now: number) => number): Entity | null {
  const now = turnedHeight(entity, elevationOf(entity));
  const wanted = entity.vertices.map((_, index) => of(index, now));
  if (wanted.length === 0) return entity;
  if (isLevel(wanted)) {
    entity.elevation = turnedHeight(entity, wanted[0]);
    return entity;
  }
  const plan = entityPolyline(entity);
  if (plan === null || plan.vertices.some(([, , bulge]) => bulge !== 0)) return null;
  const result = like(
    polyline3D(
      plan.vertices.map(([x, y], index) => new XYZ(x, y, wanted[index])),
      plan.closed,
    ),
    entity,
  );
  // It stands in the flat one's place: its handle, what other programs keep on it, its links and its comment.
  result.handle = entity.handle;
  result.extendedData = entity.extendedData === null ? null : [...entity.extendedData];
  result.xDictionary = entity.xDictionary;
  if (result.xDictionary !== null) result.xDictionary.owner = result;
  return result;
}
