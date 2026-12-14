import { GEOMETRY_TOLERANCE, type PolylineVertex } from '@mintplayer/mercator-core';
import { codedPolyline, parallelLines, type CodedLine, type CodedPoint, type CodeRow } from '@mintplayer/mercator-survey';
import { lineForm, MOST_LINKED_VERTICES, type IndexedLine } from './coded-lines';
import { codeMark, type PointMarks } from './survey-points';

// What "Redraw lines from codes" does (docs/mercator_surveying_PRD.md D17): the lines the codes ask for now, laid beside those
// that were drawn from them before. An import does the same with the points it adds. Nothing here touches the drawing.
//
// - A line whose code stays the same is changed in its place, so it keeps the layer, the colour and the draw order it has.
// - A line a hand has changed is left alone, and one a hand has erased isn't drawn again: the surveyor knew better.

/** A survey point of the drawing, as the lines need it. */
export interface DrawnPoint extends CodedPoint, PointMarks {
  readonly handle: string;
  /** Its height; null or missing is "no height", which a line takes as 0 (docs/mercator_leftovers_PRD.md D32). */
  readonly height?: number | null;
}

/** A line to draw. */
export interface LineToDraw<R extends CodeRow = CodeRow> {
  readonly row: R;
  readonly vertices: readonly PolylineVertex[];
  /** Per vertex its height: that of its point, or for a line beside another one the height of that line there. */
  readonly heights: readonly number[];
  /** Whether it is a 3D polyline: the heights differ and the line has no arc. Otherwise it is flat at `heights[0]`. */
  readonly solid: boolean;
  readonly closed: boolean;
  /** The points under its vertices, by their handles; none for a line beside a measured one. */
  readonly points: readonly string[];
  /** For a line beside a measured one: how far to its right, in metres, and that line: one to draw, or one that stands there. */
  readonly beside: { readonly metres: number; readonly line: LineToDraw<R> | IndexedLine } | null;
}

export interface LinePlan<R extends CodeRow = CodeRow> {
  /** A measured line stands before the lines beside it. */
  readonly add: readonly LineToDraw<R>[];
  readonly change: readonly { readonly line: IndexedLine; readonly to: LineToDraw<R> }[];
  readonly remove: readonly IndexedLine[];
  /** The lines that stand as the codes ask. */
  readonly same: readonly { readonly line: IndexedLine; readonly to: LineToDraw<R> }[];
  /** The lines that don't, and are left alone because a hand changed them. */
  readonly byHand: readonly IndexedLine[];
  /** The lines that were drawn once and that a hand erased. */
  readonly erased: readonly LineToDraw<R>[];
}

export interface LinePlanOptions<R extends CodeRow = CodeRow> {
  /** How many drawing units a metre is. */
  readonly perMetre: number;
  /** Closer than this, in drawing units, is the same place. */
  readonly tolerance: number;
  /** Whether this code drew lines when the drawing was last drawn from its codes: without, no line was erased. */
  readonly drewLines: (row: R) => boolean;
  /** Also what a hand changed or erased. */
  readonly all: boolean;
}

export const isIndexedLine = (line: LineToDraw | IndexedLine): line is IndexedLine => 'handle' in line;

/** Heights closer than this are one height (the same as the kernel's heights, `isLevel`). */
const LEVEL = GEOMETRY_TOLERANCE * 10;

/**
 * Whether a line with these corners is a 3D polyline (D7): its heights differ, and it has no arc, which has one height only.
 * Level heights, or an arc, give a flat one at the first corner's height.
 */
export const isSolidLine = (heights: readonly number[], vertices: readonly PolylineVertex[]): boolean =>
  heights.length > 1 && !heights.every((z) => Math.abs(z - heights[0]) <= LEVEL) && vertices.every(([, , bulge]) => bulge === 0);

