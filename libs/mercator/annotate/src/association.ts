/**
 * A dimension follows its shapes (annotation PRD D6). AutoCAD keeps the link in a DIMASSOC object: up to four references,
 * each an object snap type, a shape, a sub-part of it and a parameter. This file finds the points again after a change and
 * moves the dimension's definition points, and makes the references from points that were picked with a snap.
 *
 * It is pure functions over an interface of its own: {@link Association} is what the file object DIMASSOC maps to, and
 * {@link ShapeLookup} is how a host gives a shape by its id (a handle).
 */
import type { DimensionData, DimensionKind } from './dim-style';
import type { Pt, Pt3 } from './types';
import { add, angleOf, dist, dot, intersectLines, lerp, mul, norm2pi, sub, unit, xy } from './vec';

/** AutoCAD's object snap modes as DIMASSOC stores them (group 72). */
export const OsnapType = {
  None: 0,
  Endpoint: 1,
  Midpoint: 2,
  Center: 3,
  Node: 4,
  Quadrant: 5,
  Intersection: 6,
  Insertion: 7,
  Perpendicular: 8,
  Tangent: 9,
  Nearest: 10,
  ApparentIntersection: 11,
  Parallel: 12,
  StartPoint: 13,
} as const;

export interface PointReference {
  /** Object snap type, {@link OsnapType}. */
  osnap: number;
  /** The shape's id (its handle). */
  shape: string;
  /** The sub-part: for a polyline the segment, 1-based, as AutoCAD's GS marker counts; 0 for the whole shape. */
  subPart: number;
  /** The parameter along the sub-part, 0 to 1, for a nearest point. */
  parameter: number;
  /** The point when the reference was made. A moved shape is followed by the type, not by this. */
  point: Pt3;
  /** Which end of the sub-part an endpoint reference means: 0 its start, 1 its end. Not in DIMASSOC; Mercator's own. */
  end?: 0 | 1;
  /** An intersection: the other shape and its sub-part. */
  shape2?: string;
  subPart2?: number;
}

/** The link of a dimension: four slots, in the order of DIMASSOC's flag bits 1, 2, 4 and 8. */
export interface Association {
  readonly refs: ReadonlyArray<PointReference | null>;
  readonly transSpace: boolean;
}

export type ShapeGeometry =
  | { kind: 'line'; a: Pt; b: Pt }
  | { kind: 'polyline'; points: readonly Pt[]; closed: boolean; bulges?: readonly number[] }
  | { kind: 'arc'; center: Pt; radius: number; start: number; end: number }
  | { kind: 'circle'; center: Pt; radius: number }
  | { kind: 'point'; at: Pt };

export interface ShapeLookup {
  shape(id: string): ShapeGeometry | undefined;
}

type Field = 'firstPoint' | 'secondPoint' | 'definitionPoint' | 'angleVertex' | 'featureLocation';

/** The definition point each slot of the association belongs to, per kind of dimension. [U] for angular: the DXF order is assumed. */
export function slotFields(kind: DimensionKind): readonly Field[] {
  switch (kind) {
    case 'linear':
    case 'aligned':
    case 'arc':
      return ['firstPoint', 'secondPoint'];
    case 'angular2':
      return ['firstPoint', 'secondPoint', 'definitionPoint', 'angleVertex'];
    case 'angular3':
      return ['firstPoint', 'secondPoint', 'angleVertex'];
    case 'radius':
      return ['angleVertex'];
    case 'diameter':
      return ['angleVertex', 'definitionPoint'];
    case 'ordinate':
      return ['featureLocation'];
  }
}

interface Segment {
  a: Pt;
  b: Pt;
  bulge: number;
}

function segmentsOf(g: ShapeGeometry): Segment[] {
  switch (g.kind) {
    case 'line':
      return [{ a: g.a, b: g.b, bulge: 0 }];
    case 'polyline': {
      const out: Segment[] = [];
      const n = g.points.length;
      const count = g.closed ? n : n - 1;
      for (let i = 0; i < count; i++) out.push({ a: g.points[i], b: g.points[(i + 1) % n], bulge: g.bulges?.[i] ?? 0 });
      return out;
    }
    case 'arc': {
      const a: Pt = [g.center[0] + g.radius * Math.cos(g.start), g.center[1] + g.radius * Math.sin(g.start)];
      const b: Pt = [g.center[0] + g.radius * Math.cos(g.end), g.center[1] + g.radius * Math.sin(g.end)];
      const sweep = norm2pi(g.end - g.start);
      return [{ a, b, bulge: Math.tan(sweep / 4) }];
    }
    default:
      return [];
  }
}

const segmentFor = (g: ShapeGeometry, subPart: number): Segment[] => {
  const all = segmentsOf(g);
  return subPart >= 1 && subPart <= all.length ? [all[subPart - 1]] : all;
};

