import { arcOf, parameterOf, pointAt, subSegment, type Segment, type Vec2 } from '@mintplayer/mercator-core';

// Dividing a parcel to an area (docs/mercator_surveying_PRD.md D23): a dividing line moves parallel to a direction, or turns
// around a point, until the part on its left has the wanted area. A parcel is a closed ring whose sides are straight or arcs
// (the bulge of the corner a side starts at, as a polyline has it).
//
// Everything is computed in coordinates relative to the parcel's first corner: Lambert coordinates are 10^5 m, and products
// of them lose the digits an area to 0.0001 m2 needs.

/** One corner of a parcel as the user drew it: `bulge` belongs to the side that starts here (0 is straight, tan(sweep / 4)). */
export interface ParcelCorner {
  readonly x: number;
  readonly y: number;
  readonly bulge: number;
}

/** The corner of the parcel a corner of a part is (its index), or `'new'` when the dividing line made it. */
export type CornerOrigin = number | 'new';

export interface PartCorner extends ParcelCorner {
  readonly origin: CornerOrigin;
}

export type Ring = readonly PartCorner[];

/** One side of the dividing line: one ring, or more when the parcel is concave. Rings run counter-clockwise. */
export interface Part {
  readonly rings: readonly Ring[];
  readonly area: number;
}

/** Left and right are seen along the line's direction. */
export interface Division {
  readonly left: Part;
  readonly right: Part;
}

export interface DividingLine {
  readonly point: Vec2;
  /** A unit vector. */
  readonly direction: Vec2;
}

export interface DivisionSolution {
  readonly line: DividingLine;
  readonly division: Division;
}

/** Why no line was found: the wanted area is not less than the whole, or no position of the line gives it. */
export type DivisionRefusal = { readonly ok: false; readonly reason: 'area-too-large' | 'no-solution'; readonly total: number };

export type DivisionResult = { readonly ok: true; readonly solutions: readonly DivisionSolution[] } | DivisionRefusal;

export type EqualDivisionResult = { readonly ok: true; readonly lines: readonly DividingLine[]; readonly parts: readonly Part[] } | DivisionRefusal;

/** Closer to the line than this, a corner is on it (a nanometre). */
const ON_LINE = 1e-9;
/** Crossings and corners this near each other along the line are one point. */
const SAME_NODE = 1e-7;
/** The area a solution is allowed to be off by: far below the 0.0001 m2 asked for. */
const AREA_TOLERANCE = 1e-9;
const SAMPLES = 1440;

interface P {
  readonly x: number;
  readonly y: number;
}

const toVec = (angle: number): Vec2 => [Math.cos(angle), Math.sin(angle)];

function unit(direction: Vec2): Vec2 | null {
  const l = Math.hypot(direction[0], direction[1]);
  return l < ON_LINE ? null : [direction[0] / l, direction[1] / l];
}

function segmentsOfRing(ring: readonly ParcelCorner[]): Segment[] {
  return ring.map((c, i) => {
    const n = ring[(i + 1) % ring.length];
    return { a: [c.x, c.y], b: [n.x, n.y], bulge: c.bulge };
  });
}

/** A side's signed area against the origin, with the circular segment of an arc: positive for an arc that bulges outwards of a counter-clockwise ring. */
function sideArea(ax: number, ay: number, bx: number, by: number, bulge: number): number {
  let area = (ax * by - bx * ay) / 2;
  if (Math.abs(bulge) > 1e-12) {
    const chord = Math.hypot(bx - ax, by - ay);
    const radius = (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge));
    const sweep = 4 * Math.atan(bulge);
    area += (radius * radius * (sweep - Math.sin(sweep))) / 2;
  }
  return area;
}

function signedArea(ring: readonly ParcelCorner[]): number {
  let area = 0;
  for (const s of segmentsOfRing(ring)) area += sideArea(s.a[0], s.a[1], s.b[0], s.b[1], s.bulge);
  return area;
}

