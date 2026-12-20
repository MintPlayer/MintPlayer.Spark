import {
  booleanOpWithPolyTree,
  ClipType,
  difference,
  EndType,
  FillRule,
  inflatePaths,
  intersect,
  JoinType,
  makePath,
  PointInPolygonResult,
  pointInPolygon,
  PolyTree64,
  union,
  type Path64,
  type Paths64,
  type PolyPath64,
} from 'clipper2-ts';

// Pours (copper zones), docs/mercator_pcb_PRD.md D12 and §5.1 "S5, pours". The fill is derived, never stored, and it is plain TypeScript on
// clipper2-ts (D16). Millimetres in and out of the public helpers; inside, 1 mm = SCALE units (10 nm).
//
// The order is KiCad's, for one zone (m = minWidth, c = clearance, h = m / 2):
//   1. the outline, cut to the board outline deflated by the edge clearance, deflated by h;
//   2. obstacles inflated by clearance + h (other nets' tracks, pads, vias, higher-priority zones' fills; a same-net pad with no connection),
//      and by the arc tolerance: the round corners are chords that lie up to that far inside the true arc (docs/mercator_pcb_quality_PRD.md SP1),
//      thermal rings inflated by gap + h, all subtracted;
//   3. the thermal spokes (narrowed by m, clipped to the outline and the other nets' clearances) united back;
//   4. one Round inflate by h: what is narrower than m is gone, and the clearance holds again;
//   5. islands removed on the geometry: a polygon stays only if it overlaps same-net copper (a pad, a via, a track).
//
// WHY THE TWO ORDERS OF THE SPIKE DISAGREED (11 polygons / 167 islands / 6,064 mm2 against 92 / 120 / 6,331 mm2): the spike's first order
// removed the islands BEFORE it opened the fill by the minimum width, and the opening then cut the necks thinner than m, so one connected
// piece turned into several that were never tested again: unconnected islands survived (and the anchors of the test were spoke tips that the
// wider clearances of the other order cut away). KiCad's order cuts the necks first, and here the islands are tested last, on the final
// geometry, so the result no longer depends on which step ran first.

export const SCALE = 1e5;
const u = (mm: number) => Math.round(mm * SCALE);

export type PourPoint = readonly [number, number];
export type PourConnection = 'solid' | 'thermal' | 'none';
export type PourPadShape = 'circle' | 'rect' | 'oval';

export interface PourPad {
  /** 0 = no net: such copper is an obstacle to every zone. */
  net: number;
  x: number;
  y: number;
  shape: PourPadShape;
  /** The size before rotation. A circle uses the smaller of w and h as its diameter. */
  w: number;
  h: number;
  /** Degrees, counter-clockwise, around (x, y). */
  rotation?: number;
}
export interface PourVia {
  net: number;
  x: number;
  y: number;
  diameter: number;
}
export interface PourTrack {
  net: number;
  a: PourPoint;
  b: PourPoint;
  width: number;
}
/** The copper on one layer that a pour must keep clear of (or, on its own net, connect to). */
export interface PourObstacles {
  pads: PourPad[];
  vias: PourVia[];
  tracks: PourTrack[];
  /** Copper of any shape on the layer (§5.9 A8: a teardrop), each with its net. */
  polygons?: PourCopperPolygon[];
  /** The holes with no copper round them on the layer (docs/mercator_pcb_quality_PRD.md Q-D14): every pour keeps `gap` from their edge. */
  holes?: PourHole[];
}
export interface PourHole {
  x: number;
  y: number;
  diameter: number;
  gap: number;
}
export interface PourCopperPolygon {
  net: number;
  outline: PourPoint[];
}
export interface PourZoneInput {
  id: string;
  net: number;
  layer: string;
  outline: PourPoint[];
  /** A higher priority fills first and a lower one keeps clear of it; equal priorities ignore each other. */
  priority: number;
  clearance: number;
  minWidth: number;
  connection: PourConnection;
  spokeWidth: number;
  thermalGap: number;
  removeIslands: boolean;
}
export interface PourBoard {
  /** Null: no board outline. */
  outline: PourPoint[] | null;
  /** The openings inside the outline: no pour is in one, nor nearer to its edge than `edgeClearance`. */
  cutOuts?: PourPoint[][];
  /** How far a pour keeps from the board's edge. */
  edgeClearance: number;
}
/** An area where no pour may be (P6 keep-outs, drc.pg's BoardKeepOut): a pour keeps out of it with no clearance added. */
export interface PourKeepOut {
  outline: PourPoint[];
  /** The copper layers it covers, by the same names as `PourZoneInput.layer`. */
  layers: string[];
  /** A keep-out that does not forbid pours is ignored here. */
  noPours: boolean;
}
export interface PourInput {
  zones: PourZoneInput[];
  /** Keep-out areas; only those that forbid pours on a zone's layer are obstacles to it. */
  keepOuts?: PourKeepOut[];
  /** The obstacles by copper layer. */
  layers: Record<string, PourObstacles>;
  board: PourBoard;
}
export interface PourOptions {
  /** How far a chord may lie inside a true arc, in mm (default 0.01). */
  arcToleranceMm?: number;
}
export interface PourPolygon {
  outer: Path64;
  holes: Path64[];
}
export interface PourBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const DEFAULT_ARC_MM = 0.01;
const SPOKE_REACH_EXTRA = 0.05;