/** The heights of a line beside a measured one, corner by corner: by index when it has as many corners, else the measured line's height at the nearest place. */
function besideHeights(vertices: readonly PolylineVertex[], measured: { vertices: readonly PolylineVertex[]; heights: readonly number[]; closed: boolean }): number[] {
  if (vertices.length === measured.vertices.length) return [...measured.heights];
  const count = measured.vertices.length;
  return vertices.map(([x, y]) => {
    let best = measured.heights[0] ?? 0;
    let least = Infinity;
    for (let i = 0; i < (measured.closed ? count : count - 1); i++) {
      const [a, b] = [measured.vertices[i], measured.vertices[(i + 1) % count]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const square = dx * dx + dy * dy;
      const t = square === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / square));
      const reach = Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t));
      if (reach < least) {
        least = reach;
        best = measured.heights[i] + (measured.heights[(i + 1) % count] - measured.heights[i]) * t;
      }
    }
    return best;
  });
}

/** `lines` is what the codes of `points` ask for, and `standing` the coded lines of the drawing. */
export function planLines<P extends DrawnPoint, R extends CodeRow>(points: readonly P[], lines: readonly CodedLine<P, R>[], standing: readonly IndexedLine[], { perMetre, tolerance, drewLines, all }: LinePlanOptions<R>): LinePlan<R> {
  const add: LineToDraw<R>[] = [];
  const change: { line: IndexedLine; to: LineToDraw<R> }[] = [];
  const remove: IndexedLine[] = [];
  const byHand: IndexedLine[] = [];
  const erased: LineToDraw<R>[] = [];
  const same: { line: IndexedLine; to: LineToDraw<R> }[] = [];

  const near = (a: PolylineVertex, x: number, y: number): boolean => Math.abs(a[0] - x) <= tolerance && Math.abs(a[1] - y) <= tolerance;
  const isSame = (line: IndexedLine, to: LineToDraw<R>): boolean =>
    line.closed === to.closed &&
    line.vertices.length === to.vertices.length &&
    line.solid === to.solid &&
    line.vertices.every((vertex, i) => near(vertex, to.vertices[i][0], to.vertices[i][1]) && Math.abs(vertex[2] - to.vertices[i][2]) < 1e-6) &&
    // A 3D line is as high as the points at every corner; a flat one at its first corner's height.
    (to.solid ? line.heights.every((z, i) => Math.abs(z - to.heights[i]) <= tolerance) : Math.abs((line.heights[0] ?? 0) - to.heights[0]) <= tolerance);
  const isByHand = (line: IndexedLine): boolean =>
    line.form !== lineForm(line.vertices, line.closed, line.beside !== null) || (line.beside === null && line.vertices.some((vertex, i) => (line.links[i] === null ? i < MOST_LINKED_VERTICES : !near(vertex, line.links[i][1], line.links[i][2]))));
  /** Puts a line that stands there in order. False when a hand changed it, and what lies beside it stays too. */
  const settle = (line: IndexedLine, to: LineToDraw<R>): boolean => {
    if (isSame(line, to)) same.push({ line, to });
    else if (!all && isByHand(line)) {
      byHand.push(line);
      return false;
    } else change.push({ line, to });
    return true;
  };

  // A measured line and the line its codes ask for now share points. One that was freed from its points is still known by where
  // it lies; a copy without its points lies elsewhere, and is an ordinary line.
  const wanted = lines.filter(({ points }) => points.some(({ x, y }) => Math.hypot(x - points[0].x, y - points[0].y) > tolerance));
  const ofPoint = new Map(wanted.flatMap((line, i) => line.points.map((point) => [point.handle, i] as const)));
  const places = new Places(tolerance);
  wanted.forEach((line, i) => line.points.forEach(({ x, y }) => places.add(x, y, i)));
  const measured = standing.filter((line) => line.beside === null);
  const shared = measured.map((line) => {
    const counts = new Map<number, number>();
    line.vertices.forEach(([x, y], i) => {
      const link = line.links[i];
      const found = link === null ? places.at(x, y) : [ofPoint.get(link[0])];
      for (const at of found) if (at !== undefined) counts.set(at, (counts.get(at) ?? 0) + 1);
    });
    return counts;
  });
  const isSameCode = (line: IndexedLine, i: number): boolean => line.code.toLowerCase() === wanted[i].row.code.toLowerCase();
  const pairs = shared.flatMap((counts, at) => [...counts].filter(([i]) => isSameCode(measured[at], i)).map(([i, count]) => ({ at, i, count })));
  pairs.sort((a, b) => b.count - a.count || a.i - b.i || a.at - b.at);
  const lineOf = new Map<number, IndexedLine>();
  const matched = new Set<number>();
  for (const { at, i } of pairs) {
    if (lineOf.has(i) || matched.has(at)) continue;
    lineOf.set(i, measured[at]);
    matched.add(at);
  }

  const beside = new Map<string, IndexedLine[]>();
  for (const line of standing) if (line.beside !== null) beside.set(line.beside.line, [...(beside.get(line.beside.line) ?? []), line]);
  // The points that were in a line: that one is accounted for, so what they lack now wasn't erased.
  const drawn = new Set(measured.flatMap((line) => line.links.flatMap((link) => (link === null ? [] : [link[0]]))));

  wanted.forEach((line, i) => {
    const { vertices, closed } = codedPolyline(line);
    // A point without a height counts as 0, "no height" (D32).
    const heights = line.points.map((point) => point.height ?? 0);
    const solid = isSolidLine(heights, vertices);
    const to: LineToDraw<R> = { row: line.row, vertices, heights: solid ? heights : heights.map(() => heights[0]), solid, closed, points: line.points.map((point) => point.handle), beside: null };
    const stands = lineOf.get(i);
    const others = stands === undefined ? [] : (beside.get(stands.handle) ?? []);
    if (stands === undefined) {
      const isErased = drewLines(line.row) && line.points.every((point) => point.drawn === codeMark(point.code) && !drawn.has(point.handle));
      if (isErased && !all) {
        erased.push(to);
        return;
      }
      add.push(to);
    } else if (!settle(stands, to)) return;
    const left = new Set(others);
    for (const { metres, polyline } of parallelLines(line, perMetre)) {
      // It takes the heights of the line it follows, corner by corner.
      const alongside = to.solid ? besideHeights(polyline.vertices, { vertices, heights: to.heights, closed }) : polyline.vertices.map(() => to.heights[0]);
      const next: LineToDraw<R> = { row: line.row, vertices: polyline.vertices, heights: alongside, solid: to.solid, closed: polyline.closed, points: [], beside: { metres, line: stands ?? to } };
      const there = [...left].find((other) => Math.abs(other.beside!.metres - metres) < 1e-9);
      if (there === undefined) add.push(next);
      else {
        left.delete(there);
        settle(there, next);
      }
    }
    for (const other of left) if (all || !isByHand(other)) remove.push(other);
  });

  const known = new Set(points.map((point) => point.handle));
  measured.forEach((line, at) => {
    if (matched.has(at)) return;
    // Its points have other codes now, or are in another line. A line whose points are all gone has nothing to do with codes any more.
    if (shared[at].size === 0 && !line.links.some((link) => link !== null && known.has(link[0]))) return;
    if (!all && isByHand(line)) byHand.push(line);
    else remove.push(line, ...(beside.get(line.handle) ?? []).filter((other) => all || !isByHand(other)));
  });
  return { add, change, remove, same, byHand, erased };
}

/** Which lines have a corner at a place. */
class Places {
  private readonly cells = new Map<string, { x: number; y: number; i: number }[]>();

  constructor(private readonly tolerance: number) {}

  add(x: number, y: number, i: number): void {
    const key = this.key(this.cell(x), this.cell(y));
    const cell = this.cells.get(key);
    if (cell === undefined) this.cells.set(key, [{ x, y, i }]);
    else cell.push({ x, y, i });
  }

  at(x: number, y: number): Set<number> {
    const found = new Set<number>();
    for (const dx of [-1, 0, 1]) {
      for (const dy of [-1, 0, 1]) {
        for (const place of this.cells.get(this.key(this.cell(x) + dx, this.cell(y) + dy)) ?? []) {
          if (Math.abs(place.x - x) <= this.tolerance && Math.abs(place.y - y) <= this.tolerance) found.add(place.i);
        }
      }
    }
    return found;
  }

  private readonly cell = (value: number): number => Math.floor(value / this.tolerance);
  private readonly key = (x: number, y: number): string => `${x}/${y}`;
}