/** A closed ring's area and perimeter (along the arcs), in whichever direction it runs. */
export function ringMeasure(ring: readonly ParcelCorner[]): { area: number; perimeter: number } {
  if (ring.length === 0) return { area: 0, perimeter: 0 };
  const local = ring.map((c) => ({ x: c.x - ring[0].x, y: c.y - ring[0].y, bulge: c.bulge }));
  let perimeter = 0;
  for (const s of segmentsOfRing(local)) {
    const arc = arcOf(s);
    perimeter += arc ? arc.radius * Math.abs(arc.sweep) : Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
  }
  return { area: Math.abs(signedArea(local)), perimeter };
}

/** A ring's signed area: positive when it runs counter-clockwise (the arcs' segments included). */
export function ringSignedArea(ring: readonly ParcelCorner[]): number {
  if (ring.length === 0) return 0;
  return signedArea(ring.map((c) => ({ x: c.x - ring[0].x, y: c.y - ring[0].y, bulge: c.bulge })));
}

/** The unit direction of side `index` (from its corner to the next, along the chord of an arc). */
export function sideDirection(parcel: readonly ParcelCorner[], index: number): Vec2 | null {
  const a = parcel[index];
  const b = parcel[(index + 1) % parcel.length];
  return unit([b.x - a.x, b.y - a.y]);
}

/** The dividing line through `through`, parallel to `direction`: the line that follows the pointer while a side moves parallel. */
export function lineThrough(through: Vec2, direction: Vec2): DividingLine | null {
  const d = unit(direction);
  return d ? { point: through, direction: d } : null;
}

/** The dividing line that turns around `pivot` to point at `toward`: the line that follows the pointer. */
export function lineAround(pivot: Vec2, toward: Vec2): DividingLine | null {
  return lineThrough(pivot, [toward[0] - pivot[0], toward[1] - pivot[1]]);
}

// ---- the working copy: local coordinates, counter-clockwise ------------------------------------------------------------

interface Working {
  readonly origin: P;
  readonly rings: readonly Ring[];
  readonly total: number;
}

function reversed(ring: Ring): Ring {
  const n = ring.length;
  return ring.map((_, j) => {
    const i = n - 1 - j;
    return { x: ring[i].x, y: ring[i].y, origin: ring[i].origin, bulge: -ring[(i + n - 1) % n].bulge };
  });
}

function prepare(rings: readonly Ring[]): Working {
  const origin = rings[0]?.[0] ?? { x: 0, y: 0 };
  const rings2 = rings.map((ring) => {
    const local = ring.map((c) => ({ ...c, x: c.x - origin.x, y: c.y - origin.y }));
    return signedArea(local) < 0 ? reversed(local) : local;
  });
  return { origin: { x: origin.x, y: origin.y }, rings: rings2, total: rings2.reduce((sum, ring) => sum + signedArea(ring), 0) };
}

const asRing = (parcel: readonly ParcelCorner[]): Ring => parcel.map((c, i) => ({ x: c.x, y: c.y, bulge: c.bulge, origin: i }));

// ---- cutting a region by a line -----------------------------------------------------------------------------------------

interface Edge {
  readonly from: string;
  readonly to: string;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly bulge: number;
  readonly fromOrigin: CornerOrigin;
}

interface Node {
  x: number;
  y: number;
  origin: CornerOrigin;
  readonly u: number;
}

interface Piece {
  readonly segment: Segment;
  /** The corner the piece starts at / ends at, when it is one (the pieces in the middle of a split side are not). */
  readonly aRef: { key: string; origin: CornerOrigin } | null;
  readonly bRef: { key: string; origin: CornerOrigin } | null;
  readonly side: 'L' | 'R';
  aNode: number;
  bNode: number;
}