const polygonOf = (pts: readonly PourPoint[]): Path64 => orient(makePath(pts.flatMap(([x, y]) => [u(x), u(y)])));

function signedArea(p: Path64): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    s += p[i].x * q.y - q.x * p[i].y;
  }
  return s / 2;
}
function orient(p: Path64): Path64 {
  return signedArea(p) < 0 ? (p.slice().reverse() as Path64) : p;
}

function circle(x: number, y: number, r: number, sides = 16): Path64 {
  // Circumscribed, so the clearance is never under-counted by the facets.
  const R = r / Math.cos(Math.PI / sides);
  const flat: number[] = [];
  for (let i = 0; i < sides; i++) {
    const t = ((i + 0.5) / sides) * Math.PI * 2;
    flat.push(u(x + Math.cos(t) * R), u(y + Math.sin(t) * R));
  }
  return makePath(flat);
}

/** A rectangle of half sizes (hw, hh) centred on local (lx, ly), rotated by `rot` degrees around (ox, oy). */
function rotRect(ox: number, oy: number, rot: number, lx: number, ly: number, hw: number, hh: number): Path64 {
  const c = Math.cos((rot * Math.PI) / 180);
  const s = Math.sin((rot * Math.PI) / 180);
  const flat: number[] = [];
  for (const [dx, dy] of [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ]) {
    const x = lx + dx;
    const y = ly + dy;
    flat.push(u(ox + x * c - y * s), u(oy + x * s + y * c));
  }
  return makePath(flat);
}

/** The pad's copper as a polygon (a circle is circumscribed; an oval is a capsule). */
function padPath(p: PourPad): Path64 {
  const rot = p.rotation ?? 0;
  if (p.shape === 'circle') return circle(p.x, p.y, Math.min(p.w, p.h) / 2);
  if (p.shape === 'rect') return rotRect(p.x, p.y, rot, 0, 0, p.w / 2, p.h / 2);
  const r = Math.min(p.w, p.h) / 2;
  const half = Math.abs(p.w - p.h) / 2;
  const turn = ((rot + (p.h > p.w ? 90 : 0)) * Math.PI) / 180;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const R = r / Math.cos(Math.PI / 32);
  const flat: number[] = [];
  const put = (x: number, y: number) => flat.push(u(p.x + x * c - y * s), u(p.y + x * s + y * c));
  for (let i = 0; i <= 8; i++) {
    const t = -Math.PI / 2 + (i / 8) * Math.PI;
    put(half + Math.cos(t) * R, Math.sin(t) * R);
  }
  for (let i = 0; i <= 8; i++) {
    const t = Math.PI / 2 + (i / 8) * Math.PI;
    put(-half + Math.cos(t) * R, Math.sin(t) * R);
  }
  return makePath(flat);
}

