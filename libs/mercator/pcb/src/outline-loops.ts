// The board's edge from whatever is drawn on the outline layer (docs/mercator_command_ui_PRD.md D36, D37): lines, arcs, circles and polylines that
// meet end to end make closed loops. What does not close says where. Coordinates in mm, arcs already as chords.

/** One shape of the outline layer, from end to end. */
export interface OutlinePath {
  /** x, y pairs; a closed path does not repeat its first point. */
  readonly points: readonly number[];
  readonly closed: boolean;
}

/** A closed loop: an edge or a cut-out. */
export interface OutlineLoop {
  /** x, y pairs, without the first point again at the end. */
  readonly points: number[];
  /** The paths it is made of, by their place in the input. */
  readonly paths: number[];
}

export interface OutlineLoops {
  readonly loops: OutlineLoop[];
  /** Where the outline is open: an end that meets no other, as x, y. */
  readonly openEnds: (readonly [number, number])[];
}

/** How far apart two ends may lie and still meet, in mm: a hundredth, which no board house can mill. */
export const OUTLINE_TOLERANCE = 0.01;
/** A loop with less area than this, in mm², encloses nothing: two lines over each other. */
const NOTHING = 1e-6;

interface Edge {
  readonly path: number;
  readonly from: number;
  readonly to: number;
  readonly points: readonly number[];
}

/** Numbers the ends so that ends within the tolerance of each other share a number. */
class Ends {
  private readonly cells = new Map<string, number[]>();
  readonly at: (readonly [number, number])[] = [];

  constructor(private readonly tolerance: number) {}

  numberOf(x: number, y: number): number {
    const [cx, cy] = [Math.floor(x / this.tolerance), Math.floor(y / this.tolerance)];
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cy - 1; j <= cy + 1; j++) {
        for (const end of this.cells.get(`${i}:${j}`) ?? []) if (Math.hypot(this.at[end][0] - x, this.at[end][1] - y) <= this.tolerance) return end;
      }
    }
    const end = this.at.push([x, y]) - 1;
    const key = `${cx}:${cy}`;
    this.cells.set(key, [...(this.cells.get(key) ?? []), end]);
    return end;
  }
}

/** The area a loop encloses, in mm². */
function areaOf(points: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const j = (i + 2) % points.length;
    sum += points[i] * points[j + 1] - points[j] * points[i + 1];
  }
  return Math.abs(sum / 2);
}

const reversed = (points: readonly number[]): number[] => {
  const out: number[] = [];
  for (let i = points.length - 2; i >= 0; i -= 2) out.push(points[i], points[i + 1]);
  return out;
};

/** The closed loops the paths make, and the ends that meet nothing. */
export function outlineLoops(paths: readonly OutlinePath[], tolerance = OUTLINE_TOLERANCE): OutlineLoops {
  const loops: OutlineLoop[] = [];
  const ends = new Ends(tolerance);
  let edges: Edge[] = [];
  const straight = new Set<string>();
  paths.forEach(({ points, closed }, path) => {
    if (points.length < 4) return;
    const last = points.length - 2;
    const from = ends.numberOf(points[0], points[1]);
    const to = ends.numberOf(points[last], points[last + 1]);
    if (closed || from === to) {
      const ring = from === to && !closed ? points.slice(0, last) : [...points];
      if (areaOf(ring) > NOTHING) loops.push({ points: ring, paths: [path] });
      return;
    }
    // The same straight line drawn twice is one line.
    if (points.length === 4) {
      const key = `${Math.min(from, to)}:${Math.max(from, to)}`;
      if (straight.has(key)) return;
      straight.add(key);
    }
    edges.push({ path, from, to, points });
  });

  // What hangs from an end that meets nothing is in no loop: it goes, and then what hung from that.
  const openEnds: (readonly [number, number])[] = [];
  for (let first = true; ; first = false) {
    const meets = new Map<number, number>();
    for (const { from, to } of edges) for (const end of [from, to]) meets.set(end, (meets.get(end) ?? 0) + 1);
    const loose = new Set([...meets].filter(([, count]) => count === 1).map(([end]) => end));
    if (first) for (const end of loose) openEnds.push(ends.at[end]);
    if (loose.size === 0) break;
    edges = edges.filter(({ from, to }) => !loose.has(from) && !loose.has(to));
  }

  // Each end that is left meets two or more: following them comes back to where the walk has been, and that stretch is a loop.
  const unused = new Set(edges);
  const at = new Map<number, Edge[]>();
  for (const edge of edges) for (const end of [edge.from, edge.to]) at.set(end, [...(at.get(end) ?? []), edge]);
  const leaving = (end: number): Edge | undefined => at.get(end)?.find((edge) => unused.has(edge));
  for (const start of edges) {
    if (!unused.has(start)) continue;
    const walk: { readonly edge: Edge; readonly from: number; readonly to: number }[] = [];
    let end = start.from;
    for (let next: Edge | undefined = start; next !== undefined; next = leaving(end)) {
      unused.delete(next);
      const step = next.from === end ? { edge: next, from: next.from, to: next.to } : { edge: next, from: next.to, to: next.from };
      walk.push(step);
      end = step.to;
      const back = walk.findIndex(({ from }) => from === end);
      if (back < 0) continue;
      const loop = walk.splice(back);
      const points = loop.flatMap(({ edge, from }) => (edge.from === from ? edge.points : reversed(edge.points)).slice(0, -2));
      if (areaOf(points) > NOTHING) loops.push({ points, paths: loop.map(({ edge }) => edge.path) });
    }
    // A line across a loop already taken: it closes nothing of its own.
    if (walk.length > 0) openEnds.push(ends.at[walk[0].from], ends.at[end]);
  }
  return { loops, openEnds };
}