/** The parameters at which a side crosses the line, strictly inside it; a touch is no crossing. */
function crossings(s: Segment, side: (x: number, y: number) => number, d: Vec2): number[] {
  const arc = arcOf(s);
  if (!arc) {
    const sa = side(s.a[0], s.a[1]);
    const sb = side(s.b[0], s.b[1]);
    return (sa > ON_LINE && sb < -ON_LINE) || (sa < -ON_LINE && sb > ON_LINE) ? [sa / (sa - sb)] : [];
  }
  const sc = side(arc.center[0], arc.center[1]);
  const h2 = arc.radius * arc.radius - sc * sc;
  if (h2 <= 0) return [];
  const h = Math.sqrt(h2);
  if (h < ON_LINE) return [];
  // The foot of the centre on the line, and the two points of the circle either side of it.
  const foot: Vec2 = [arc.center[0] + sc * d[1], arc.center[1] - sc * d[0]];
  const ts: number[] = [];
  for (const sign of [-1, 1]) {
    const q: Vec2 = [foot[0] + sign * h * d[0], foot[1] + sign * h * d[1]];
    const t = parameterOf(s, q, arc);
    if (t > 0 && t < 1 && Math.hypot(q[0] - s.a[0], q[1] - s.a[1]) > ON_LINE && Math.hypot(q[0] - s.b[0], q[1] - s.b[1]) > ON_LINE) ts.push(t);
  }
  return ts.sort((p, q) => p - q);
}