/** The pad's copper as a closed path in 10 nm units (teardrops.ts reads it). */
export const padOutline = (p: PourPad): Path64 => orient(padPath(p));

/** A circle (circumscribed, 16 sides) as a closed path in 10 nm units, centre and radius in mm. */
export const circleOutline = (x: number, y: number, r: number): Path64 => orient(circle(x, y, r));

/** Half extents of the pad along its own axes. */
const halfExtents = (p: PourPad): [number, number] => (p.shape === 'circle' ? [Math.min(p.w, p.h) / 2, Math.min(p.w, p.h) / 2] : [p.w / 2, p.h / 2]);

const bboxOf = (paths: readonly Path64[]): PourBox => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of paths)
    for (const q of p) {
      if (q.x < minX) minX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.x > maxX) maxX = q.x;
      if (q.y > maxY) maxY = q.y;
    }
  return { minX, minY, maxX, maxY };
};
const boxesMeet = (a: PourBox, b: PourBox) => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;

function collect(tree: PolyPath64): PourPolygon[] {
  const out: PourPolygon[] = [];
  const walk = (node: PolyPath64) => {
    for (let i = 0; i < node.count; i++) {
      const outer = node.child(i);
      const holes: Path64[] = [];
      for (let j = 0; j < outer.count; j++) {
        const hole = outer.child(j);
        holes.push(hole.polygon as Path64);
        walk(hole); // an island inside a hole
      }
      out.push({ outer: outer.polygon as Path64, holes });
    }
  };
  walk(tree);
  return out;
}

const flatten = (polys: readonly PourPolygon[]): Paths64 => polys.flatMap((p) => [p.outer, ...p.holes]);

function inside(poly: PourPolygon, x: number, y: number): boolean {
  if (pointInPolygon({ x, y }, poly.outer) === PointInPolygonResult.IsOutside) return false;
  return poly.holes.every((h) => pointInPolygon({ x, y }, h) === PointInPolygonResult.IsOutside);
}

/** Whether (x, y), in mm, is inside the fill (inside a polygon and outside its holes). */
export function fillContains(polys: readonly PourPolygon[], x: number, y: number): boolean {
  return polys.some((p) => inside(p, u(x), u(y)));
}

/** Area of a polygon set in mm2 (outers minus holes). */
export function areaMm2(polys: readonly PourPolygon[]): number {
  return polys.reduce((t, p) => t + Math.abs(signedArea(p.outer)) - p.holes.reduce((h, x) => h + Math.abs(signedArea(x)), 0), 0) / (SCALE * SCALE);
}

/**
 * A fill as polygons without holes, flat x, y pairs in mm, for DRC, which reads a zone's copper as solid polygons (drc.pg). Each
 * polygon with holes is cut into strips by a vertical line through each hole's middle: a hole then meets its strips' edges and becomes
 * a notch in each, never a hole in one. The strips of a fill touch along the cuts, which DRC never reports (they are one net).
 */
export function holeFreePieces(polys: readonly PourPolygon[]): number[][] {
  const pieces: number[][] = [];
  const flat = (path: Path64): number[] => path.flatMap((pt) => [pt.x / SCALE, pt.y / SCALE]);
  for (const poly of polys) {
    if (poly.holes.length === 0) {
      pieces.push(flat(poly.outer));
      continue;
    }
    const xs = poly.outer.map((pt) => pt.x);
    const ys = poly.outer.map((pt) => pt.y);
    const [minX, maxX, minY, maxY] = [Math.min(...xs) - 1, Math.max(...xs) + 1, Math.min(...ys) - 1, Math.max(...ys) + 1];
    const cuts = [...new Set(poly.holes.map((hole) => Math.round((Math.min(...hole.map((pt) => pt.x)) + Math.max(...hole.map((pt) => pt.x))) / 2)))].sort((a, b) => a - b);
    const edges = [minX, ...cuts, maxX];
    const whole: Paths64 = [poly.outer, ...poly.holes];
    for (let at = 0; at + 1 < edges.length; at++) {
      const strip = makePath([edges[at], minY, edges[at + 1], minY, edges[at + 1], maxY, edges[at], maxY]);
      for (const piece of intersect(whole, [strip], FillRule.EvenOdd)) if (piece.length >= 3) pieces.push(flat(piece));
    }
  }
  return pieces;
}

