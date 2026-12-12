import {
  arcOf,
  closestParameter,
  cross,
  distance,
  GEOMETRY_TOLERANCE,
  intersectSegments,
  pointAt,
  reverseSegment,
  segmentLength,
  sub,
  subSegment,
  tangentAt,
  type Segment,
  type Vec2,
} from '@mintplayer/mercator-core';

// The region search of the Plane command (styles PRD D7, D33, S4): the curves near a click are cut at their crossings
// into a planar graph, and the face the click is in is walked, as Pythagoras' "click inside an enclosed area" does.

/** A curve a plane's boundary can name: an entity by its handle, as the kernel's segments, closed when it loops back. */
export interface PlaneSource {
  readonly id: string;
  readonly segments: readonly Segment[];
  readonly closed: boolean;
}

/** The stretch of a source a boundary uses: its segment, in the direction the loop runs. */
export interface PlanePiece {
  readonly source: string;
  readonly segment: Segment;
}

/** A closed loop of pieces, each starting where the one before ends. */
export interface PlaneLoop {
  readonly pieces: readonly PlanePiece[];
}

/**
 * What the command makes: the outer loop first, then the islands (D7's Ctrl), and one seed point for each, inside it:
 * what an associative hatch finds its loop again by (D35).
 */
export interface PlaneDraft {
  readonly loops: readonly PlaneLoop[];
  readonly seeds: readonly Vec2[];
}

/** Two endpoints closer than this are one node: a surveyor's snapped corner, not the kernel's micrometre. */
const NODE_TOLERANCE = 1e-5;
const NODE_CELL = 1e-4;

/** The signed area a loop of segments encloses: positive counter-clockwise, arcs' circular segments included. */
export function loopArea(segments: readonly Segment[]): number {
  let area = 0;
  for (const s of segments) {
    area += cross(s.a, s.b) / 2;
    const arc = arcOf(s);
    if (arc !== null) area += (arc.radius * arc.radius * (arc.sweep - Math.sin(arc.sweep))) / 2;
  }
  return area;
}

/** A loop as a polygon: its corners, and each arc's chords (about 6° apiece). */
export function loopPolygon(segments: readonly Segment[]): Vec2[] {
  const polygon: Vec2[] = [];
  for (const s of segments) {
    const arc = arcOf(s);
    const steps = arc === null ? 1 : Math.max(2, Math.ceil(Math.abs(arc.sweep) / 0.1));
    for (let i = 0; i < steps; i++) polygon.push(i === 0 ? s.a : pointAt(s, i / steps, arc));
  }
  return polygon;
}

/** Whether a point is inside a polygon (even-odd). */
export function insidePolygon(p: Vec2, polygon: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * A point inside a loop, well inside: the middle of the widest stretch inside it on a horizontal line through it, tried
 * at a few heights. Null for a loop with no area.
 */
export function interiorPoint(segments: readonly Segment[]): Vec2 | null {
  const polygon = loopPolygon(segments);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of polygon) {
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  for (const fraction of [0.5, 0.37, 0.63, 0.25, 0.75, 0.13, 0.87]) {
    const y = minY + (maxY - minY) * fraction;
    const xs: number[] = [];
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [xi, yi] = polygon[i];
      const [xj, yj] = polygon[j];
      if (yi > y !== yj > y) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
    xs.sort((a, b) => a - b);
    let best: Vec2 | null = null;
    let widest = 0;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1] - xs[k] > widest) {
        widest = xs[k + 1] - xs[k];
        best = [(xs[k] + xs[k + 1]) / 2, y];
      }
    }
    if (best !== null && widest > GEOMETRY_TOLERANCE) return best;
  }
  return null;
}

interface Edge {
  readonly segment: Segment;
  readonly source: string;
  readonly u: number;
  readonly v: number;
}

