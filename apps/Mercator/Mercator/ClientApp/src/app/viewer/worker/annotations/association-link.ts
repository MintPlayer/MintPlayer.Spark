import { ANNOT_APP, type Association, type PointReference } from '@mintplayer/mercator-annotate';
import { associateDimension, changeKeyValues, DimAssoc, dimensionAssociationOf, OsnapGeometry, type OsnapPointRef, readKeyValues, setAssociationPoint, XYZ, type CadDocument, LwPolyline, type CadObject, type Dimension } from '@mintplayer/mercator-cad';

// What a dimension follows (annotation PRD D6): the two functions the worker calls, and nothing else knows where it is kept.
//
// Until the CAD library has the file object `DimensionAssociation` (DIMASSOC, what AutoCAD writes), the link is kept in Mercator's
// own xdata (`MERCATOR_ANNOT`, key `assoc`, as JSON). When the object is there, only these two functions change: read it from the
// object and write it to the object, and keep the xdata for the references AutoCAD has no slot for (`end`, `shape2`).

export const ASSOCIATION_KEY = 'assoc';

/** The association a dimension keeps, or null when it follows nothing (or what it kept is not an association). */
export function readAssociation(dimension: Dimension): Association | null {
  const text = readKeyValues(dimension, ANNOT_APP).get(ASSOCIATION_KEY);
  if (typeof text !== 'string' || text === '') return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return null;
    const { refs, transSpace } = value as { refs?: unknown; transSpace?: unknown };
    return Array.isArray(refs) ? { refs: refs as Association['refs'], transSpace: transSpace === true } : null;
  } catch {
    return null;
  }
}

/** Writes the association; null takes it away (a dissociated dimension). The caller registers the application id. */
export function writeAssociation(dimension: Dimension, association: Association | null): void {
  changeKeyValues(dimension, ANNOT_APP, { [ASSOCIATION_KEY]: association === null ? null : JSON.stringify(association) });
}

// ---- The file object (DIMASSOC), as AutoCAD writes it ----

/** What the worker knows of the shapes: a handle's object in the document, and the handle (hex) of an object. */
export interface ShapeObjects {
  readonly object: (handle: string) => CadObject | null;
  readonly handleOf: (object: CadObject) => string;
}

const pointOf = (ref: OsnapPointRef): [number, number, number] => [ref.point.x, ref.point.y, ref.point.z];

/**
 * The association of a dimension that a file has as a DIMASSOC object (AutoCAD's own, with the shapes by handle): its four slots in
 * the order of its flag bits. Null when the dimension has none. What AutoCAD has no slot for (`end` of an endpoint) is read from
 * Mercator's xdata beside it, if the dimension has it.
 */
export function associationOfObject(dimension: Dimension, shapes: ShapeObjects): Association | null {
  const found = dimensionAssociationOf(dimension);
  if (found === null) return null;
  const refs = [0, 1, 2, 3].map((bit): PointReference | null => {
    const ref = found.pointRef(bit);
    if (ref === null || ref.main.geometry === null) return null;
    const point = pointOf(ref);
    // AutoCAD's marker of a polyline's segment is not to be trusted (2 almost always): the segment is the one the point lies on.
    const subPart = ref.main.geometry instanceof LwPolyline ? segmentAt(ref.main.geometry, point, ref.main.gsMarker) : ref.main.gsMarker;
    const out: PointReference = { osnap: ref.osnapType, shape: shapes.handleOf(ref.main.geometry), subPart, parameter: ref.nearParameter, point };
    if (ref.intersection?.geometry != null) return { ...out, shape2: shapes.handleOf(ref.intersection.geometry), subPart2: ref.intersection.gsMarker };
    return out;
  });
  return refs.every((ref) => ref === null) ? null : { refs, transSpace: found.isTransSpace };
}

/**
 * Writes the association as the dimension's DIMASSOC object (in its extension dictionary, with the shapes' reactors), so AutoCAD
 * keeps the dimension following its shapes. A reference whose shape is not in the drawing is left out. Null removes the object's
 * references. Returns the object, to be encoded with the drawing's other records.
 */
export function writeObject(document: CadDocument, dimension: Dimension, association: Association | null, shapes: ShapeObjects): DimAssoc {
  const found = associateDimension(document, dimension);
  for (let bit = 0; bit < 4; bit++) found.setPointRef(bit, null);
  if (association === null) return found;
  found.isTransSpace = association.transSpace;
  association.refs.forEach((ref, bit) => {
    const shape = ref === null ? null : shapes.object(ref.shape);
    if (ref === null || shape === null || bit > 3) return;
    const made = setAssociationPoint(found, bit, ref.osnap, shape, 0, ref.subPart, ref.parameter, new XYZ(ref.point[0], ref.point[1], ref.point[2]));
    const other = ref.shape2 === undefined ? null : shapes.object(ref.shape2);
    if (other !== null) {
      made.intersection = Object.assign(new OsnapGeometry(), { geometry: other, gsMarker: ref.subPart2 ?? 0 });
    }
  });
  return found;
}

/** The 1-based segment of a polyline that a point lies nearest to; `fallback` for a polyline with no segments. */
export function segmentAt(polyline: LwPolyline, point: readonly [number, number, number], fallback: number): number {
  const vertices = polyline.vertices;
  const count = (polyline.flags & 1) !== 0 ? vertices.length : vertices.length - 1;
  let best = fallback;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const a = vertices[i].location;
    const b = vertices[(i + 1) % vertices.length].location;
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a.x) * dx + (point[1] - a.y) * dy) / length2));
    const distance = Math.hypot(point[0] - (a.x + t * dx), point[1] - (a.y + t * dy));
    if (distance < bestDistance - 1e-12) {
      bestDistance = distance;
      best = i + 1;
    }
  }
  return best;
}
