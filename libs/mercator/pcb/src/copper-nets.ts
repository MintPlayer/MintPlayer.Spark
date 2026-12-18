import { inPolygon, segmentPolygon, segmentSegment } from './generated/connectivity';

// The net of copper that was drawn without one (docs/mercator_command_ui_PRD.md D34, D35). A line, an arc or a fill on a copper layer belongs to the
// net it touches. It is read from the board each time and never stored, so it cannot go stale. Coordinates in mm.

/** A piece of copper: a stroke (a path with a width, one point for a disc) or an area. */
export interface CopperPiece {
  readonly id: number;
  /** 0 for none. */
  readonly net: number;
  /** The copper layers it is on, as a bit mask. */
  readonly layers: number;
  /** x, y pairs. */
  readonly points: readonly number[];
  /** A stroke's width; null for an area. */
  readonly width: number | null;
}

interface Boxed {
  readonly piece: CopperPiece;
  readonly box: readonly [number, number, number, number];
}

function boxed(piece: CopperPiece): Boxed {
  const r = (piece.width ?? 0) / 2;
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 1 < piece.points.length; i += 2) {
    minX = Math.min(minX, piece.points[i]);
    maxX = Math.max(maxX, piece.points[i]);
    minY = Math.min(minY, piece.points[i + 1]);
    maxY = Math.max(maxY, piece.points[i + 1]);
  }
  return { piece, box: [minX - r, minY - r, maxX + r, maxY + r] };
}

/** A stroke's straight runs; a disc is one of no length. */
function runsOf(points: readonly number[]): (readonly [number, number, number, number])[] {
  if (points.length < 4) return [[points[0], points[1], points[0], points[1]]];
  const runs: (readonly [number, number, number, number])[] = [];
  for (let i = 0; i + 3 < points.length; i += 2) runs.push([points[i], points[i + 1], points[i + 2], points[i + 3]]);
  return runs;
}

/** Whether a stroke reaches an area: its runs come within half its width of the edge, or it lies inside. */
const strokeMeetsArea = (stroke: CopperPiece, area: CopperPiece): boolean => {
  const outline = [...area.points];
  return runsOf(stroke.points).some(([ax, ay, bx, by]) => inPolygon(outline, ax, ay) || segmentPolygon(ax, ay, bx, by, outline) <= (stroke.width ?? 0) / 2);
};

function meet(a: Boxed, b: Boxed): boolean {
  if ((a.piece.layers & b.piece.layers) === 0) return false;
  if (a.box[0] > b.box[2] || b.box[0] > a.box[2] || a.box[1] > b.box[3] || b.box[1] > a.box[3]) return false;
  const [p, q] = [a.piece, b.piece];
  if (p.width !== null && q.width !== null) {
    const reach = (p.width + q.width) / 2;
    const others = runsOf(q.points);
    return runsOf(p.points).some(([ax, ay, bx, by]) => others.some(([cx, cy, dx, dy]) => segmentSegment(ax, ay, bx, by, cx, cy, dx, dy) <= reach));
  }
  if (p.width !== null) return strokeMeetsArea(p, q);
  if (q.width !== null) return strokeMeetsArea(q, p);
  // Two areas: an edge of one crosses the other, or one lies inside the other.
  const [first, second] = [[...p.points], [...q.points]];
  if (inPolygon(second, first[0], first[1]) || inPolygon(first, second[0], second[1])) return true;
  return runsOf([...first, first[0], first[1]]).some(([ax, ay, bx, by]) => segmentPolygon(ax, ay, bx, by, second) <= 0);
}

/**
 * The net of each piece without one, by its id, for those that touch exactly one: directly, or through other pieces without a net. What touches two
 * nets gets none: it joins what must stay apart, and the check says so. What touches nothing gets none either.
 */
export function netsByTouch(pieces: readonly CopperPiece[]): Map<number, number> {
  const out = new Map<number, number>();
  if (pieces.every(({ net }) => net !== 0)) return out;
  // From left to right, each piece beside those whose box it still overlaps: a logo of thousands of strokes is not compared with itself.
  const order = pieces.filter(({ points }) => points.length >= 2).map(boxed).sort((a, b) => a.box[0] - b.box[0]);
  const parent = order.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const nets = order.map(() => new Set<number>());
  let beside: number[] = [];
  order.forEach((item, i) => {
    beside = beside.filter((j) => order[j].box[2] >= item.box[0]);
    for (const j of beside) {
      const other = order[j];
      if (item.piece.net !== 0 && other.piece.net !== 0) continue;
      const [a, b] = [root(i), root(j)];
      if (a === b || !meet(item, other)) continue;
      // A piece with a net gives it; it joins nothing, or two of its neighbours would become one.
      if (item.piece.net !== 0) nets[b].add(item.piece.net);
      else if (other.piece.net !== 0) nets[a].add(other.piece.net);
      else {
        parent[a] = b;
        for (const net of nets[a]) nets[b].add(net);
      }
    }
    beside.push(i);
  });
  order.forEach(({ piece }, i) => {
    const found = nets[root(i)];
    if (piece.net === 0 && found.size === 1) out.set(piece.id, [...found][0]);
  });
  return out;
}