interface Graph {
  readonly nodes: Vec2[];
  readonly edges: Edge[];
  /** Each node's outgoing half-edges (edge * 2, +1 for the edge run backwards), counter-clockwise. */
  readonly around: number[][];
  readonly component: Int32Array;
}

const halfSegment = (graph: Graph, half: number): Segment => (half % 2 === 0 ? graph.edges[half >> 1].segment : reverseSegment(graph.edges[half >> 1].segment));
const tail = (graph: Graph, half: number): number => (half % 2 === 0 ? graph.edges[half >> 1].u : graph.edges[half >> 1].v);
const head = (graph: Graph, half: number): number => (half % 2 === 0 ? graph.edges[half >> 1].v : graph.edges[half >> 1].u);

/** The box of a segment, an arc by its circle's. */
function boxOf(s: Segment): [number, number, number, number] {
  const arc = arcOf(s);
  if (arc === null) return [Math.min(s.a[0], s.b[0]), Math.min(s.a[1], s.b[1]), Math.max(s.a[0], s.b[0]), Math.max(s.a[1], s.b[1])];
  const [cx, cy] = arc.center;
  return [cx - arc.radius, cy - arc.radius, cx + arc.radius, cy + arc.radius];
}

/** The graph of the sources' curves, cut where they cross, with the dangling ends pruned: only cycles remain. */
function buildGraph(sources: readonly PlaneSource[]): Graph {
  const parts: { source: string; segment: Segment; box: [number, number, number, number] }[] = [];
  for (const source of sources) for (const segment of source.segments) parts.push({ source: source.id, segment, box: boxOf(segment) });
  const cuts: number[][] = parts.map(() => [0, 1]);
  const order = parts.map((_, i) => i).sort((i, j) => parts[i].box[0] - parts[j].box[0]);
  for (let a = 0; a < order.length; a++) {
    const i = order[a];
    for (let b = a + 1; b < order.length; b++) {
      const j = order[b];
      if (parts[j].box[0] > parts[i].box[2] + GEOMETRY_TOLERANCE) break;
      if (parts[j].box[1] > parts[i].box[3] + GEOMETRY_TOLERANCE || parts[j].box[3] < parts[i].box[1] - GEOMETRY_TOLERANCE) continue;
      const found = intersectSegments(parts[i].segment, parts[j].segment);
      for (const c of found.points) {
        cuts[i].push(c.t1);
        cuts[j].push(c.t2);
      }
      for (const o of found.overlaps) {
        cuts[i].push(o.t1[0], o.t1[1]);
        cuts[j].push(o.t2[0], o.t2[1]);
      }
    }
  }

  const nodes: Vec2[] = [];
  const cells = new Map<string, number[]>();
  const nodeAt = (p: Vec2): number => {
    const ix = Math.round(p[0] / NODE_CELL);
    const iy = Math.round(p[1] / NODE_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const n of cells.get(`${ix + dx},${iy + dy}`) ?? []) if (distance(nodes[n], p) <= NODE_TOLERANCE) return n;
      }
    }
    nodes.push(p);
    const key = `${ix},${iy}`;
    const list = cells.get(key);
    if (list === undefined) cells.set(key, [nodes.length - 1]);
    else list.push(nodes.length - 1);
    return nodes.length - 1;
  };

  const edges: Edge[] = [];
  const seen = new Map<string, Vec2[]>();
  parts.forEach((part, i) => {
    const length = segmentLength(part.segment);
    const ts = [...new Set(cuts[i].map((t) => Math.min(1, Math.max(0, t))))].sort((x, y) => x - y);
    let from = 0;
    for (let k = 1; k < ts.length; k++) {
      if ((ts[k] - ts[from]) * length <= GEOMETRY_TOLERANCE) continue;
      const piece = subSegment(part.segment, ts[from], ts[k]);
      from = k;
      const u = nodeAt(piece.a);
      const v = nodeAt(piece.b);
      if (u === v) continue;
      // Two sources that overlap give one edge.
      const key = u < v ? `${u},${v}` : `${v},${u}`;
      const middle = pointAt(piece, 0.5);
      const twins = seen.get(key) ?? [];
      if (twins.some((m) => distance(m, middle) < 1e-4)) continue;
      twins.push(middle);
      seen.set(key, twins);
      edges.push({ segment: piece, source: part.source, u, v });
    }
  });

  // Prune dangling edges, so a spike inside an area is no part of its walk.
  const alive = edges.map(() => true);
  const degree = new Int32Array(nodes.length);
  for (const e of edges) {
    degree[e.u]++;
    degree[e.v]++;
  }
  for (let again = true; again; ) {
    again = false;
    edges.forEach((e, k) => {
      if (alive[k] && (degree[e.u] < 2 || degree[e.v] < 2)) {
        alive[k] = false;
        degree[e.u]--;
        degree[e.v]--;
        again = true;
      }
    });
  }
  const kept = edges.filter((_, k) => alive[k]);

  const around: number[][] = nodes.map(() => []);
  kept.forEach((e, k) => {
    around[e.u].push(k * 2);
    around[e.v].push(k * 2 + 1);
  });
  const graph: Graph = { nodes, edges: kept, around, component: new Int32Array(nodes.length) };
  const outgoing = (half: number): number => {
    const e = kept[half >> 1];
    const direction = half % 2 === 0 ? tangentAt(e.segment, 0) : tangentAt(e.segment, 1);
    return Math.atan2(half % 2 === 0 ? direction[1] : -direction[1], half % 2 === 0 ? direction[0] : -direction[0]);
  };
  for (const list of around) list.sort((x, y) => outgoing(x) - outgoing(y));

  // Components, by union of each edge's nodes.
  const parent = nodes.map((_, n) => n);
  const root = (n: number): number => {
    while (parent[n] !== n) n = parent[n] = parent[parent[n]];
    return n;
  };
  for (const e of kept) parent[root(e.u)] = root(e.v);
  nodes.forEach((_, n) => (graph.component[n] = root(n)));
  return graph;
}

