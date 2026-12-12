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

/** Cells along an axis at most (2^20), so a cell coordinate fits an Int32 and the grid never holds absurdly many. */
const MAX_CELLS = 1_048_576;

/**
 * A uniform grid over a set of boxes, for "which boxes touch this one" and "which pairs of boxes touch". The cell is
 * twice the boxes' mean size, so a survey contour (many small, similar segments) puts a handful in each cell, and a
 * box that is long is only registered in the cells it crosses. Chosen over a tree because the offset's segments are of
 * one scale, and the grid is built in linear passes (the timings are in `box-index.test.ts`).
 *
 * The grid is sparse (a contour fills a ring of a square that would hold 10⁹ cells), so its cells are a hash table,
 * open addressing over typed arrays. Each cell's boxes are one contiguous run of `cellBoxes`, in ascending order
 * (laid out by counting), and the boxes' coordinates are one `Float64Array`. Nothing is allocated per cell or per
 * query: at 10⁵ boxes a `Map` of arrays and a `Set` per query were most of the offset's time (PRD §5.47).
 */
export class BoxGrid {
  private readonly minX: number;
  private readonly minY: number;
  private readonly size: number;
  /** Box `i` is `coords[4i … 4i + 3]`: minX, minY, maxX, maxY. */
  private readonly coords: Float64Array;
  /** A slot's cell (`slotX` -1 when the slot is empty) and its run of `cellBoxes`: from `start`, `count` long. */
  private readonly slotX: Int32Array;
  private readonly slotY: Int32Array;
  private readonly start: Int32Array;
  private readonly count: Int32Array;
  private readonly mask: number;
  private readonly cellBoxes: Int32Array;
  /** The query that last visited each box, so a box in several cells is visited once. */
  private readonly visited: Int32Array;
  private stamp = 0;

  /** `margin` grows every box on all sides, so boxes within `margin` of each other count as touching. */
  constructor(
    boxes: readonly Box[],
    private readonly margin = 0,
  ) {
    const n = boxes.length;
    const coords = new Float64Array(4 * n);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const b = boxes[i];
      coords[4 * i] = b[0];
      coords[4 * i + 1] = b[1];
      coords[4 * i + 2] = b[2];
      coords[4 * i + 3] = b[3];
      minX = Math.min(minX, b[0] - margin);
      minY = Math.min(minY, b[1] - margin);
      maxX = Math.max(maxX, b[2] + margin);
      maxY = Math.max(maxY, b[3] + margin);
      total += Math.max(b[2] - b[0], b[3] - b[1]) + 2 * margin;
    }
    this.coords = coords;
    this.minX = n > 0 ? minX : 0;
    this.minY = n > 0 ? minY : 0;
    const span = n > 0 ? Math.max(maxX - minX, maxY - minY) : 0;
    // Twice the mean, so a box of the mean size falls in one to four cells, not up to nine: the offset's round joins are
    // microscopic beside its segments and halve the mean (measured at 10⁵ vertices: 1.58 s at once the mean, 1.21 s at
    // twice, 1.18 s at three times; PRD §5.47).
    this.size = Math.max(n > 0 ? (2 * total) / n : 1, span / MAX_CELLS, 1e-9);

    let entries = 0;
    for (let i = 0; i < n; i++) {
      const columns = this.cell(coords[4 * i + 2] + margin, this.minX) - this.cell(coords[4 * i] - margin, this.minX) + 1;
      const rows = this.cell(coords[4 * i + 3] + margin, this.minY) - this.cell(coords[4 * i + 1] - margin, this.minY) + 1;
      entries += columns * rows;
    }
    // At least the entries: each entry opens at most one cell, and a cell holds several, so the table stays well under
    // half full and a probe meets an empty slot soon.
    let slots = 16;
    while (slots < entries) slots *= 2;
    this.mask = slots - 1;
    this.slotX = new Int32Array(slots).fill(-1);
    this.slotY = new Int32Array(slots);
    this.start = new Int32Array(slots);
    this.count = new Int32Array(slots);
    this.visited = new Int32Array(n);