/** The edges of what lies left of the line (through `p`, along `d`) and of what lies right of it, the line's own chords included. */
function cut(rings: readonly Ring[], p: P, d: Vec2): { left: Edge[]; right: Edge[] } {
  const side = (x: number, y: number): number => -d[1] * (x - p.x) + d[0] * (y - p.y);
  const along = (x: number, y: number): number => d[0] * (x - p.x) + d[1] * (y - p.y);

  const pieces: Piece[] = [];
  rings.forEach((ring, r) => {
    segmentsOfRing(ring).forEach((s, i) => {
      const ts = [0, ...crossings(s, side, d), 1];
      for (let k = 0; k + 1 < ts.length; k++) {
        const segment = ts.length === 2 ? s : subSegment(s, ts[k], ts[k + 1]);
        const first = k === 0;
        const last = k + 2 === ts.length;
        const next = (i + 1) % ring.length;
        const mid = pointAt(segment, 0.5);
        const sm = side(mid[0], mid[1]);
        const onLine = Math.abs(sm) <= ON_LINE;
        // A piece along the line belongs to the part its interior (on its left, the ring being counter-clockwise) lies in.
        const left = onLine ? (segment.b[0] - segment.a[0]) * d[0] + (segment.b[1] - segment.a[1]) * d[1] >= 0 : sm > 0;
        pieces.push({
          segment,
          aRef: first ? { key: `${r}:${i}`, origin: ring[i].origin } : null,
          bRef: last ? { key: `${r}:${next}`, origin: ring[next].origin } : null,
          side: left ? 'L' : 'R',
          aNode: -1,
          bNode: -1,
        });
      }
    });
  });

  // The ends of pieces on the line, merged into nodes along it.
  interface End {
    readonly piece: Piece;
    readonly end: 'a' | 'b';
    readonly u: number;
    readonly x: number;
    readonly y: number;
    readonly origin: CornerOrigin;
  }
  const ends: End[] = [];
  for (const piece of pieces) {
    for (const end of ['a', 'b'] as const) {
      const pt = end === 'a' ? piece.segment.a : piece.segment.b;
      const ref = end === 'a' ? piece.aRef : piece.bRef;
      if (ref === null || Math.abs(side(pt[0], pt[1])) <= ON_LINE) ends.push({ piece, end, u: along(pt[0], pt[1]), x: pt[0], y: pt[1], origin: ref ? ref.origin : 'new' });
    }
  }
  ends.sort((e1, e2) => e1.u - e2.u);
  const nodes: Node[] = [];
  let group: End[] = [];
  const close = (): void => {
    if (group.length === 0) return;
    const corner = group.find((e) => e.origin !== 'new');
    const at = corner ?? group[0];
    // A crossing is snapped onto the line itself, so a part's chord is straight along it.
    const x = corner ? at.x : p.x + d[0] * at.u;
    const y = corner ? at.y : p.y + d[1] * at.u;
    nodes.push({ x, y, origin: corner ? corner.origin : 'new', u: at.u });
    for (const e of group) {
      if (e.end === 'a') e.piece.aNode = nodes.length - 1;
      else e.piece.bNode = nodes.length - 1;
    }
    group = [];
  };
  for (const e of ends) {
    if (group.length > 0 && e.u - group[group.length - 1].u > SAME_NODE) close();
    group.push(e);
  }
  close();

  const left: Edge[] = [];
  const right: Edge[] = [];
  const ins = { L: new Map<number, number>(), R: new Map<number, number>() };
  const outs = { L: new Map<number, number>(), R: new Map<number, number>() };
  const bump = (m: Map<number, number>, k: number): void => void m.set(k, (m.get(k) ?? 0) + 1);
  for (const piece of pieces) {
    const { segment: s } = piece;
    const from = piece.aNode >= 0 ? `n${piece.aNode}` : (piece.aRef as { key: string }).key;
    const to = piece.bNode >= 0 ? `n${piece.bNode}` : (piece.bRef as { key: string }).key;
    if (from === to) continue;
    const a = piece.aNode >= 0 ? nodes[piece.aNode] : { x: s.a[0], y: s.a[1] };
    const b = piece.bNode >= 0 ? nodes[piece.bNode] : { x: s.b[0], y: s.b[1] };
    const origin = piece.aNode >= 0 ? nodes[piece.aNode].origin : (piece.aRef as { origin: CornerOrigin }).origin;
    (piece.side === 'L' ? left : right).push({ from, to, ax: a.x, ay: a.y, bx: b.x, by: b.y, bulge: s.bulge, fromOrigin: origin });
    if (piece.aNode >= 0) bump(outs[piece.side], piece.aNode);
    if (piece.bNode >= 0) bump(ins[piece.side], piece.bNode);
  }

  // Where a part's boundary arrives at the line and has to follow it to where the boundary leaves it again. The left part
  // runs along the line, the right part against it: each keeps its interior on its left.
  const chords = (target: Edge[], side2: 'L' | 'R', order: readonly number[]): void => {
    const starts: number[] = [];
    for (const k of order) {
      const surplus = (ins[side2].get(k) ?? 0) - (outs[side2].get(k) ?? 0);
      for (let c = 0; c < surplus; c++) starts.push(k);
      for (let c = 0; c > surplus; c--) {
        const start = starts.pop();
        if (start === undefined) continue;
        const a = nodes[start];
        const b = nodes[k];
        target.push({ from: `n${start}`, to: `n${k}`, ax: a.x, ay: a.y, bx: b.x, by: b.y, bulge: 0, fromOrigin: a.origin });
      }
    }
  };
  const ascending = nodes.map((_, k) => k);
  chords(left, 'L', ascending);
  chords(right, 'R', [...ascending].reverse());
  return { left, right };
}

const edgesArea = (edges: readonly Edge[]): number => edges.reduce((sum, e) => sum + sideArea(e.ax, e.ay, e.bx, e.by, e.bulge), 0);

