import { angleOf, angleOnArc, sub, type Vec2 } from '@mintplayer/mercator-core';
import type { Box, Primitive } from './primitives';
import { segmentCircle, segmentTouchesRect } from './selection';

// The lasso's geometry (docs/mercator_lasso_select_PRD.md, D14, D15): what a freehand loop holds, from the snaps'
// primitives.

/** How an index item's box stands to a loop: wholly inside it, apart from it, or where an edge of it runs. */
export type BoxState = 'in' | 'out' | 'straddle';

/** The loop's grid is at most this many cells a side. */
const MAX_GRID = 64;

/**
 * A freehand loop, closed from its last point to its first, which holds a point by the nonzero winding rule (D14): a
 * loop that overshoots its start encloses a sliver twice and keeps it, and a figure eight's lobes are both in. (The even-odd
 * `insideWindow` of STRETCH would leave the sliver out.)
 *
 * An arc is tested exactly (D15), against each edge by the line-circle intersection and by its start point: it costs
 * the same as a segment's test, so chords at the display tolerance would only add error.
 *
 * The loop's box is cut into a grid, each cell with the edges that touch it. A test then meets only the edges near it,
 * and a point in a cell no edge touches takes the cell's winding, which is found once: S1 measured 1,000 vertices at
 * 1.0 to 2.6 s without the grid.
 */
export class Loop {
  /** The loop's own box. */
  readonly box: Box;
  // The edges in doubles: ax, ay, bx, by, from each point to the next, the last to the first.
  private readonly edges: Float64Array;
  private readonly count: number;
  private readonly side: number;
  private readonly cellW: number;
  private readonly cellH: number;
  // The edges that touch each grid cell, as a run in `cellEdges` from `cellStart[cell]` to `cellStart[cell + 1]`.
  private readonly cellStart: Int32Array;
  private readonly cellEdges: Int32Array;  // The winding of a cell no edge touches: 0 not yet known, 1 out, 2 in.
  private readonly cellState: Int8Array;