/** The half-edge after `half` on the face to its left: the first one clockwise from the way back. */
function nextHalf(graph: Graph, half: number): number {
  const list = graph.around[head(graph, half)];
  const back = list.indexOf(half ^ 1);
  return list[(back - 1 + list.length) % list.length];
}

/** The face walked from a half-edge, as its segments; null when it does not come back (cannot happen after pruning). */
function walkFace(graph: Graph, first: number): number[] | null {
  const halves: number[] = [];
  let half = first;
  do {
    halves.push(half);
    half = nextHalf(graph, half);
  } while (half !== first && halves.length <= graph.edges.length * 2);
  return half === first ? halves : null;
}

const segmentsOfFace = (graph: Graph, halves: readonly number[]): Segment[] => halves.map((h) => halfSegment(graph, h));

/** The nearest live edge to `p` outside the excluded components, and the half-edge with `p` on its left. */
function nearestHalf(graph: Graph, p: Vec2, excluded: ReadonlySet<number>): number | null {
  let best = -1;
  let bestDistance = Infinity;
  graph.edges.forEach((e, k) => {
    if (excluded.has(graph.component[e.u])) return;
    const d = distance(p, pointAt(e.segment, closestParameter(e.segment, p)));
    if (d < bestDistance) {
      bestDistance = d;
      best = k;
    }
  });
  if (best < 0) return null;
  const segment = graph.edges[best].segment;
  const t = closestParameter(segment, p);
  const onCurve = pointAt(segment, t);
  const side = cross(tangentAt(segment, t), sub(p, onCurve));
  return best * 2 + (side >= 0 ? 0 : 1);
}

function toLoop(graph: Graph, halves: readonly number[]): PlaneLoop {
  return { pieces: halves.map((h) => ({ source: graph.edges[h >> 1].source, segment: halfSegment(graph, h) })) };
}

