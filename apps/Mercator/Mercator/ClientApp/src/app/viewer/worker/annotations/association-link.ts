import { ANNOT_APP, type Association, type PointReference, type ShapeLookup } from '@mintplayer/mercator-annotate';
import {
  CadDictionary,
  changeKeyValues,
  DimAssoc,
  dimensionAssociationKey,
  dimensionAssociationOf,
  DimensionLinear,
  OsnapGeometry,
  OsnapPointRef,
  readKeyValues,
  setAssociationPoint,
  XYZ,
  LwPolyline,
  type CadObject,
  type Dimension,
  type RecordObject,
} from '@mintplayer/mercator-cad';

// What a dimension follows (annotation PRD D6): AutoCAD's own DIMASSOC object, in the dimension's extension dictionary under
// ACAD_DIMASSOC, with a reactor on the dimension and one on each shape it names. This file is the one place that knows how that is
// written and read. The records of an opened drawing are read as they are (`associationOfRecords`, no object is built), a new or changed
// link is written on the dimension's objects (`writeObject`, `unlink`, `movePoints`), which `replaceCommand` then saves with the dimension.
//
// What AutoCAD has no slot for stays in Mercator's xdata beside it: which end of a line an endpoint reference means (`assocEnds`).

/** The key of Mercator's xdata that keeps, per slot, which end of the shape an endpoint reference means: `0`, `1` or `-`. */
export const ENDS_KEY = 'assocEnds';

/** The ends a dimension kept, by slot (undefined where it kept none). */
export function readEnds(dimension: Dimension): (0 | 1 | undefined)[] {
  const text = readKeyValues(dimension, ANNOT_APP).get(ENDS_KEY);
  return [0, 1, 2, 3].map((i) => (typeof text === 'string' && text[i] === '0' ? 0 : typeof text === 'string' && text[i] === '1' ? 1 : undefined));
}

/** Keeps the ends of the association's references in the dimension's xdata; none takes the key away. The caller registers the application id. */
export function writeEnds(dimension: Dimension, association: Association | null): void {
  const ends = [0, 1, 2, 3].map((i) => association?.refs[i]?.end);
  const text = ends.map((end) => (end === undefined ? '-' : String(end))).join('');
  changeKeyValues(dimension, ANNOT_APP, { [ENDS_KEY]: ends.every((end) => end === undefined) ? null : text });
}

// ---- Reading the records ----

const SLOTS = ['firstPointRef', 'secondPointRef', 'thirdPointRef', 'fourthPointRef'] as const;

const asRecord = (value: unknown): RecordObject | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as RecordObject) : null);
const handleIn = (value: unknown): string | null => {
  const found = asRecord(value)?.['$h'];
  return typeof found === 'string' ? found : null;
};
const numberIn = (value: unknown): number => (typeof value === 'number' ? value : 0);

/** The DIMASSOC record among a dimension's records (it travels with the dimension), with its handle. */
export function assocRecordOf(records: readonly (readonly [string, RecordObject])[]): readonly [string, RecordObject] | null {
  return records.find(([, record]) => record.$t === 'DimAssoc') ?? null;
}

/**
 * The association a DIMASSOC record holds. A slot with no shape in it (a shape inside a block, which AutoCAD names by a path we do not
 * follow) is null: such a dimension does not follow that slot, and the record is left as it is. Null when no slot holds a shape.
 * `ends` are Mercator's own, from the dimension's xdata.
 */
export function associationOfRecord(record: RecordObject, ends: readonly (0 | 1 | undefined)[] = []): Association | null {
  const refs = SLOTS.map((slot, i): PointReference | null => {
    const ref = asRecord(record[slot]);
    const main = asRecord(ref?.['main']);
    const shape = handleIn(main?.['geometry']);
    if (ref === null || main === null || shape === null) return null;
    const at = asRecord(ref['point']);
    const out: PointReference = {
      osnap: numberIn(ref['osnapType']),
      shape,
      subPart: numberIn(main['gsMarker']),
      parameter: numberIn(ref['nearParameter']),
      point: [numberIn(at?.['x']), numberIn(at?.['y']), numberIn(at?.['z'])],
    };
    if (ends[i] !== undefined) out.end = ends[i];
    const other = asRecord(ref['intersection']);
    const second = handleIn(other?.['geometry']);
    if (other !== null && second !== null) {
      out.shape2 = second;
      out.subPart2 = numberIn(other['gsMarker']);
    }
    return out;
  });
  return refs.every((ref) => ref === null) ? null : { refs, transSpace: record['isTransSpace'] === true };
}

