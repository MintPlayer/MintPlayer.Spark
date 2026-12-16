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

// S5 spike (docs/mercator_pcb_PRD.md §5, D12): a pour (copper zone) fill with Clipper2 at an integer scale. Millimetres in, millimetres out;
// inside, 1 mm = SCALE units (10 nm).

export const SCALE = 1e5;
/** Arc tolerance of the offsets in mm (the chord may lie this far inside the true arc). */
export const opts = { arcTolMm: 0.01 };
const arcTol = () => SCALE * opts.arcTolMm;
const u = (mm: number) => Math.round(mm * SCALE);

export interface PourTrack {
  net: number;
  a: [number, number];
  b: [number, number];
  width: number;
}
export interface PourPad {
  net: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Round pads use the smaller of w and h as their diameter. */
  round?: boolean;
}
export interface PourVia {
  net: number;
  x: number;
  y: number;
  diameter: number;
}
export interface PourThermal {
  spokeWidth: number;
  gap: number;
  /** Fixed at 4 for the spike (the axes). */
  spokes: 4;
}
export interface PourZone {
  outline: [number, number][];
  net: number;
  clearance: number;
  minWidth: number;
  /** Null: same-net pads connect solid. */
  thermal: PourThermal | null;
  removeIslands: boolean;
}
export interface PourObstacles {
  tracks: PourTrack[];
  pads: PourPad[];
  vias: PourVia[];
}
export interface PourTimings {
  inflate: number;
  difference: number;
  thermals: number;
  islands: number;
  minWidth: number;
  total: number;
}
export interface PourPolygon {
  outer: Path64;
  holes: Path64[];
}
export interface PourResult {
  /** The fill as polygons with holes, in units of 10 nm. */
  polygons: PourPolygon[];
  /** The number of islands dropped. */
  removed: number;
  timings: PourTimings;
}

const polygonOf = (pts: readonly (readonly [number, number])[]): Path64 => makePath(pts.flatMap(([x, y]) => [u(x), u(y)]));

function circle(x: number, y: number, r: number, sides = 12): Path64 {
  // Circumscribed polygon, so the clearance is never under-counted by the facets.
  const R = r / Math.cos(Math.PI / sides);
  const flat: number[] = [];
  for (let i = 0; i < sides; i++) {
    const t = ((i + 0.5) / sides) * Math.PI * 2;
    flat.push(u(x + Math.cos(t) * R), u(y + Math.sin(t) * R));
  }
  return makePath(flat);
}

const rect = (cx: number, cy: number, hw: number, hh: number): Path64 => makePath([u(cx - hw), u(cy - hh), u(cx + hw), u(cy - hh), u(cx + hw), u(cy + hh), u(cx - hw), u(cy + hh)]);

/** The copper shape of a pad inflated by `d` mm (a rectangle with rounded corners, or a circle). */
function padShape(p: PourPad, d: number): Paths64 {
  if (p.round) return [circle(p.x, p.y, Math.min(p.w, p.h) / 2 + d)];
  return inflatePaths([rect(p.x, p.y, p.w / 2, p.h / 2)], u(d), JoinType.Round, EndType.Polygon, 2, arcTol());
}