/** The face outside a component: the clockwise cycle of its half-edges; null for none. */
function outsideOf(graph: Graph, component: number): number[] | null {
  for (let half = 0; half < graph.edges.length * 2; half++) {
    if (graph.component[tail(graph, half)] !== component) continue;
    const walked = walkFace(graph, half);
    if (walked !== null && loopArea(segmentsOfFace(graph, walked)) < 0) return walked;
  }
  return null;
}

/** Every bounded face of the graph, each once. */
function boundedFaces(graph: Graph): number[][] {
  const visited = new Set<number>();
  const faces: number[][] = [];
  for (let half = 0; half < graph.edges.length * 2; half++) {
    if (visited.has(half)) continue;
    const walked = walkFace(graph, half);
    if (walked === null) continue;
    for (const h of walked) visited.add(h);
    if (loopArea(segmentsOfFace(graph, walked)) > GEOMETRY_TOLERANCE) faces.push(walked);
  }
  return faces;
}

/**
 * The loop around `point` among `sources` (a click inside an enclosed area), with, when `islands`, the loops of the
 * closed shapes inside it as loops of their own; null when the point is in no enclosed area.
 *
 * With `onlyFace`, a point in none still finds the one bounded face the sources make, if they make exactly one: an
 * associative hatch whose whole boundary moved away from its seed (D35).
 */
export function findRegion(sources: readonly PlaneSource[], point: Vec2, islands: boolean, onlyFace = false): PlaneDraft | null {
  const graph = buildGraph(sources);
  const excluded = new Set<number>();
  let outer: number[] | null = null;
  for (;;) {
    const half = nearestHalf(graph, point, excluded);
    if (half === null) break;
    const walked = walkFace(graph, half);
    const segments = walked === null ? null : segmentsOfFace(graph, walked);
    // A face walked with the point on its left, counter-clockwise: the point is inside it; clockwise, it is the
    // outside of a shape the point is not in, or the hole's side of an island.
    if (walked !== null && segments !== null && loopArea(segments) > 0 && insidePolygon(point, loopPolygon(segments))) {
      outer = walked;
      break;
    }
    excluded.add(graph.component[graph.edges[half >> 1].u]);
  }
  if (outer === null && onlyFace) {
    const faces = boundedFaces(graph);
    if (faces.length === 1) outer = faces[0];
  }
  if (outer === null) return null;

  const outerSegments = segmentsOfFace(graph, outer);
  const seed = insidePolygon(point, loopPolygon(outerSegments)) ? point : interiorPoint(outerSegments);
  if (seed === null) return null;
  const loops: PlaneLoop[] = [toLoop(graph, outer)];
  const seeds: Vec2[] = [seed];
  if (islands) {
    const own = graph.component[graph.edges[outer[0] >> 1].u];
    const polygon = loopPolygon(outerSegments);
    const found: { loop: PlaneLoop; segments: Segment[]; area: number; inside: Vec2 }[] = [];
    for (const component of new Set(graph.edges.map((e) => graph.component[e.u]))) {
      if (component === own) continue;
      // The component's outside: its one face walked clockwise.
      const walked = outsideOf(graph, component);
      if (walked === null) continue;
      const left = graph.nodes[graph.edges[walked[0] >> 1].u];
      const segments = segmentsOfFace(graph, walked);
      const area = loopArea(segments);
      const inside = interiorPoint(segments);
      if (area >= 0 || inside === null || !insidePolygon(left, polygon)) continue;
      found.push({ loop: toLoop(graph, walked), segments, area: -area, inside });
    }
    // The largest first; one inside another island is the island's own contents, which stay filled.
    found.sort((a, b) => b.area - a.area);
    const taken: { segments: Segment[] }[] = [];
    for (const island of found) {
      if (taken.some((t) => insidePolygon(island.inside, loopPolygon(t.segments)))) continue;
      taken.push(island);
      loops.push(island.loop);
      seeds.push(island.inside);
    }
  }
  return { loops, seeds };
}
