import { arcOf, type Segment } from './curves';

/** An axis-aligned box: `[minX, minY, maxX, maxY]`. */
export type Box = readonly [number, number, number, number];

/** The box around a segment; an arc's box includes the quadrant extremes its sweep passes. */
export function segmentBox(s: Segment): Box {
  let minX = Math.min(s.a[0], s.b[0]);
  let minY = Math.min(s.a[1], s.b[1]);
  let maxX = Math.max(s.a[0], s.b[0]);
  let maxY = Math.max(s.a[1], s.b[1]);
  const arc = arcOf(s);
  if (arc) {
    const from = Math.min(arc.startAngle, arc.startAngle + arc.sweep);
    const to = Math.max(arc.startAngle, arc.startAngle + arc.sweep);
    // The extremes lie at multiples of a quarter turn.
    for (let k = Math.ceil(from / (Math.PI / 2)); k * (Math.PI / 2) <= to; k++) {
      const angle = (k * Math.PI) / 2;
      const x = arc.center[0] + arc.radius * Math.cos(angle);
      const y = arc.center[1] + arc.radius * Math.sin(angle);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return [minX, minY, maxX, maxY];
}

/**
 * A uniform grid over a set of boxes, for "which boxes touch this one" and "which pairs of boxes touch". The cell is
 * the boxes' mean size, so a survey contour (many small, similar segments) puts a handful in each cell, and a box
 * that is long is only registered in the cells it crosses. Chosen over a tree because the offset's segments are of
 * one scale, and the grid is built in one linear pass (the timings are in `box-index.test.ts`).
 */
export class BoxGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly minX: number;
  private readonly minY: number;
  private readonly size: number;

  /** `margin` grows every box on all sides, so boxes within `margin` of each other count as touching. */
  constructor(
    private readonly boxes: readonly Box[],
    private readonly margin = 0,
  ) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let total = 0;
    for (const b of boxes) {
      minX = Math.min(minX, b[0] - margin);
      minY = Math.min(minY, b[1] - margin);
      maxX = Math.max(maxX, b[2] + margin);
      maxY = Math.max(maxY, b[3] + margin);
      total += Math.max(b[2] - b[0], b[3] - b[1]) + 2 * margin;
    }
    this.minX = boxes.length > 0 ? minX : 0;
    this.minY = boxes.length > 0 ? minY : 0;
    const span = boxes.length > 0 ? Math.max(maxX - minX, maxY - minY) : 0;
    // At most 2^20 cells along an axis, so a cell key stays exact in a double.
    this.size = Math.max(boxes.length > 0 ? total / boxes.length : 1, span / 1_048_576, 1e-9);
    boxes.forEach((b, i) => {
      const [x0, y0, x1, y1] = this.cellsOf(b);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const key = x * 2_097_152 + y;
          const list = this.cells.get(key);
          if (list) list.push(i);
          else this.cells.set(key, [i]);
        }
      }
    });
  }

  /** The indices of the boxes that touch `box` (grown by the margin like the others), in no particular order. */
  query(box: Box, visit: (index: number) => void): void {
    const [x0, y0, x1, y1] = this.cellsOf(box);
    const seen = new Set<number>();
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const list = this.cells.get(x * 2_097_152 + y);
        if (!list) continue;
        for (const i of list) {
          if (seen.has(i) || !this.touch(this.boxes[i], box)) continue;
          seen.add(i);
          visit(i);
        }
      }
    }
  }

  /**
   * Every pair `i < j` of boxes that touch, once. A pair shares many cells; it is reported in the one that holds the
   * lower-left corner of the overlap, so nothing is remembered between cells.
   */
  pairs(visit: (i: number, j: number) => void): void {
    for (const [key, list] of this.cells) {
      const cx = Math.floor(key / 2_097_152);
      const cy = key - cx * 2_097_152;
      for (let p = 0; p < list.length; p++) {
        const a = this.boxes[list[p]];
        for (let q = p + 1; q < list.length; q++) {
          const b = this.boxes[list[q]];
          if (!this.touch(a, b)) continue;
          const rx = Math.max(a[0], b[0]) - this.margin;
          const ry = Math.max(a[1], b[1]) - this.margin;
          if (Math.floor((rx - this.minX) / this.size) !== cx || Math.floor((ry - this.minY) / this.size) !== cy) continue;
          const i = list[p];
          const j = list[q];
          if (i < j) visit(i, j);
          else visit(j, i);
        }
      }
    }
  }

  private touch(a: Box, b: Box): boolean {
    const m = 2 * this.margin;
    return a[0] <= b[2] + m && b[0] <= a[2] + m && a[1] <= b[3] + m && b[1] <= a[3] + m;
  }

  private cellsOf(b: Box): [number, number, number, number] {
    const at = (v: number, origin: number) => Math.floor((v - origin) / this.size);
    return [
      Math.max(0, at(b[0] - this.margin, this.minX)),
      Math.max(0, at(b[1] - this.margin, this.minY)),
      Math.max(0, at(b[2] + this.margin, this.minX)),
      Math.max(0, at(b[3] + this.margin, this.minY)),
    ];
  }
}
