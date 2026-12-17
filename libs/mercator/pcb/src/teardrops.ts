import { difference, EndType, FillRule, inflatePaths, intersect, JoinType, makePath, PointInPolygonResult, pointInPolygon, type Path64, type Paths64 } from 'clipper2-ts';
import { circleOutline, padOutline, SCALE, type PourPad, type PourPoint } from './pours';

// Teardrops (docs/mercator_pcb_PRD.md §5.9 A6): the copper that eases a track into a pad or a via, so the joint is wider where the
// drill and the etch are least sure. Plain TypeScript on clipper2-ts, like the pours.
//
// For each end of a track that lies inside a pad or a via of its own net, on a layer the pad is on, one polygon: a trapezoid from the
// track's end (as wide as the pad's smaller side times `widthRatio`, at most `maxWidth`) to a point `length` beyond where the track's
// centreline leaves the pad's copper (`lengthRatio` times the pad's smaller side, at most `maxLength`, and never past the track's other
// end), as wide there as the track. The sides are STRAIGHT, not curved: the trapezoid leaves a round pad tangentially enough that the
// joint has no step, and the straight form never sits farther out than its corners, so the clearance check is exact. (KiCad's defaults:
// 50 % of the size for the length, 100 % for the width, 1 mm and 2 mm as the caps.)
//
// The polygon is clipped to the convex hull of the pad and the track's tip, so it never grows out of the joint, and is kept at least
// `clearance` from the copper of every other net. A teardrop that a neighbour would cut is skipped, never made smaller: a teardrop the
// shape of which depends on the neighbour is worse than none, and the track still ends in its pad.

export interface TeardropTrack {
  id: number;
  net: number;
  layer: string;
  a: PourPoint;
  b: PourPoint;
  width: number;
}
export interface TeardropPad extends PourPad {
  id: number;
  /** The copper layers it is on, by the same names as `TeardropTrack.layer`. */
  layers: string[];
}
export interface TeardropVia {
  id: number;
  net: number;
  x: number;
  y: number;
  diameter: number;
  layers: string[];
}
export interface TeardropInput {
  tracks: TeardropTrack[];
  pads: TeardropPad[];
  vias: TeardropVia[];
  /** The clearance every other net's copper keeps from a teardrop. */
  clearance: number;
}
export interface TeardropOptions {
  /** The length, as a share of the pad's smaller side (default 0.5). */
  lengthRatio?: number;
  /** The width at the pad, as a share of the pad's smaller side (default 1). */
  widthRatio?: number;
  /** In mm (default 1). */
  maxLength?: number;
  /** In mm (default 2). */
  maxWidth?: number;
  /** How far a chord may lie inside a true arc, in mm (default 0.01). */
  arcToleranceMm?: number;
}
export interface Teardrop {
  net: number;
  layer: string;
  trackId: number;
  /** Which end of the track: 0 = `a`, 1 = `b`. */
  end: 0 | 1;
  /** The pad it belongs to, or null for a via. */
  padId: number | null;
  viaId: number | null;
  /** The closed polygon, flat x, y pairs in mm. */
  points: number[];
}

const u = (mm: number) => Math.round(mm * SCALE);

function areaOf(paths: Paths64): number {
  let total = 0;
  for (const p of paths) {
    let s = 0;
    for (let i = 0; i < p.length; i++) {
      const q = p[(i + 1) % p.length];
      s += p[i].x * q.y - q.x * p[i].y;
    }
    total += s / 2;
  }
  return Math.abs(total) / (SCALE * SCALE);
}

