import { Circle, Ellipse, Insert, Line, LwPolyline, MText, Point, Polyline2D, Polyline3D, TextEntity, type Entity } from '@mintplayer/mercator-cad';
import { distance, distanceToSegment, dot, GEOMETRY_TOLERANCE, segmentsOf, sub, type Vec2 } from '@mintplayer/mercator-core';
import { entityPolyline } from './entity-polyline';

// The heights of shapes (docs/mercator_leftovers_PRD.md D1 to D5). The kernel works in the plan, so a tool asks here how
// high a place is: along a line its slope, along a 3D polyline the piece's, for an arc or a flat polyline its one height.

/**
 * How high a place of the plan is. `beside` is another place of the same stretch: where a 3D polyline crosses itself, one
 * place has two heights, and `beside` says which of the two pieces is meant.
 */
export type HeightFn = (at: Vec2, beside?: Vec2) => number;

/** A straight piece in space: a line, or one segment of a 3D polyline. */
interface Piece {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly za: number;
  readonly zb: number;
}

const TOLERANCE = GEOMETRY_TOLERANCE;

/** The height of an entity's plane in its own system: its elevation. 0 for what has none. */
export function elevationOf(entity: Entity): number {
  if (entity instanceof Line) return entity.startPoint.z;
  if (entity instanceof Circle || entity instanceof Ellipse) return entity.center.z;
  if (entity instanceof LwPolyline) return entity.elevation;
  if (entity instanceof Polyline2D) return entity.vertices[0]?.location.z ?? entity.elevation;
  if (entity instanceof Polyline3D) return entity.vertices[0]?.location.z ?? 0;
  if (entity instanceof Point) return entity.location.z;
  if (entity instanceof Insert || entity instanceof TextEntity || entity instanceof MText) return entity.insertPoint.z;
  return 0;
}

// The types whose plane is their normal's: for a normal along -Z, up is down. The others hold the world's heights.
const hasPlane = (entity: Entity): entity is Circle | LwPolyline | Polyline2D | Insert | TextEntity =>
  entity instanceof Circle || entity instanceof LwPolyline || entity instanceof Polyline2D || entity instanceof Insert || entity instanceof TextEntity;

/** A height of the world as the elevation of an entity like `entity`, and the other way round. */
export const turnedHeight = (entity: Entity, height: number): number => (hasPlane(entity) && entity.normal.z < 0 ? 0 - height : height);

/** The straight pieces of an entity whose height can differ from place to place; null for a flat one. */
function piecesOf(entity: Entity): Piece[] | null {
  if (entity instanceof Line) {
    const { startPoint: s, endPoint: e } = entity;
    return [{ a: [s.x, s.y], b: [e.x, e.y], za: s.z, zb: e.z }];
  }
  if (!(entity instanceof Polyline3D)) return null;
  const corners = entity.vertices.map((v) => v.location);
  const pieces: Piece[] = [];
  for (let i = 0; i < (entity.isClosed() ? corners.length : corners.length - 1); i++) {
    const s = corners[i];
    const e = corners[(i + 1) % corners.length];
    pieces.push({ a: [s.x, s.y], b: [e.x, e.y], za: s.z, zb: e.z });
  }
  return pieces.filter((p) => distance(p.a, p.b) > 0);
}

/** Where `at` falls along the piece: 0 at its start, 1 at its end, past them outside. */
function along(piece: Piece, at: Vec2): number {
  const d = sub(piece.b, piece.a);
  const square = dot(d, d);
  return square > 0 ? dot(sub(at, piece.a), d) / square : 0;
}

/** The height of the piece's line at `at`, carried on past its ends. An end keeps its height to the last digit. */
function heightOn(piece: Piece, at: Vec2): number {
  if (distance(at, piece.a) <= TOLERANCE) return piece.za;
  if (distance(at, piece.b) <= TOLERANCE) return piece.zb;
  return piece.za + (piece.zb - piece.za) * along(piece, at);
}

/** How far `at` is from the piece. */
const reachOf = (piece: Piece, at: Vec2): number => distanceToSegment({ a: piece.a, b: piece.b, bulge: 0 }, at);

/** One entity's heights, and how far it is from a place. */
interface Source {
  readonly reach: (at: Vec2) => number;
  readonly height: HeightFn;
}

