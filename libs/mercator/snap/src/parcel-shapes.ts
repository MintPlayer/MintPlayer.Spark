import { leaveSurvey, LwPolyline, LwPolylineVertex, Polyline3D, XY } from '@mintplayer/mercator-cad';
import { distance, GEOMETRY_TOLERANCE } from '@mintplayer/mercator-core';
import type { DividedCorner } from './command-session';
import { heightsOf, type HeightFn } from './heights';
import { polylineEntities } from './kernel-edits';
import { linksOf, setLinks, vertexSlots, type NodeLink } from './nodes';

// The closed shapes a divided parcel becomes (docs/mercator_surveying_PRD.md D23): one polyline for every ring. A ring's corner that
// was a corner of the parcel keeps what that corner was linked to (a survey point, or a node it shared with another shape); a
// corner the dividing line made is free, as SPLIT's new ends are (§5.42). A parcel that is a 3D polyline gives 3D polylines: a
// corner that stays keeps its height, and a new corner lies on the slope of the side it cuts (docs/mercator_leftovers_PRD.md D1, D32).
// Pure functions on detached entities: the worker gives them, and puts back what they made.

/** The shapes a parcel can be: a flat polyline or a 3D one. */
export type ParcelShape = LwPolyline | Polyline3D;

/** What the parcel's corners were linked to: each corner's place, and the link it had; and its heights. */
interface Was {
  readonly at: readonly (readonly [number, number])[];
  readonly links: ReadonlyMap<number, NodeLink>;
  readonly heights: HeightFn;
}

function wasOf(parcel: ParcelShape): Was {
  const heights = heightsOf(parcel);
  // A corner lies on one side of the parcel: the side it cuts. `beside` tells apart pieces that run along it, which the dividing line does not.
  return { at: vertexSlots(parcel).map((slot) => slot.at), links: linksOf(parcel), heights: (at) => heights(at) };
}

/** Gives `entity` the ring's corners, bulges and links. Everything else of it (layer, style, its other data) stays. */
function shape(entity: ParcelShape, was: Was, ring: readonly DividedCorner[]): void {
  if (entity instanceof Polyline3D) {
    // The corners get the heights of the parcel's sides; the parts of the old corners keep their handles, the others are numbered when stored.
    const plan = { vertices: ring.map((corner) => [corner.x, corner.y, 0] as const), closed: true };
    const made = polylineEntities(entity, [plan], was.heights)[0] as Polyline3D;
    const old = entity.vertices;
    entity.vertices = made.vertices.map((vertex, index) => {
      vertex.owner = entity;
      if (old[index] !== undefined) {
        vertex.handle = old[index].handle;
        vertex.layer = old[index].layer;
      }
      return vertex;
    });
  } else {
    entity.vertices = ring.map((corner) => {
      const vertex = new LwPolylineVertex(new XY(corner.x, corner.y));
      vertex.bulge = corner.bulge;
      return vertex;
    });
    entity.isClosed = true;
  }
  const links = new Map<number, NodeLink>();
  ring.forEach((corner, index) => {
    if (corner.from === null) return;
    const place = was.at.findIndex((at) => distance(at, corner.from!) <= GEOMETRY_TOLERANCE);
    const link = place < 0 ? undefined : was.links.get(place);
    if (link !== undefined) links.set(index, link);
  });
  setLinks(entity, links);
}

/**
 * The shapes of the rings, in the rings' order. `make(i)` gives a fresh copy of the parcel for the ring `i`: the first with the
 * parcel's own handle, the others under new ones. The others belong to no survey (`leaveSurvey`), as every copy does: the
 * first keeps the mark of a line that was drawn from codes, and is left alone by a redraw from then on, because its form changed.
 * A 3D polyline's new corners have no handle yet: the caller numbers them (`numberParts`).
 */
export function divideShape(rings: readonly (readonly DividedCorner[])[], make: (index: number) => ParcelShape): ParcelShape[] {
  if (rings.length === 0) return [];
  const first = make(0);
  const was = wasOf(first);
  return rings.map((ring, index) => {
    const entity = index === 0 ? first : make(index);
    shape(entity, was, ring);
    if (index > 0) leaveSurvey(entity);
    return entity;
  });
}