/**
 * A filled area as the renderer gives it (flat x, y loops in mm: a glyph's outline, a filled logo) as solid pieces without holes, for
 * the fab files (§5.7 F3): the loops are joined even-odd, as a glyph's contours are, then cut as `holeFreePieces` cuts a pour.
 */
export function solidPieces(loops: readonly (readonly number[])[]): number[][] {
  const paths: Paths64 = loops.filter((loop) => loop.length >= 6).map((loop) => makePath(loop.map((value) => Math.round(value * SCALE))));
  if (paths.length === 0) return [];
  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Union, paths, null, tree, FillRule.EvenOdd);
  return holeFreePieces(collect(tree));
}

/** The flat loops the renderer's `triangulateFill` takes (first the boundary, then the holes), in mm. */
export function loopsOf(poly: PourPolygon): number[][] {
  return [poly.outer, ...poly.holes].map((p) => p.flatMap((pt) => [pt.x / SCALE, pt.y / SCALE]));
}

interface Copper {
  path: Path64;
  box: PourBox;
}

/** The same-net copper a fill piece may connect to: pads (unless unconnected), vias and tracks. */
function sameNetCopper(zone: PourZoneInput, obs: PourObstacles, arc: number): Copper[] {
  const paths: Path64[] = [];
  if (zone.net === 0) return [];
  if (zone.connection !== 'none') for (const p of obs.pads) if (p.net === zone.net) paths.push(padPath(p));
  for (const v of obs.vias) if (v.net === zone.net) paths.push(circle(v.x, v.y, v.diameter / 2));
  const byWidth = new Map<number, Paths64>();
  for (const t of obs.tracks) {
    if (t.net !== zone.net) continue;
    let list = byWidth.get(t.width);
    if (!list) byWidth.set(t.width, (list = []));
    list.push(makePath([u(t.a[0]), u(t.a[1]), u(t.b[0]), u(t.b[1])]));
  }
  for (const [w, segs] of byWidth) paths.push(...inflatePaths(segs, u(w / 2), JoinType.Round, EndType.Round, 2, arc));
  for (const p of obs.polygons ?? []) if (p.net === zone.net && p.outline.length >= 3) paths.push(orient(polygonOf(p.outline)));
  return paths.map((path) => ({ path, box: bboxOf([path]) }));
}

function touchesCopper(poly: PourPolygon, copper: readonly Copper[]): boolean {
  const box = bboxOf([poly.outer]);
  const near = copper.filter((c) => boxesMeet(c.box, box));
  if (near.some((c) => inside(poly, c.path[0].x, c.path[0].y))) return true;
  const shape = [poly.outer, ...poly.holes];
  return near.some((c) => intersect(shape, [c.path], FillRule.EvenOdd).length > 0);
}