/** The association in a dimension's records (the entity's own first), null when it has none. */
export function associationOfRecords(records: readonly (readonly [string, RecordObject])[], ends: readonly (0 | 1 | undefined)[] = []): Association | null {
  const found = assocRecordOf(records);
  return found === null ? null : associationOfRecord(found[1], ends);
}

/** The dimension a DIMASSOC record belongs to, by handle. */
export const dimensionOfRecord = (record: RecordObject): string | null => handleIn(record['dimension']);

// ---- The objects ----

/** What the worker knows of the shapes: a handle's object (a stub of its class is enough: the file refers to it by handle) and the handle (hex) of an object. */
export interface ShapeObjects {
  readonly object: (handle: string) => CadObject | null;
  readonly handleOf: (object: CadObject) => string;
}

const hexOf = (object: CadObject): string => object.handle.toString(16).toUpperCase();

const pointOf = (ref: OsnapPointRef): [number, number, number] => [ref.point.x, ref.point.y, ref.point.z];

/**
 * The association of a dimension that holds a DIMASSOC object (AutoCAD's own, with the shapes by handle): its four slots in the order of
 * its flag bits. Null when the dimension has none. A polyline's segment is the one the point lies on when the polyline's vertices are
 * known (AutoCAD's marker is 2 almost always, so it cannot be trusted); for a stub the marker stays and `trustSegments` corrects it.
 */
export function associationOfObject(dimension: Dimension, shapes: ShapeObjects = { object: () => null, handleOf: hexOf }): Association | null {
  const found = dimensionAssociationOf(dimension);
  if (found === null) return null;
  const ends = readEnds(dimension);
  const refs = [0, 1, 2, 3].map((bit): PointReference | null => {
    const ref = found.pointRef(bit);
    if (ref === null || ref.main.geometry === null) return null;
    const point = pointOf(ref);
    const subPart = ref.main.geometry instanceof LwPolyline ? segmentAt(ref.main.geometry, point, ref.main.gsMarker) : ref.main.gsMarker;
    const out: PointReference = { osnap: ref.osnapType, shape: shapes.handleOf(ref.main.geometry), subPart, parameter: ref.nearParameter, point };
    if (ends[bit] !== undefined) out.end = ends[bit];
    if (ref.intersection?.geometry != null) return { ...out, shape2: shapes.handleOf(ref.intersection.geometry), subPart2: ref.intersection.gsMarker };
    return out;
  });
  return refs.every((ref) => ref === null) ? null : { refs, transSpace: found.isTransSpace };
}

/** The DIMASSOC the dimension has, or a new one in its extension dictionary (made too if it has none), with handles from `take`. */
export function linkObject(take: () => number, dimension: Dimension): DimAssoc {
  const known = dimensionAssociationOf(dimension);
  if (known !== null) return known;
  let dictionary = dimension.xDictionary;
  if (dictionary === null) {
    dictionary = new CadDictionary();
    dictionary.handle = take();
    dictionary.owner = dimension;
    dimension.xDictionary = dictionary;
  }
  const made = new DimAssoc();
  made.handle = take();
  made.dimension = dimension;
  made.owner = dictionary;
  made.addReactor(dictionary);
  dimension.addReactor(made);
  dictionary.add(dimensionAssociationKey, made);
  return made;
}

/** How AutoCAD's DIMASSOC states the kind of a linear dimension: 0 parallel (aligned), 1 horizontal, 2 vertical, 3 any other turn [U: from ObjectARX's names]. */
function rotatedTypeOf(dimension: Dimension): number {
  if (!(dimension instanceof DimensionLinear)) return 0;
  const turn = ((dimension.rotation % Math.PI) + Math.PI) % Math.PI;
  if (Math.abs(turn) < 1e-9 || Math.abs(turn - Math.PI) < 1e-9) return 1;
  return Math.abs(turn - Math.PI / 2) < 1e-9 ? 2 : 3;
}

/**
 * Writes the association as the dimension's DIMASSOC object (in its extension dictionary, with the dimension's reactor), so AutoCAD keeps
 * the dimension following its shapes, and the ends in xdata. A reference whose shape `shapes` does not know is left out. Null removes
 * the references (use `unlink` to take the object away). The shapes' own reactors are the caller's (`ShapeReactors`). Returns the object.
 */
export function writeObject(take: () => number, dimension: Dimension, association: Association | null, shapes: ShapeObjects): DimAssoc {
  const found = linkObject(take, dimension);
  for (let bit = 0; bit < 4; bit++) found.setPointRef(bit, null);
  if (association === null) return found;
  found.isTransSpace = association.transSpace;
  found.rotatedDimensionType = rotatedTypeOf(dimension);
  association.refs.forEach((ref, bit) => {
    const shape = ref === null ? null : shapes.object(ref.shape);
    if (ref === null || shape === null || bit > 3) return;
    // Edge (1) is the part AutoCAD names for a line, an arc, a circle and a polyline's segment.
    const made = setAssociationPoint(found, bit, ref.osnap, shape, 1, ref.subPart, ref.parameter, new XYZ(ref.point[0], ref.point[1], ref.point[2]));
    const other = ref.shape2 === undefined ? null : shapes.object(ref.shape2);
    if (other !== null) made.intersection = Object.assign(new OsnapGeometry(), { geometry: other, subEntityType: 1, gsMarker: ref.subPart2 ?? 0 });
  });
  writeEnds(dimension, association);
  return found;
}