/** Joins edges end to start into closed rings; an edge that leads nowhere (a rounding gap) is left out. */
function trace(edges: readonly Edge[]): Ring[] {
  const starting = new Map<string, Edge[]>();
  for (const e of edges) starting.set(e.from, [...(starting.get(e.from) ?? []), e]);
  const used = new Set<Edge>();
  const rings: Ring[] = [];
  for (const first of edges) {
    if (used.has(first)) continue;
    const ring: PartCorner[] = [];
    let e: Edge | undefined = first;
    let closed = false;
    while (e) {
      used.add(e);
      ring.push({ x: e.ax, y: e.ay, bulge: e.bulge, origin: e.fromOrigin });
      if (e.to === first.from) {
        closed = true;
        break;
      }
      e = (starting.get(e.to) ?? []).find((c) => !used.has(c));
    }
    if (closed && ring.length >= 2 && Math.abs(signedArea(ring)) > AREA_TOLERANCE) rings.push(ring);
  }
  return rings;
}

function partOf(edges: readonly Edge[], origin: P): Part {
  const local = trace(edges);
  const area = local.reduce((sum, ring) => sum + signedArea(ring), 0);
  const rings = local.map((ring) => ring.map((c) => ({ ...c, x: c.x + origin.x, y: c.y + origin.y })));
  return { rings, area };
}

function divide(working: Working, line: DividingLine): Division {
  const d = unit(line.direction) ?? [1, 0];
  const { left, right } = cut(working.rings, { x: line.point[0] - working.origin.x, y: line.point[1] - working.origin.y }, d);
  return { left: partOf(left, working.origin), right: partOf(right, working.origin) };
}

/** What lies on each side of a dividing line at a given place, with the areas. */
export function divideRings(rings: readonly Ring[], line: DividingLine): Division {
  return divide(prepare(rings), line);
}

export function divideParcel(parcel: readonly ParcelCorner[], line: DividingLine): Division {
  return divideRings([asRing(parcel)], line);
}

// ---- finding the line that gives an area ------------------------------------------------------------------------------

function refusal(wanted: number, total: number): DivisionRefusal | null {
  if (!Number.isFinite(wanted) || wanted <= AREA_TOLERANCE) return { ok: false, reason: 'no-solution', total };
  if (wanted >= total - AREA_TOLERANCE) return { ok: false, reason: 'area-too-large', total };
  return null;
}

/** The least and greatest of `axis · point` over the region, an arc's bulge included. */
function extent(rings: readonly Ring[], axis: Vec2): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  const take = (x: number, y: number): void => {
    const v = x * axis[0] + y * axis[1];
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  };
  for (const ring of rings) {
    for (const s of segmentsOfRing(ring)) {
      take(s.a[0], s.a[1]);
      const arc = arcOf(s);
      if (!arc) continue;
      for (const sign of [-1, 1]) {
        const q: Vec2 = [arc.center[0] + sign * arc.radius * axis[0], arc.center[1] + sign * arc.radius * axis[1]];
        const t = parameterOf(s, q, arc);
        if (t >= 0 && t <= 1) take(q[0], q[1]);
      }
    }
  }
  return [lo, hi];
}

const solution = (working: Working, line: DividingLine): DivisionSolution => ({ line, division: divide(working, line) });

/**
 * The line parallel to `direction` that leaves `wanted` m2 on its left (turn the direction round for the other side). The
 * area left of the line falls steadily as the line moves left, so there is one such line, found by halving.
 */
export function divideParallel(parcel: readonly ParcelCorner[], direction: Vec2, wanted: number): DivisionResult {
  const working = prepare([asRing(parcel)]);
  const refused = refusal(wanted, working.total);
  if (refused) return refused;
  const d = unit(direction);
  if (!d) return { ok: false, reason: 'no-solution', total: working.total };
  return { ok: true, solutions: [solution(working, parallelAt(working, d, wanted))] };
}