    // Each entry's slot and box, counted per slot; then each slot's run starts after the runs of the slots before it.
    const entrySlot = new Int32Array(entries);
    const entryBox = new Int32Array(entries);
    let entry = 0;
    for (let i = 0; i < n; i++) {
      const x0 = this.cell(coords[4 * i] - margin, this.minX);
      const x1 = this.cell(coords[4 * i + 2] + margin, this.minX);
      const y0 = this.cell(coords[4 * i + 1] - margin, this.minY);
      const y1 = this.cell(coords[4 * i + 3] + margin, this.minY);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          let slot = this.hash(x, y);
          while (this.slotX[slot] !== -1 && (this.slotX[slot] !== x || this.slotY[slot] !== y)) slot = (slot + 1) & this.mask;
          if (this.slotX[slot] === -1) {
            this.slotX[slot] = x;
            this.slotY[slot] = y;
          }
          this.count[slot]++;
          entrySlot[entry] = slot;
          entryBox[entry++] = i;
        }
      }
    }
    let at = 0;
    for (let slot = 0; slot < slots; slot++) {
      this.start[slot] = at;
      at += this.count[slot];
    }
    // The entries were made box by box, so each run fills in ascending box order.
    const cursor = this.start.slice();
    this.cellBoxes = new Int32Array(entries);
    for (let e = 0; e < entries; e++) this.cellBoxes[cursor[entrySlot[e]]++] = entryBox[e];
  }

  /** The indices of the boxes that touch `box` (grown by the margin like the others), in no particular order. */
  query(box: Box, visit: (index: number) => void): void {
    if (this.stamp === 0x7fffffff) {
      this.visited.fill(0);
      this.stamp = 0;
    }
    const stamp = ++this.stamp;
    const m = 2 * this.margin;
    const x0 = this.cell(box[0] - this.margin, this.minX);
    const x1 = this.cell(box[2] + this.margin, this.minX);
    const y0 = this.cell(box[1] - this.margin, this.minY);
    const y1 = this.cell(box[3] + this.margin, this.minY);
    const c = this.coords;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const slot = this.find(x, y);
        if (slot < 0) continue;
        const end = this.start[slot] + this.count[slot];
        for (let e = this.start[slot]; e < end; e++) {
          const i = this.cellBoxes[e];
          if (this.visited[i] === stamp) continue;
          const k = 4 * i;
          if (!(c[k] <= box[2] + m && box[0] <= c[k + 2] + m && c[k + 1] <= box[3] + m && box[1] <= c[k + 3] + m)) continue;
          this.visited[i] = stamp;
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
    const c = this.coords;
    const m = 2 * this.margin;
    for (let slot = 0; slot <= this.mask; slot++) {
      const cx = this.slotX[slot];
      if (cx === -1) continue;
      const cy = this.slotY[slot];
      const end = this.start[slot] + this.count[slot];
      for (let p = this.start[slot]; p < end; p++) {
        const i = this.cellBoxes[p];
        const a = 4 * i;
        for (let q = p + 1; q < end; q++) {
          const j = this.cellBoxes[q];
          const b = 4 * j;
          if (!(c[a] <= c[b + 2] + m && c[b] <= c[a + 2] + m && c[a + 1] <= c[b + 3] + m && c[b + 1] <= c[a + 3] + m)) continue;
          if (this.cell(Math.max(c[a], c[b]) - this.margin, this.minX) !== cx) continue;
          if (this.cell(Math.max(c[a + 1], c[b + 1]) - this.margin, this.minY) !== cy) continue;
          // A run is in ascending box order, so i < j.
          visit(i, j);
        }
      }
    }
  }

  /** The cell coordinate of `v` along an axis that starts at `origin`, within 0 … MAX_CELLS. */
  private cell(v: number, origin: number): number {
    return Math.min(MAX_CELLS, Math.max(0, Math.floor((v - origin) / this.size)));
  }

  private hash(x: number, y: number): number {
    return (Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77)) & this.mask;
  }

  /** The slot of cell (x, y), or -1 when no box is in it. */
  private find(x: number, y: number): number {
    let slot = this.hash(x, y);
    for (;;) {
      const sx = this.slotX[slot];
      if (sx === -1) return -1;
      if (sx === x && this.slotY[slot] === y) return slot;
      slot = (slot + 1) & this.mask;
    }
  }
}