/** The handles of the shapes the dimension's DIMASSOC names, for the reactors to take away. */
export function linkedShapes(dimension: Dimension): string[] {
  const found = dimensionAssociationOf(dimension);
  if (found === null) return [];
  const handles = new Set<string>();
  for (let bit = 0; bit < 4; bit++) {
    const ref = found.pointRef(bit);
    if (ref?.main.geometry != null) handles.add(hexOf(ref.main.geometry));
    if (ref?.intersection?.geometry != null) handles.add(hexOf(ref.intersection.geometry));
  }
  return [...handles];
}

/** Takes the DIMASSOC away from the dimension: its entry, its reactor, the dictionary if it is empty then, and the ends. Returns its handle and the shapes it named. */
export function unlink(dimension: Dimension): { assoc: string; shapes: string[] } | null {
  const found = dimensionAssociationOf(dimension);
  if (found === null) return null;
  const shapes = linkedShapes(dimension);
  const dictionary = dimension.xDictionary!;
  dictionary.remove(dimensionAssociationKey);
  dimension.reactors = (dimension.reactors ?? []).filter((reactor) => reactor !== found);
  if (dimension.reactors.length === 0) dimension.reactors = null;
  if (dictionary.count === 0) dimension.xDictionary = null;
  changeKeyValues(dimension, ANNOT_APP, { [ENDS_KEY]: null });
  return { assoc: hexOf(found), shapes };
}

/** After a follow: the points of the slots that follow are the new ones. A slot that is not in the association (a shape in a block) is not touched. */
export function movePoints(dimension: Dimension, association: Association): void {
  const found = dimensionAssociationOf(dimension);
  if (found === null) return;
  association.refs.forEach((ref, bit) => {
    const own = bit > 3 ? null : found.pointRef(bit);
    // A slot the follow let go (its shape is gone) is taken away; one with no shape in it (inside a block) is left as the file has it.
    if (ref === null && own !== null && own.main.geometry !== null) found.setPointRef(bit, null);
    if (ref === null || own === null) return;
    own.point = new XYZ(ref.point[0], ref.point[1], ref.point[2]);
    own.nearParameter = ref.parameter;
    if (ref.subPart > 0 && own.main.geometry !== null) own.main.gsMarker = ref.subPart;
  });
}

/** The 1-based segment, among those the points make, that a point lies nearest to; `fallback` for none. */
export function nearestSegment(points: readonly (readonly [number, number])[], closed: boolean, point: readonly [number, number, number], fallback: number): number {
  const count = closed ? points.length : points.length - 1;
  let best = fallback;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length2));
    const distance = Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy));
    if (distance < bestDistance - 1e-12) {
      bestDistance = distance;
      best = i + 1;
    }
  }
  return best;
}

/** The segment of a polyline that a point lies on. */
export function segmentAt(polyline: LwPolyline, point: readonly [number, number, number], fallback: number): number {
  return nearestSegment(
    polyline.vertices.map((vertex) => [vertex.location.x, vertex.location.y] as const),
    (polyline.flags & 1) !== 0,
    point,
    fallback,
  );
}

/**
 * The association with the segment of each polyline reference found by the point (the marker in a file cannot be trusted), from the
 * shapes' geometry that the follow reads anyway. The point is where the reference was last, which is on the shape as it was.
 */
export function trustSegments(association: Association, lookup: ShapeLookup): Association {
  const segment = (shape: string, point: readonly [number, number, number], marker: number): number => {
    const found = lookup.shape(shape);
    return found?.kind === 'polyline' ? nearestSegment(found.points, found.closed, point, marker) : marker;
  };
  const fix = (ref: PointReference): PointReference => {
    const subPart = segment(ref.shape, ref.point, ref.subPart);
    const subPart2 = ref.shape2 === undefined ? undefined : segment(ref.shape2, ref.point, ref.subPart2 ?? 0);
    return subPart === ref.subPart && subPart2 === ref.subPart2 ? ref : { ...ref, subPart, ...(subPart2 === undefined ? {} : { subPart2 }) };
  };
  return { ...association, refs: association.refs.map((ref) => (ref === null ? null : fix(ref))) };
}