  constructor(readonly points: readonly Vec2[]) {
    this.count = points.length;
    this.edges = new Float64Array(this.count * 4);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < this.count; i++) {
      const a = points[i];
      const b = points[(i + 1) % this.count];
      this.edges.set([a[0], a[1], b[0], b[1]], i * 4);
      minX = Math.min(minX, a[0]);
      minY = Math.min(minY, a[1]);
      maxX = Math.max(maxX, a[0]);
      maxY = Math.max(maxY, a[1]);
    }
    this.box = [minX, minY, maxX, maxY];
    this.side = Math.max(1, Math.min(MAX_GRID, Math.ceil(Math.sqrt(this.count)) * 2));
    this.cellW = (maxX - minX) / this.side || 1;
    this.cellH = (maxY - minY) / this.side || 1;
    this.cellState = new Int8Array(this.side * this.side);
    // Two passes over the edges' cells: count each cell's edges, then fill the runs.
    this.cellStart = new Int32Array(this.side * this.side + 1);
    for (let i = 0; i < this.count; i++) this.eachCell(i, (cell) => this.cellStart[cell + 1]++);
    for (let c = 0; c < this.side * this.side; c++) this.cellStart[c + 1] += this.cellStart[c];
    this.cellEdges = new Int32Array(this.cellStart[this.side * this.side]);
    const next = this.cellStart.slice(0, -1);
    for (let i = 0; i < this.count; i++) this.eachCell(i, (cell) => (this.cellEdges[next[cell]++] = i));
  }

  /** Each grid cell an edge's box covers. */
  private eachCell(edge: number, visit: (cell: number) => void): void {
    const e = edge * 4;
    const range = this.cells(
      Math.min(this.edges[e], this.edges[e + 2]),
      Math.min(this.edges[e + 1], this.edges[e + 3]),
      Math.max(this.edges[e], this.edges[e + 2]),
      Math.max(this.edges[e + 1], this.edges[e + 3]),
    );
    if (range === null) return;
    for (let row = range[2]; row <= range[3]; row++) {
      for (let col = range[0]; col <= range[1]; col++) visit(row * this.side + col);
    }
  }

  /** Whether the loop encloses anything: it takes three points. */
  get closed(): boolean {
    return this.count >= 3;
  }

  /** The grid cells a box covers, as first and last column and row; null where the box is apart from the loop's. */
  private cells(minX: number, minY: number, maxX: number, maxY: number): [number, number, number, number] | null {
    if (maxX < this.box[0] || minX > this.box[2] || maxY < this.box[1] || minY > this.box[3]) return null;
    const last = this.side - 1;
    return [
      Math.min(last, Math.max(0, Math.floor((minX - this.box[0]) / this.cellW))),
      Math.min(last, Math.max(0, Math.floor((maxX - this.box[0]) / this.cellW))),
      Math.min(last, Math.max(0, Math.floor((minY - this.box[1]) / this.cellH))),
      Math.min(last, Math.max(0, Math.floor((maxY - this.box[1]) / this.cellH))),
    ];
  }

  /** How many times the loop winds round a point: counter-clockwise counts up, clockwise down. */
  winding(p: Vec2): number {
    const e = this.edges;
    let wn = 0;
    for (let i = 0; i < this.count * 4; i += 4) {
      const ay = e[i + 1];
      const by = e[i + 3];
      if (ay <= p[1] ? by > p[1] : by <= p[1]) {
        const side = (e[i + 2] - e[i]) * (p[1] - ay) - (p[0] - e[i]) * (by - ay);
        if (ay <= p[1] ? side > 0 : side < 0) wn += ay <= p[1] ? 1 : -1;
      }
    }
    return wn;
  }

  /** Whether a point is inside: wound round at least once. */
  contains(p: Vec2): boolean {
    const range = this.cells(p[0], p[1], p[0], p[1]);
    if (range === null || p[0] < this.box[0] || p[0] > this.box[2] || p[1] < this.box[1] || p[1] > this.box[3]) return false;
    const cell = range[2] * this.side + range[0];
    if (this.cellStart[cell] !== this.cellStart[cell + 1]) return this.winding(p) !== 0;
    // No edge touches the cell, so every point in it is wound alike.
    if (this.cellState[cell] === 0) {
      const centre: Vec2 = [this.box[0] + (range[0] + 0.5) * this.cellW, this.box[1] + (range[2] + 0.5) * this.cellH];
      this.cellState[cell] = this.winding(centre) !== 0 ? 2 : 1;
    }
    return this.cellState[cell] === 2;
  }

  /**
   * Where a box stands to the loop. Apart or inside when no edge touches it, by one of its corners; where an edge runs
   * through it, or the loop lies in it, the primitives decide.
   */
  boxState(box: Box | Float64Array, at = 0): BoxState {
    const w: Box = [box[at], box[at + 1], box[at + 2], box[at + 3]];
    const range = this.cells(w[0], w[1], w[2], w[3]);
    if (range === null) return 'out';
    const e = this.edges;
    for (let row = range[2]; row <= range[3]; row++) {
      for (let col = range[0]; col <= range[1]; col++) {
        const cell = row * this.side + col;
        for (let k = this.cellStart[cell]; k < this.cellStart[cell + 1]; k++) {
          const i = this.cellEdges[k] * 4;
          if (Math.max(e[i], e[i + 2]) < w[0] || Math.min(e[i], e[i + 2]) > w[2]) continue;
          if (Math.max(e[i + 1], e[i + 3]) < w[1] || Math.min(e[i + 1], e[i + 3]) > w[3]) continue;
          if (segmentTouchesRect([e[i], e[i + 1]], [e[i + 2], e[i + 3]], w)) return 'straddle';
        }
      }
    }
    return this.contains([w[0], w[1]]) ? 'in' : 'out';
  }

  /** Whether a primitive lies wholly inside: its start is, and it crosses no edge. */
  holds(p: Primitive): boolean {
    return this.contains(start(p)) && !this.crosses(p);
  }

  /** Whether any part of a primitive is inside, or it crosses an edge: a crossing selection takes it. */
  touches(p: Primitive): boolean {
    return this.contains(start(p)) || this.crosses(p);
  }

  /** Whether a segment or an arc meets an edge; a point meets none. */
  private crosses(p: Primitive): boolean {
    if (p.k === 'point') return false;
    const e = this.edges;
    const minX = p.k === 'segment' ? Math.min(p.a[0], p.b[0]) : p.c[0] - p.r;
    const maxX = p.k === 'segment' ? Math.max(p.a[0], p.b[0]) : p.c[0] + p.r;
    const minY = p.k === 'segment' ? Math.min(p.a[1], p.b[1]) : p.c[1] - p.r;
    const maxY = p.k === 'segment' ? Math.max(p.a[1], p.b[1]) : p.c[1] + p.r;
    const range = this.cells(minX, minY, maxX, maxY);
    if (range === null) return false;
    for (let row = range[2]; row <= range[3]; row++) {
      for (let col = range[0]; col <= range[1]; col++) {
        const cell = row * this.side + col;
        for (let k = this.cellStart[cell]; k < this.cellStart[cell + 1]; k++) {
          const i = this.cellEdges[k] * 4;
          if (Math.max(e[i], e[i + 2]) < minX || Math.min(e[i], e[i + 2]) > maxX) continue;
          if (Math.max(e[i + 1], e[i + 3]) < minY || Math.min(e[i + 1], e[i + 3]) > maxY) continue;
          const a: Vec2 = [e[i], e[i + 1]];
          const b: Vec2 = [e[i + 2], e[i + 3]];
          if (p.k === 'segment') {
            if (segmentsMeet(a, b, p.a, p.b)) return true;
          } else {
            for (const hit of segmentCircle(a, b, p.c, p.r)) {
              if (p.full || angleOnArc(angleOf(sub(hit, p.c)), p.start, p.end)) return true;
            }
          }
        }
      }
    }
    return false;
  }
}

/** A point of the primitive: its start, or a point of the circle. Where nothing crosses an edge, one point decides. */
function start(p: Primitive): Vec2 {
  if (p.k === 'point') return p.p;
  if (p.k === 'segment') return p.a;
  return p.full ? [p.c[0] + p.r, p.c[1]] : [p.c[0] + p.r * Math.cos(p.start), p.c[1] + p.r * Math.sin(p.start)];
}

const cross = (o: Vec2, a: Vec2, b: Vec2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Whether two segments meet, a touch included. */
function segmentsMeet(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Vec2, q: Vec2, r: Vec2) =>
    Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
  return (d1 === 0 && on(a, b, c)) || (d2 === 0 && on(a, b, d)) || (d3 === 0 && on(c, d, a)) || (d4 === 0 && on(c, d, b));
}