function fillZone(zone: PourZoneInput, obs: PourObstacles, board: PourBoard, higher: { zone: PourZoneInput; fill: PourPolygon[] }[], arc: number, keepOuts: readonly PourKeepOut[] = []): PourPolygon[] {
  const m = Math.max(0, zone.minWidth);
  const h = m / 2;
  const c = zone.clearance;
  const sameNet = (net: number) => zone.net !== 0 && net === zone.net;

  // 1. The area: outline, cut to the board, deflated by h.
  let area: Paths64 = [polygonOf(zone.outline)];
  if (board.outline && board.outline.length >= 3) {
    const edge = polygonOf(board.outline);
    const inner = board.edgeClearance > 0 ? inflatePaths([edge], -u(board.edgeClearance), JoinType.Miter, EndType.Polygon, 2) : [edge];
    area = intersect(area, inner, FillRule.NonZero);
  }
  if (h > 0 && area.length) area = inflatePaths(area, -u(h), JoinType.Miter, EndType.Polygon, 2);
  if (!area.length) return [];

  // 2. Obstacles inflated by clearance + h; one offset call per distinct width / distance. Every obstacle path is made positive: the
  // difference is NonZero, and a clockwise path overlapping a counter-clockwise one would cancel to winding 0 and re-open the overlap
  // (an open-path offset can come out either way round). `keep` holds the clearance at the middle of a round corner's chords too.
  const keep = (mm: number): number => u(mm) + arc;
  const blocked: Paths64 = [];
  const byWidth = new Map<number, Paths64>();
  const otherPads: Paths64 = [];
  for (const t of obs.tracks) {
    if (sameNet(t.net)) continue;
    let list = byWidth.get(t.width);
    if (!list) byWidth.set(t.width, (list = []));
    list.push(makePath([u(t.a[0]), u(t.a[1]), u(t.b[0]), u(t.b[1])]));
  }
  for (const [w, segs] of byWidth) blocked.push(...inflatePaths(segs, keep(w / 2 + c + h), JoinType.Round, EndType.Round, 2, arc).map(orient));
  const thermalPads: PourPad[] = [];
  for (const p of obs.pads) {
    if (!sameNet(p.net) || zone.connection === 'none') otherPads.push(padPath(p));
    else if (zone.connection === 'thermal') thermalPads.push(p);
  }
  if (otherPads.length) blocked.push(...inflatePaths(otherPads, keep(c + h), JoinType.Round, EndType.Polygon, 2, arc).map(orient));
  for (const v of obs.vias) if (!sameNet(v.net)) blocked.push(circle(v.x, v.y, v.diameter / 2 + c + h));
  // Copper of any shape (a teardrop): another net's keeps the clearance; the zone's own net's joins the fill as its pads do.
  const otherPolygons = (obs.polygons ?? []).filter((p) => !sameNet(p.net) && p.outline.length >= 3).map((p) => orient(polygonOf(p.outline)));
  if (otherPolygons.length) blocked.push(...inflatePaths(otherPolygons, keep(c + h), JoinType.Round, EndType.Polygon, 2, arc).map(orient));
  // Higher-priority zones: another net's fill keeps the clearance, the same net's abuts (the re-inflate by h would overlap it otherwise).
  for (const hz of higher) {
    if (!hz.fill.length) continue;
    blocked.push(...inflatePaths(flatten(hz.fill), sameNet(hz.zone.net) ? u(h) : keep(c + h), JoinType.Round, EndType.Polygon, 2, arc));
  }
  // Keep-outs: no clearance, so inflated by h alone (the last step's inflate by h brings the fill back to the keep-out's edge). They bar
  // the spokes too.
  for (const k of keepOuts) if (k.noPours && k.layers.includes(zone.layer) && k.outline.length >= 3) blocked.push(...inflatePaths([polygonOf(k.outline)], u(h), JoinType.Miter, EndType.Polygon, 2));
  // Holes without copper and the board's cut-outs: their own distance, whatever the zone's net.
  for (const hole of obs.holes ?? []) blocked.push(circle(hole.x, hole.y, hole.diameter / 2 + hole.gap + h));
  for (const cutOut of board.cutOuts ?? []) if (cutOut.length >= 3) blocked.push(...inflatePaths([polygonOf(cutOut)], keep(board.edgeClearance + h), JoinType.Round, EndType.Polygon, 2, arc).map(orient));
  const blockedOther = blocked.slice();

  // Thermal rings, and the spokes that come back through them.
  const spokes: Paths64 = [];
  if (thermalPads.length) {
    const gap = zone.thermalGap + h;
    blocked.push(...inflatePaths(thermalPads.map(padPath), u(gap), JoinType.Round, EndType.Polygon, 2, arc).map(orient));
    const sw = Math.max(zone.spokeWidth - m, 0.01) / 2;
    for (const p of thermalPads) {
      const rot = p.rotation ?? 0;
      const [hw, hh] = halfExtents(p);
      const rx = hw + gap + SPOKE_REACH_EXTRA;
      const ry = hh + gap + SPOKE_REACH_EXTRA;
      spokes.push(rotRect(p.x, p.y, rot, rx / 2, 0, rx / 2, sw), rotRect(p.x, p.y, rot, -rx / 2, 0, rx / 2, sw), rotRect(p.x, p.y, rot, 0, ry / 2, sw, ry / 2), rotRect(p.x, p.y, rot, 0, -ry / 2, sw, ry / 2));
    }
  }

  // 3. area - obstacles (NonZero: the obstacles overlap), then the spokes back, kept inside the area and out of other copper's clearance.
  let fill = blocked.length ? difference(area, blocked, FillRule.NonZero) : area;
  if (spokes.length) {
    const live = difference(intersect(spokes, area, FillRule.NonZero), blockedOther, FillRule.NonZero);
    fill = union(fill, live, FillRule.NonZero);
  }

  // 4. One Round inflate by h; the polygon tree gives polygons with holes.
  if (h > 0 && fill.length) fill = inflatePaths(fill, u(h), JoinType.Round, EndType.Polygon, 2, arc);
  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Union, fill, null, tree, FillRule.NonZero);
  let polygons = collect(tree);

  // 5. Islands, on the final geometry.
  if (zone.removeIslands) {
    const copper = sameNetCopper(zone, obs, arc);
    polygons = polygons.filter((p) => touchesCopper(p, copper));
  }
  return polygons;
}