/** The centre of the arc of a segment with a bulge, or null for a straight one. */
function bulgeCentre(s: Segment): { c: Pt; r: number } | null {
  if (Math.abs(s.bulge) < 1e-12) return null;
  const chord = dist(s.a, s.b);
  const sagitta = (Math.abs(s.bulge) * chord) / 2;
  const r = (chord * chord) / (8 * sagitta) + sagitta / 2;
  const mid = lerp(s.a, s.b, 0.5);
  const n = unit([-(s.b[1] - s.a[1]), s.b[0] - s.a[0]]);
  const h = r - sagitta;
  const side = s.bulge > 0 ? 1 : -1;
  return { c: add(mid, mul(n, -side * h)), r };
}

function segmentMid(s: Segment): Pt {
  const arc = bulgeCentre(s);
  if (!arc) return lerp(s.a, s.b, 0.5);
  const a0 = angleOf(sub(s.a, arc.c));
  const sweep = 4 * Math.atan(s.bulge);
  const m = a0 + sweep / 2;
  return [arc.c[0] + arc.r * Math.cos(m), arc.c[1] + arc.r * Math.sin(m)];
}

function segmentAt(s: Segment, t: number): Pt {
  const arc = bulgeCentre(s);
  if (!arc) return lerp(s.a, s.b, t);
  const a0 = angleOf(sub(s.a, arc.c));
  const m = a0 + 4 * Math.atan(s.bulge) * t;
  return [arc.c[0] + arc.r * Math.cos(m), arc.c[1] + arc.r * Math.sin(m)];
}

const nearestOf = (pts: readonly Pt[], to: Pt): Pt => [...pts].sort((x, y) => dist(x, to) - dist(y, to))[0];

function centreAndRadius(g: ShapeGeometry, segs: Segment[]): { c: Pt; r: number } | null {
  if (g.kind === 'arc' || g.kind === 'circle') return { c: g.center, r: g.radius };
  return segs.length > 0 ? bulgeCentre(segs[0]) : null;
}

/** Where a reference points to now, or null when the shape is gone or the reference no longer has a place on it. */
export function resolveReference(ref: PointReference, lookup: ShapeLookup): Pt | null {
  const g = lookup.shape(ref.shape);
  if (!g) return null;
  const stored = xy(ref.point);
  if (g.kind === 'point') return ref.osnap === OsnapType.Node || ref.osnap === OsnapType.Insertion || ref.osnap === OsnapType.Endpoint ? g.at : null;
  const segs = segmentFor(g, ref.subPart);
  switch (ref.osnap) {
    case OsnapType.StartPoint: {
      const all = segmentsOf(g);
      return all.length > 0 ? all[0].a : g.kind === 'circle' ? [g.center[0] + g.radius, g.center[1]] : null;
    }
    case OsnapType.Endpoint: {
      if (segs.length === 0) return null;
      if (ref.end !== undefined && segs.length === 1) return ref.end === 0 ? segs[0].a : segs[0].b;
      return nearestOf(segs.flatMap((s) => [s.a, s.b]), stored);
    }
    case OsnapType.Midpoint:
      return segs.length === 0 ? null : segs.length === 1 ? segmentMid(segs[0]) : nearestOf(segs.map(segmentMid), stored);
    case OsnapType.Center: {
      const cr = centreAndRadius(g, segs);
      return cr ? cr.c : null;
    }
    case OsnapType.Quadrant: {
      const cr = centreAndRadius(g, segs);
      if (!cr) return null;
      const q: Pt[] = [0, 1, 2, 3].map((i): Pt => [cr.c[0] + cr.r * Math.cos((i * Math.PI) / 2), cr.c[1] + cr.r * Math.sin((i * Math.PI) / 2)]);
      return nearestOf(q, stored);
    }
    case OsnapType.Nearest:
      return segs.length === 1 ? segmentAt(segs[0], ref.parameter) : segs.length === 0 ? null : nearestOf(segs.map((s) => segmentAt(s, ref.parameter)), stored);
    case OsnapType.Intersection:
    case OsnapType.ApparentIntersection: {
      const g2 = ref.shape2 ? lookup.shape(ref.shape2) : undefined;
      if (!g2) return null;
      const hits = intersections(segs, segmentFor(g2, ref.subPart2 ?? 0));
      return hits.length > 0 ? nearestOf(hits, stored) : null;
    }
    case OsnapType.Node:
    case OsnapType.Insertion:
      return segs.length > 0 ? segs[0].a : null;
    default:
      // Perpendicular, tangent and parallel depend on the other point of the dimension: keep the last known place.
      return null;
  }
}