/** The convex hull (Andrew's monotone chain) of points in 10 nm units, counter-clockwise. */
function hullOf(pts: readonly { x: number; y: number }[]): Path64 {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: typeof p) => {
    const h: typeof p = [];
    for (const q of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  const hull = [...half(p), ...half(p.slice().reverse())];
  return makePath(hull.flatMap((q) => [q.x, q.y]));
}

interface Joint {
  net: number;
  layers: string[];
  outline: Path64;
  /** The smaller side (a pad) or the diameter (a via), in mm. */
  size: number;
  padId: number | null;
  viaId: number | null;
}

/** The teardrops of every track end that lies in a pad or via of its net. See the header for the shape. */
export function makeTeardrops(input: TeardropInput, options: TeardropOptions = {}): Teardrop[] {
  const lengthRatio = options.lengthRatio ?? 0.5;
  const widthRatio = options.widthRatio ?? 1;
  const maxLength = options.maxLength ?? 1;
  const maxWidth = options.maxWidth ?? 2;
  const arc = SCALE * (options.arcToleranceMm ?? 0.01);
  const joints: Joint[] = [
    ...input.pads.map((p) => ({ net: p.net, layers: p.layers, outline: padOutline(p), size: Math.min(p.w, p.h), padId: p.id, viaId: null })),
    ...input.vias.map((v) => ({ net: v.net, layers: v.layers, outline: circleOutline(v.x, v.y, v.diameter / 2), size: v.diameter, padId: null, viaId: v.id })),
  ];

  // The other nets' copper by layer, inflated by the clearance once per layer and net, lazily.
  const blockedCache = new Map<string, Paths64>();
  const blockedFor = (layer: string, net: number): Paths64 => {
    const key = `${layer}|${net}`;
    let hit = blockedCache.get(key);
    if (hit) return hit;
    const c = input.clearance;
    hit = [];
    for (const t of input.tracks) {
      if (t.layer !== layer || (t.net === net && net !== 0)) continue;
      hit.push(...inflatePaths([makePath([u(t.a[0]), u(t.a[1]), u(t.b[0]), u(t.b[1])])], u(t.width / 2 + c), JoinType.Round, EndType.Round, 2, arc));
    }
    for (const j of joints) {
      if (!j.layers.includes(layer) || (j.net === net && net !== 0)) continue;
      hit.push(...inflatePaths([j.outline], u(c), JoinType.Round, EndType.Polygon, 2, arc));
    }
    blockedCache.set(key, hit);
    return hit;
  };

  const result: Teardrop[] = [];
  for (const t of input.tracks) {
    if (t.net === 0) continue;
    const dx = t.b[0] - t.a[0];
    const dy = t.b[1] - t.a[1];
    const trackLength = Math.hypot(dx, dy);
    if (trackLength <= 0) continue;
    for (const end of [0, 1] as const) {
      const p = end === 0 ? t.a : t.b;
      // The unit direction from the end into the track, and its left normal.
      const dirX = (end === 0 ? dx : -dx) / trackLength;
      const dirY = (end === 0 ? dy : -dy) / trackLength;
      const nx = -dirY;
      const ny = dirX;
      for (const j of joints) {
        if (j.net !== t.net || !j.layers.includes(t.layer)) continue;
        if (pointInPolygon({ x: u(p[0]), y: u(p[1]) }, j.outline) === PointInPolygonResult.IsOutside) continue;
        const width = Math.min(widthRatio * j.size, maxWidth);
        if (width <= t.width * 1.05) continue; // a track as wide as the pad needs no teardrop

        // Where the centreline leaves the joint: walk along it in 1 um steps (the joint is convex or near it).
        let exit = 0;
        while (exit < trackLength && pointInPolygon({ x: u(p[0] + dirX * exit), y: u(p[1] + dirY * exit) }, j.outline) !== PointInPolygonResult.IsOutside) exit += 0.001;
        if (exit >= trackLength) continue; // the track ends inside the pad: nothing to ease
        const length = Math.min(lengthRatio * j.size, maxLength, trackLength - exit);
        if (length < 0.05) continue;

        const tipAt = exit + length;
        const base = (side: number) => [p[0] + nx * side * (width / 2), p[1] + ny * side * (width / 2)] as const;
        const tip = (side: number) => [p[0] + dirX * tipAt + nx * side * (t.width / 2), p[1] + dirY * tipAt + ny * side * (t.width / 2)] as const;
        const [b1, b2, t2, t1] = [base(1), base(-1), tip(-1), tip(1)];
        const trapezoid = makePath([b1, b2, t2, t1].flatMap(([x, y]) => [u(x), u(y)]));

        // Clipped to the hull of the joint and the tip, so it never leaves the joint's neighbourhood.
        const hull = hullOf([...j.outline, { x: u(t1[0]), y: u(t1[1]) }, { x: u(t2[0]), y: u(t2[1]) }]);
        const clipped = intersect([trapezoid], [hull], FillRule.NonZero);
        const wanted = areaOf(clipped);
        if (wanted <= 0) continue;
        const clean = difference(clipped, blockedFor(t.layer, t.net), FillRule.NonZero);
        // A neighbour that cuts the teardrop makes it unmakeable: skip, never shrink.
        if (clean.length !== 1 || areaOf(clean) < wanted * 0.999) continue;
        result.push({
          net: t.net,
          layer: t.layer,
          trackId: t.id,
          end,
          padId: j.padId,
          viaId: j.viaId,
          points: clean[0].flatMap((q) => [q.x / SCALE, q.y / SCALE]),
        });
        break;
      }
    }
  }
  return result;
}
