import { leaveSurvey, LwPolyline, LwPolylineVertex, XY } from '@mintplayer/mercator-cad';
import { distance, GEOMETRY_TOLERANCE } from '@mintplayer/mercator-core';
import type { DividedCorner } from './command-session';
import { linksOf, setLinks, vertexSlots, type NodeLink } from './nodes';

// The closed shapes a divided parcel becomes (docs/mercator_surveying_PRD.md D23): one polyline for every ring. A ring's corner that
// was a corner of the parcel keeps what that corner was linked to (a survey point, or a node it shared with another shape); a
// corner the dividing line made is free, as SPLIT's new ends are (§5.42). Pure functions on detached entities: the worker gives
// them, and puts back what they made.

/** What the parcel's corners were linked to: each corner's place, and the link it had. */
interface Was {
  readonly at: readonly (readonly [number, number])[];
  readonly links: ReadonlyMap<number, NodeLink>;
}

function wasOf(parcel: LwPolyline): Was {
  return { at: vertexSlots(parcel).map((slot) => slot.at), links: linksOf(parcel) };
}

/** Gives `entity` the ring's corners, bulges and links. Everything else of it (layer, style, its other data) stays. */
function shape(entity: LwPolyline, was: Was, ring: readonly DividedCorner[]): void {
  entity.vertices = ring.map((corner) => {
    const vertex = new LwPolylineVertex(new XY(corner.x, corner.y));
    vertex.bulge = corner.bulge;
    return vertex;
  });
  entity.isClosed = true;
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
 */
export function divideShape(rings: readonly (readonly DividedCorner[])[], make: (index: number) => LwPolyline): LwPolyline[] {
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