/** Where straight segments cross. A segment with a bulge is taken as its chord. */
function intersections(a: Segment[], b: Segment[]): Pt[] {
  const out: Pt[] = [];
  for (const s of a) {
    for (const t of b) {
      const ds = sub(s.b, s.a);
      const dt = sub(t.b, t.a);
      const p = intersectLines(s.a, ds, t.a, dt);
      if (!p) continue;
      const within = (seg: Segment, d: Pt): boolean => {
        const l = dot(d, d);
        const u = l > 0 ? dot(sub(p, seg.a), d) / l : 0;
        return u >= -1e-9 && u <= 1 + 1e-9;
      };
      if (within(s, ds) && within(t, dt)) out.push(p);
    }
  }
  return out;
}

export interface FollowResult {
  readonly dimension: DimensionData;
  /** Which slots moved. */
  readonly moved: readonly boolean[];
  /** Slots whose reference could not be resolved: the shape is gone or changed its kind. AutoCAD calls the dimension disassociated then. */
  readonly broken: readonly number[];
}

/**
 * Finds the points again and moves the definition points. The dimension line keeps its distance from the points, and a text
 * the user placed moves with the middle of the points.
 */
export function followShapes(d: DimensionData, association: Association, lookup: ShapeLookup): FollowResult {
  const fields = slotFields(d.kind);
  const patch: Partial<Record<Field, Pt3>> = {};
  const moved: boolean[] = [];
  const broken: number[] = [];
  fields.forEach((field, i) => {
    const ref = association.refs[i] ?? null;
    if (!ref) {
      moved.push(false);
      return;
    }
    const p = resolveReference(ref, lookup);
    if (!p) {
      broken.push(i);
      moved.push(false);
      return;
    }
    const old = d[field];
    const z = old[2];
    if (Math.abs(p[0] - old[0]) < 1e-12 && Math.abs(p[1] - old[1]) < 1e-12) {
      moved.push(false);
      return;
    }
    patch[field] = [p[0], p[1], z];
    moved.push(true);
  });
  let next: DimensionData = { ...d, ...patch };
  if ((d.kind === 'linear' || d.kind === 'aligned') && (patch.firstPoint || patch.secondPoint)) {
    const a = d.kind === 'linear' ? d.rotation : angleOf(sub(xy(next.secondPoint), xy(next.firstPoint)));
    const u: Pt = [Math.cos(a), Math.sin(a)];
    const n: Pt = [-u[1], u[0]];
    const delta = (field: 'firstPoint' | 'secondPoint'): Pt => sub(xy(next[field]), xy(d[field]));
    const d1 = delta('firstPoint');
    const d2 = delta('secondPoint');
    // The dimension line follows the second point along the line and keeps its distance across it from the first point.
    const shift = add(mul(u, dot(d2, u)), mul(n, dot(d1, n)));
    const mid = mul(add(d1, d2), 0.5);
    next = {
      ...next,
      definitionPoint: [d.definitionPoint[0] + shift[0], d.definitionPoint[1] + shift[1], d.definitionPoint[2]],
      textMiddlePoint: d.textUserDefined ? [d.textMiddlePoint[0] + mid[0], d.textMiddlePoint[1] + mid[1], d.textMiddlePoint[2]] : d.textMiddlePoint,
    };
  }
  return { dimension: next, moved, broken };
}

/** A point that was picked with a snap. */
export interface Pick {
  point: Pt3;
  osnap: number;
  shape: string;
  subPart?: number;
  shape2?: string;
  subPart2?: number;
}

/** The references of picked points: `parameter` and `end` are worked out from the shapes at the time of the pick. */
export function referencesFromPicks(picks: readonly Pick[], lookup: ShapeLookup, transSpace = false): Association {
  const refs: Array<PointReference | null> = [null, null, null, null];
  picks.slice(0, 4).forEach((pick, i) => {
    const g = lookup.shape(pick.shape);
    const subPart = pick.subPart ?? 0;
    const ref: PointReference = { osnap: pick.osnap, shape: pick.shape, subPart, parameter: 0, point: pick.point };
    if (pick.shape2 !== undefined) {
      ref.shape2 = pick.shape2;
      ref.subPart2 = pick.subPart2 ?? 0;
    }
    if (g && g.kind !== 'point') {
      const segs = segmentFor(g, subPart);
      const at = xy(pick.point);
      if (pick.osnap === OsnapType.Endpoint && segs.length > 0) {
        const best = segs
          .flatMap((s, k) => [
            { s, end: 0 as const, p: s.a, k },
            { s, end: 1 as const, p: s.b, k },
          ])
          .sort((x, y) => dist(x.p, at) - dist(y.p, at))[0];
        ref.end = best.end;
        if (subPart === 0 && g.kind === 'polyline') ref.subPart = best.k + 1;
      }
      if (pick.osnap === OsnapType.Nearest && segs.length > 0) {
        const s = segs[0];
        const v = sub(s.b, s.a);
        const l = dot(v, v);
        ref.parameter = l > 0 ? Math.max(0, Math.min(1, dot(sub(at, s.a), v) / l)) : 0;
      }
    }
    refs[i] = ref;
  });
  return { refs, transSpace };
}