/**
 * Fills every zone. A zone is filled after the higher-priority zones of its layer, whose fills are obstacles to it. The result holds each
 * zone's fill as polygons with holes, in units of 10 nm (`areaMm2`, `loopsOf` and `fillContains` read them).
 */
export function fillZones(input: PourInput, options: PourOptions = {}): Map<string, PourPolygon[]> {
  const arc = SCALE * (options.arcToleranceMm ?? DEFAULT_ARC_MM);
  const result = new Map<string, PourPolygon[]>();
  const empty: PourObstacles = { pads: [], vias: [], tracks: [] };
  const layers = new Set(input.zones.map((z) => z.layer));
  for (const layer of layers) {
    const zones = input.zones.map((z, i) => ({ z, i })).filter(({ z }) => z.layer === layer);
    zones.sort((a, b) => b.z.priority - a.z.priority || a.i - b.i);
    const done: { zone: PourZoneInput; fill: PourPolygon[] }[] = [];
    for (const { z } of zones) {
      const higher = done.filter((d) => d.zone.priority > z.priority);
      const fill = fillZone(z, input.layers[layer] ?? empty, input.board, higher, arc, input.keepOuts ?? []);
      result.set(z.id, fill);
      done.push({ zone: z, fill });
    }
  }
  return result;
}

const zoneBox = (z: PourZoneInput): PourBox => {
  const b = bboxOf([polygonOf(z.outline)]);
  const pad = u(z.clearance + z.minWidth);
  return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
};

/**
 * The zones an edit inside `box` (mm) makes refill (D12, revised): the zones whose outline, grown by their clearance and minimum width,
 * meets the box, plus the lower-priority zones of the same layer that meet a zone already picked (they keep clear of its fill).
 */
export function zonesMeetingBox(zones: readonly PourZoneInput[], box: PourBox): PourZoneInput[] {
  const edit: PourBox = { minX: u(box.minX), minY: u(box.minY), maxX: u(box.maxX), maxY: u(box.maxY) };
  const picked = new Set<PourZoneInput>(zones.filter((z) => boxesMeet(zoneBox(z), edit)));
  for (let grew = true; grew; ) {
    grew = false;
    for (const z of zones) {
      if (picked.has(z)) continue;
      const zb = zoneBox(z);
      for (const p of picked) {
        if (p.layer === z.layer && p.priority > z.priority && boxesMeet(zoneBox(p), zb)) {
          picked.add(z);
          grew = true;
          break;
        }
      }
    }
  }
  return zones.filter((z) => picked.has(z));
}