function parallelAt(working: Working, d: Vec2, wanted: number): DividingLine {
  const normal: Vec2 = [-d[1], d[0]];
  const leftArea = (s: number): number => edgesArea(cut(working.rings, { x: normal[0] * s, y: normal[1] * s }, d).left);
  let [lo, hi] = extent(working.rings, normal);
  for (let i = 0; i < 200 && hi - lo > 1e-13; i++) {
    const mid = (lo + hi) / 2;
    const excess = leftArea(mid) - wanted;
    if (Math.abs(excess) < 1e-11) {
      lo = hi = mid;
      break;
    }
    if (excess > 0) lo = mid;
    else hi = mid;
  }
  const s = (lo + hi) / 2;
  return { point: [working.origin.x + normal[0] * s, working.origin.y + normal[1] * s], direction: d };
}

/** The angular distance of two directions, in [0, π]. */
const apart = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/**
 * The lines through `pivot` that leave `wanted` m2 on their left: every one of them, or the one whose direction is nearest
 * `nearAngle` (radians, counter-clockwise from the x axis). The pivot may lie on the boundary or anywhere else. A line that
 * only touches the wanted area (the area's greatest or least value) is not found.
 */
export function divideTurning(parcel: readonly ParcelCorner[], pivot: Vec2, wanted: number, nearAngle?: number): DivisionResult {
  const working = prepare([asRing(parcel)]);
  const refused = refusal(wanted, working.total);
  if (refused) return refused;
  const p: P = { x: pivot[0] - working.origin.x, y: pivot[1] - working.origin.y };
  const excess = (angle: number): number => edgesArea(cut(working.rings, p, toVec(angle)).left) - wanted;
  const step = (2 * Math.PI) / SAMPLES;
  const roots: number[] = [];
  let before = excess(0);
  const first = before;
  for (let k = 0; k < SAMPLES; k++) {
    const a = k * step;
    const after = k + 1 === SAMPLES ? first : excess(a + step);
    if (Math.abs(before) < 1e-11) roots.push(a);
    else if (before * after < 0) {
      let lo = a;
      let hi = a + step;
      let flo = before;
      for (let i = 0; i < 100 && hi - lo > 1e-15; i++) {
        const mid = (lo + hi) / 2;
        const fm = excess(mid);
        if (Math.abs(fm) < 1e-11) {
          lo = hi = mid;
          break;
        }
        if (fm * flo > 0) {
          lo = mid;
          flo = fm;
        } else hi = mid;
      }
      roots.push((lo + hi) / 2);
    }
    before = after;
  }
  // With half the parcel wanted, a line and the same line the other way round are one division.
  const halves = Math.abs(2 * wanted - working.total) < 1e-7;
  let angles = roots.filter((a) => !halves || a < Math.PI - 1e-9);
  if (angles.length === 0) return { ok: false, reason: 'no-solution', total: working.total };
  if (nearAngle !== undefined) angles = [angles.reduce((best, a) => (apart(a, nearAngle) < apart(best, nearAngle) ? a : best))];
  return { ok: true, solutions: angles.map((a) => solution(working, { point: pivot, direction: toVec(a) })) };
}

/**
 * Divides into `parts` equal parts by lines parallel to `direction`. The parts come in order from the right of the lines to
 * their left; `lines[k]` is the line between part k and part k + 1.
 */
export function divideEqual(parcel: readonly ParcelCorner[], direction: Vec2, parts: number): EqualDivisionResult {
  const whole = prepare([asRing(parcel)]);
  const d = unit(direction);
  if (!d || !Number.isInteger(parts) || parts < 2) return { ok: false, reason: 'no-solution', total: whole.total };
  const lines: DividingLine[] = [];
  const result: Part[] = [];
  let rest: Working = whole;
  for (let k = 1; k < parts; k++) {
    const line = parallelAt(whole, d, (whole.total * (parts - k)) / parts);
    const division = divide(rest, line);
    lines.push(line);
    result.push(division.right);
    rest = prepare(division.left.rings);
  }
  result.push({ rings: rest.rings.map((ring) => ring.map((c) => ({ ...c, x: c.x + rest.origin.x, y: c.y + rest.origin.y }))), area: rest.total });
  return { ok: true, lines, parts: result };
}