export function fillPour(zone: PourZone, obs: PourObstacles): PourResult {
  const t0 = performance.now();
  const timings: PourTimings = { inflate: 0, difference: 0, thermals: 0, islands: 0, minWidth: 0, total: 0 };
  let mark = t0;
  const lap = (k: Exclude<keyof PourTimings, 'total'>) => {
    const now = performance.now();
    timings[k] += now - mark;
    mark = now;
  };

  // 1. Obstacles of other nets, inflated by width/2 + clearance (tracks, grouped by width: one offset call per width), pads and vias.
  const blocked: Paths64 = [];
  const byWidth = new Map<number, Paths64>();
  const anchors: [number, number][] = []; // same-net points an island must contain one of
  const sameTracks: PourTrack[] = [];
  const thermalPads: PourPad[] = [];
  for (const t of obs.tracks) {
    if (t.net === zone.net) {
      sameTracks.push(t);
      anchors.push(t.a, t.b, [(t.a[0] + t.b[0]) / 2, (t.a[1] + t.b[1]) / 2]);
      continue;
    }
    let list = byWidth.get(t.width);
    if (!list) byWidth.set(t.width, (list = []));
    list.push(makePath([u(t.a[0]), u(t.a[1]), u(t.b[0]), u(t.b[1])]));
  }
  for (const [w, paths] of byWidth) blocked.push(...inflatePaths(paths, u(w / 2 + zone.clearance), JoinType.Round, EndType.Round, 2, arcTol()));
  const otherRects: Paths64 = [];
  for (const p of obs.pads) {
    if (p.net === zone.net) {
      thermalPads.push(p);
      anchors.push([p.x, p.y]);
    } else if (p.round) blocked.push(...padShape(p, zone.clearance));
    else otherRects.push(rect(p.x, p.y, p.w / 2, p.h / 2));
  }
  if (otherRects.length) blocked.push(...inflatePaths(otherRects, u(zone.clearance), JoinType.Round, EndType.Polygon, 2, arcTol()));
  for (const v of obs.vias) {
    if (v.net === zone.net) anchors.push([v.x, v.y]);
    else blocked.push(circle(v.x, v.y, v.diameter / 2 + zone.clearance));
  }
  lap('inflate');

  // 2. Thermal relief rings (a same-net pad's pad + gap is cleared) and the spokes added back afterwards.
  const blockedOther = blocked.slice();
  const spokes: Paths64 = [];
  if (zone.thermal && thermalPads.length) {
    const g = zone.thermal.gap;
    const hs = zone.thermal.spokeWidth / 2;
    const rings: Paths64 = [];
    for (const p of thermalPads) {
      rings.push(...padShape(p, g));
      const reachX = p.w / 2 + g + 0.05;
      const reachY = p.h / 2 + g + 0.05;
      // Four spokes on the axes, from the pad's centre to just past the ring.
      spokes.push(rect(p.x + reachX / 2, p.y, reachX / 2, hs), rect(p.x - reachX / 2, p.y, reachX / 2, hs), rect(p.x, p.y + reachY / 2, hs, reachY / 2), rect(p.x, p.y - reachY / 2, hs, reachY / 2));
      anchors.push([p.x + reachX, p.y], [p.x - reachX, p.y], [p.x, p.y + reachY], [p.x, p.y - reachY]);
    }
    blocked.push(...rings);
  }
  lap('thermals');

  // 3. outline - obstacles (NonZero: the obstacles overlap, and their union is what is subtracted).
  const outline: Paths64 = [polygonOf(zone.outline)];
  let fill = difference(outline, blocked, FillRule.NonZero);
  lap('difference');

  // 4. Spokes back in, clipped to the outline and kept out of other nets' obstacles; then the polygon tree, for the islands.
  let tree = new PolyTree64();
  if (spokes.length) {
    const live = difference(intersect(spokes, outline, FillRule.NonZero), blockedOther, FillRule.NonZero);
    fill = union(fill, live, FillRule.NonZero);
  }
  lap('thermals');
  booleanOpWithPolyTree(ClipType.Union, fill, null, tree, FillRule.NonZero);
  let polygons = collect(tree);
  let removed = 0;
  if (zone.removeIslands) {
    const ax = anchors.map(([x, y]) => [u(x), u(y)] as const);
    const kept = polygons.filter((poly) => ax.some(([x, y]) => inside(poly, x, y)));
    removed = polygons.length - kept.length;
    polygons = kept;
  }
  lap('islands');

  // 5. Open by minWidth / 2: deflate, inflate; what is thinner than minWidth is gone. Then back to polygons with holes.
  if (zone.minWidth > 0 && polygons.length) {
    const flat: Paths64 = polygons.flatMap((p) => [p.outer, ...p.holes]);
    const d = u(zone.minWidth / 2);
    const opened = inflatePaths(inflatePaths(flat, -d, JoinType.Miter, EndType.Polygon, 2), d, JoinType.Miter, EndType.Polygon, 2);
    tree = new PolyTree64();
    booleanOpWithPolyTree(ClipType.Union, opened, null, tree, FillRule.NonZero);
    polygons = collect(tree);
  }
  lap('minWidth');
  timings.total = performance.now() - t0;
  return { polygons, removed, timings };
}

