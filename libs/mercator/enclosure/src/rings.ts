import { EndType, inflatePaths, JoinType, makePath } from 'clipper2-ts';

// Closed outlines in the plane, as x, y pairs in mm: what the case is made from.

export type Ring = readonly number[];
/** Left, bottom, right, top. */
export type Box2 = readonly [number, number, number, number];
export type Point2 = readonly [number, number];

const GRID = 1e4;
/** How far a rounded corner may be from a true arc. */
const ARC = 0.01;

export function areaOf(ring: Ring): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return sum / 2;
}

/** The ring counter-clockwise: its inside is to the left of each edge. */
export function counterClockwise(ring: Ring): Ring {
  if (areaOf(ring) >= 0) return ring;
  const turned: number[] = [];
  for (let i = ring.length - 2; i >= 0; i -= 2) turned.push(ring[i], ring[i + 1]);
  return turned;
}

export function boxOf(rings: Iterable<Ring>): Box2 | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      x0 = Math.min(x0, ring[i]);
      x1 = Math.max(x1, ring[i]);
      y0 = Math.min(y0, ring[i + 1]);
      y1 = Math.max(y1, ring[i + 1]);
    }
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

/**
 * The outline moved out (or in, when negative) by a distance, its largest piece when it falls apart; null when nothing is left. Out, the corners are
 * round; in, a corner stays a corner.
 */
export function offset(ring: Ring, by: number): Ring | null {
  if (by === 0) return counterClockwise(ring);
  const path = makePath(counterClockwise(ring).map((value) => Math.round(value * GRID)));
  const moved = inflatePaths([path], by * GRID, by > 0 ? JoinType.Round : JoinType.Miter, EndType.Polygon, 2, ARC * GRID);
  let best: Ring | null = null;
  for (const piece of moved) {
    const points = piece.flatMap((point) => [point.x / GRID, point.y / GRID]);
    if (points.length >= 6 && (best === null || Math.abs(areaOf(points)) > Math.abs(areaOf(best)))) best = points;
  }
  return best === null ? null : counterClockwise(best);
}

/** A box with rounded corners, counter-clockwise. */
export function roundedBox([x0, y0, x1, y1]: Box2, radius: number, steps = 12): Ring {
  const r = Math.max(0, Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2));
  if (r === 0) return [x0, y0, x1, y0, x1, y1, x0, y1];
  const corners: readonly (readonly [number, number, number])[] = [
    [x1 - r, y0 + r, -90],
    [x1 - r, y1 - r, 0],
    [x0 + r, y1 - r, 90],
    [x0 + r, y0 + r, 180],
  ];
  return corners.flatMap(([x, y, from]) =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const angle = ((from + (90 * i) / steps) * Math.PI) / 180;
      return [x + r * Math.cos(angle), y + r * Math.sin(angle)];
    }).flat(),
  );
}

export const circle = (x: number, y: number, radius: number, steps = 48): Ring =>
  Array.from({ length: steps }, (_, i) => [x + radius * Math.cos((2 * Math.PI * i) / steps), y + radius * Math.sin((2 * Math.PI * i) / steps)]).flat();

export function holds(ring: Ring, x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if (ring[i + 1] > y !== ring[j + 1] > y && x < ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) odd = !odd;
  }
  return odd;
}

/** An edge of a ring that runs counter-clockwise: from where to where, its direction, and the direction out of the ring. */
export interface Edge {
  readonly from: Point2;
  readonly to: Point2;
  readonly along: Point2;
  readonly out: Point2;
  readonly length: number;
}

export function edgesOf(ring: Ring): Edge[] {
  const edges: Edge[] = [];
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const [dx, dy] = [ring[j] - ring[i], ring[j + 1] - ring[i + 1]];
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    edges.push({ from: [ring[i], ring[i + 1]], to: [ring[j], ring[j + 1]], along: [dx / length, dy / length], out: [dy / length, 0 - dx / length], length });
  }
  return edges;
}

/** How far a point is from an edge, and how far along it the nearest point is. */
export function fromEdge({ from, along, length }: Edge, [x, y]: Point2): { readonly distance: number; readonly at: number } {
  const at = Math.max(0, Math.min(length, (x - from[0]) * along[0] + (y - from[1]) * along[1]));
  return { distance: Math.hypot(x - from[0] - along[0] * at, y - from[1] - along[1] * at), at };
}

/** How far a point is from a ring's area: 0 inside it. */
export function distanceTo(ring: Ring, x: number, y: number): number {
  if (holds(ring, x, y)) return 0;
  return edgesOf(ring).reduce((least, edge) => Math.min(least, fromEdge(edge, [x, y]).distance), Infinity);
}

/** The points of a ring. */
export const pointsOf = (ring: Ring): Point2[] => Array.from({ length: ring.length / 2 }, (_, i) => [ring[2 * i], ring[2 * i + 1]] as const);

/** How an outline lies to an edge: how far it stays inside it (negative: it goes over it), and from where to where it is along it. */
export interface Facing {
  readonly edge: Edge;
  readonly gap: number;
  readonly low: number;
  readonly high: number;
}

export function facing(edge: Edge, ring: Ring): Facing {
  let [low, high, reach] = [Infinity, -Infinity, -Infinity];
  for (const [x, y] of pointsOf(ring)) {
    const [dx, dy] = [x - edge.from[0], y - edge.from[1]];
    const along = dx * edge.along[0] + dy * edge.along[1];
    low = Math.min(low, along);
    high = Math.max(high, along);
    reach = Math.max(reach, dx * edge.out[0] + dy * edge.out[1]);
  }
  return { edge, gap: -reach, low, high };
}

/** The edges that an outline stands in front of, its middle between their ends: the nearest first, and of two as near the one its long side faces. */
export function facedEdges(edges: readonly Edge[], ring: Ring): Facing[] {
  return edges
    .map((edge) => facing(edge, ring))
    .filter(({ edge, low, high }) => low + high >= 0 && (low + high) / 2 <= edge.length)
    .sort((a, b) => (Math.abs(a.gap - b.gap) > 0.3 ? a.gap - b.gap : b.high - b.low - (a.high - a.low)));
}

/** The smallest convex outline round the points, counter-clockwise. */
export function hull(points: readonly Point2[]): Ring {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted.flat();
  const half = (from: readonly Point2[]): Point2[] => {
    const chain: Point2[] = [];
    for (const point of from) {
      while (chain.length >= 2) {
        const [a, b] = [chain[chain.length - 2], chain[chain.length - 1]];
        if ((b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]) > 1e-12) break;
        chain.pop();
      }
      chain.push(point);
    }
    chain.pop();
    return chain;
  };
  return [...half(sorted), ...half(sorted.reverse())].flat();
}