function sourceOf(entity: Entity): Source {
  const pieces = piecesOf(entity);
  if (pieces === null || pieces.length === 0) {
    const height = turnedHeight(entity, elevationOf(entity));
    const polyline = entityPolyline(entity);
    const segments = polyline === null ? [] : segmentsOf(polyline.vertices, polyline.closed);
    return { reach: (at) => segments.reduce((least, s) => Math.min(least, distanceToSegment(s, at)), Infinity), height: () => height };
  }
  const closed = entity instanceof Polyline3D && entity.isClosed();
  const count = pieces.length;
  const nearest = (at: Vec2): number => {
    let best = 0;
    let least = Infinity;
    pieces.forEach((piece, i) => {
      const reach = reachOf(piece, at);
      if (reach < least) [best, least] = [i, reach];
    });
    return best;
  };
  // The piece before or after one, round the end of a closed polyline; undefined past an open one's ends.
  const at = (i: number): Piece | undefined => (closed ? pieces[(i + count) % count] : pieces[i]);
  return {
    reach: (place) => reachOf(pieces[nearest(place)], place),
    height: (place, beside) => {
      if (count === 1) return heightOn(pieces[0], place);
      const index = nearest(beside ?? place);
      const piece = pieces[index];
      const reach = reachOf(piece, place);
      // As near to the piece next to it: on the line that halves the corner, where an offset's corner lies. It has the corner's height.
      const [before, after] = [at(index - 1), at(index + 1)];
      if (before !== undefined && Math.abs(reachOf(before, place) - reach) <= TOLERANCE) return piece.za;
      if (after !== undefined && Math.abs(reachOf(after, place) - reach) <= TOLERANCE) return piece.zb;
      // The slope goes on past the two ends of an open one only.
      const t = along(piece, place);
      if (t < 0 && before !== undefined) return piece.za;
      if (t > 1 && after !== undefined) return piece.zb;
      return heightOn(piece, place);
    },
  };
}

/**
 * The heights of the entities: a place has that of the nearest one, its slope carried on past its ends. Where two meet, the
 * first one's counts that has a height there (0 is "no height").
 */
export function heightsOf(...entities: readonly Entity[]): HeightFn {
  const sources = entities.map(sourceOf);
  if (sources.length === 1) return sources[0].height;
  return (at, beside) => {
    const reaches = sources.map((source) => source.reach(at));
    const least = Math.min(...reaches);
    const meeting = sources.filter((_, i) => reaches[i] <= least + TOLERANCE);
    const heights = meeting.map((source) => source.height(at, beside !== undefined && source.reach(beside) <= TOLERANCE ? beside : undefined));
    return heights.find((height) => height !== 0) ?? 0;
  };
}

/** `heights`, but `height` at the place `at`: the end of a line that comes to another one (D2). */
export const heightsWith = (heights: HeightFn, at: Vec2, height: number | null): HeightFn =>
  height === null ? heights : (place, beside) => (distance(place, at) <= TOLERANCE ? height : heights(place, beside));

/**
 * The height a shape gives to a line that comes to it at `at` (D2), or null when it has none there: 0 is "no height". `pick` is
 * the click on the shape: where `at` lies past it, the clicked piece carries on to it, as it does in the plan.
 */
export function heightAt(entity: Entity, at: Vec2, pick: Vec2): number | null {
  if (entityPolyline(entity) === null) return null;
  const pieces = piecesOf(entity) ?? [];
  const on = pieces.length === 0 || pieces.some((piece) => reachOf(piece, at) <= TOLERANCE);
  const height = on ? heightsOf(entity)(at) : heightOn(pieces.reduce((best, piece) => (reachOf(piece, pick) < reachOf(best, pick) ? piece : best)), at);
  return height === 0 ? null : height;
}

/** Heights closer than this are one height: survey coordinates leave a few digits less than the kernel's own. */
const LEVEL = GEOMETRY_TOLERANCE * 10;

/** Whether the heights are one height. */
export const isLevel = (heights: readonly number[]): boolean => heights.every((z) => Math.abs(z - heights[0]) <= LEVEL);

/** Whether the pieces could not take the height at `at`: an arc and a polyline with one have a single height (D7). */
export const missesHeight = (pieces: readonly Entity[], at: Vec2, height: number | null): boolean => height !== null && !isLevel([heightsOf(...pieces)(at), height]);