/** The other nets' obstacles again, for the spokes (a spoke must not run into a neighbour's clearance). Only tracks, pads and vias near are needed, but the spike keeps it simple. */
function blockedOtherOnly(zone: PourZone, obs: PourObstacles): Paths64 {
  const out: Paths64 = [];
  const byWidth = new Map<number, Paths64>();
  for (const t of obs.tracks) {
    if (t.net === zone.net) continue;
    let list = byWidth.get(t.width);
    if (!list) byWidth.set(t.width, (list = []));
    list.push(makePath([u(t.a[0]), u(t.a[1]), u(t.b[0]), u(t.b[1])]));
  }
  for (const [w, paths] of byWidth) out.push(...inflatePaths(paths, u(w / 2 + zone.clearance), JoinType.Round, EndType.Round, 2, arcTol()));
  for (const p of obs.pads) if (p.net !== zone.net) out.push(...padShape(p, zone.clearance));
  for (const v of obs.vias) if (v.net !== zone.net) out.push(circle(v.x, v.y, v.diameter / 2 + zone.clearance));
  return out;
}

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

function inside(poly: PourPolygon, x: number, y: number): boolean {
  if (pointInPolygon({ x, y }, poly.outer) === PointInPolygonResult.IsOutside) return false;
  return poly.holes.every((h) => pointInPolygon({ x, y }, h) === PointInPolygonResult.IsOutside);
}

/** Area of a polygon set in mm² (outers minus holes). */
export function areaMm2(polys: PourPolygon[]): number {
  const a = (p: Path64) => {
    let s = 0;
    for (let i = 0; i < p.length; i++) {
      const q = p[(i + 1) % p.length];
      s += p[i].x * q.y - q.x * p[i].y;
    }
    return Math.abs(s) / 2;
  };
  return polys.reduce((t, p) => t + a(p.outer) - p.holes.reduce((h, x) => h + a(x), 0), 0) / (SCALE * SCALE);
}

/** The flat loops the renderer's `triangulateFill` takes (first the boundary, then the holes), in mm. */
export function loopsOf(poly: PourPolygon): number[][] {
  return [poly.outer, ...poly.holes].map((p) => p.flatMap((pt) => [pt.x / SCALE, pt.y / SCALE]));
}

/**
 * KiCad's order for the minimum width: the outline is deflated by minWidth / 2, every obstacle, thermal ring and spoke is
 * widened to match (clearance + m/2, gap + m/2, spokes narrowed by m), the islands go, and the fill is inflated ONCE by m/2.
 */
export function fillPourKicad(zone: PourZone, obs: PourObstacles): PourResult {
  const t0 = performance.now();
  const m = zone.minWidth;
  const small = inflatePaths([polygonOf(zone.outline)], -u(m / 2), JoinType.Miter, EndType.Polygon, 2);
  const outline = small[0].map((p) => [p.x / SCALE, p.y / SCALE] as [number, number]);
  const t1 = performance.now();
  const inner = fillPour(
    { ...zone, outline, clearance: zone.clearance + m / 2, minWidth: 0, thermal: zone.thermal && { ...zone.thermal, gap: zone.thermal.gap + m / 2, spokeWidth: Math.max(0.05, zone.thermal.spokeWidth - m) } },
    obs,
  );
  const t2 = performance.now();
  let polygons = inner.polygons;
  if (m > 0 && polygons.length) {
    const flat: Paths64 = polygons.flatMap((p) => [p.outer, ...p.holes]);
    const grown = inflatePaths(flat, u(m / 2), JoinType.Round, EndType.Polygon, 2, arcTol());
    const tree = new PolyTree64();
    booleanOpWithPolyTree(ClipType.Union, grown, null, tree, FillRule.NonZero);
    polygons = collect(tree);
  }
  const t3 = performance.now();
  const timings = { ...inner.timings, minWidth: inner.timings.minWidth + (t1 - t0) + (t3 - t2), total: t3 - t0 };
  return { polygons, removed: inner.removed, timings };
}

/**
 * The deepest an other-net obstacle reaches into the clearance of the fill, in mm (0: the clearance holds). It tries obstacles
 * inflated by clearance - slack for growing slack, and returns the first slack at which nothing of the fill is inside.
 */
export function clearanceSlack(zone: PourZone, obs: PourObstacles, polys: PourPolygon[]): number {
  const saved = opts.arcTolMm;
  opts.arcTolMm = 0.0005;
  try {
    const fill: Paths64 = polys.flatMap((p) => [p.outer, ...p.holes]);
    for (const slack of [1e-6, 1e-5, 2e-5, 5e-5, 1e-4, 5e-4, 2e-3, 1e-2]) {
      const c = zone.clearance - slack;
      const blocked = blockedOtherOnly({ ...zone, clearance: c }, obs);
      const hit = intersect(fill, blocked, FillRule.NonZero);
      if (hit.length === 0) return slack;
    }
    return Infinity;
  } finally {
    opts.arcTolMm = saved;
  }
}
