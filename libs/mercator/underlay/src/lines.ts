// The lines of a PDF page, for snapping (Stage 4 PRD F6, S6; D26). The operator list of pdf.js is walked once: paths are
// transformed through the current matrix and the form matrices, cut by the clip (rectangles and polygons, our own, because pdf.js
// only reports clips), left out when they are invisible or on a layer that is off, and written to flat typed arrays.
//
// Coordinates are page units (1/72 inch times the page's user unit): the user space of the page, moved so that the lower-left corner
// of the page box is (0, 0), y up, and NOT turned by the page's /Rotate. `userToUpright` in page-geometry.ts turns them.

/** The names of the pdf.js operators that the walk needs, with their numbers: `pdfjs.OPS`, or any object that has them. */
export type OpsTable = Readonly<Record<string, number>>;

/** The part of a pdf.js operator list that is read. */
export interface OperatorListLike {
  readonly fnArray: ArrayLike<number>;
  readonly argsArray: ArrayLike<unknown>;
}

export interface LineOptions {
  /** Curves come out as chords (default) or whole, in `curves`. */
  readonly curves?: 'chords' | 'bezier';
  /** The largest distance, in page units, between a curve and its chords. Default 0.05. */
  readonly curveTolerance?: number;
  /** Segments shorter than this are dropped. Default 0.001. */
  readonly minLength?: number;
  /** Hatching limit: a segment shorter than this is "tiny". Default 0.5. */
  readonly tinyLength?: number;
  /** Hatching limit: the side of a cell, in page units. Default 5. */
  readonly cellSize?: number;
  /** Hatching limit: tiny segments kept per cell. Default 150. */
  readonly maxTinyPerCell?: number;
  /** The walk stops after this many lines and says so (`truncated`). Default 3,000,000. */
  readonly maxLines?: number;
  /** A clip polygon with more corners than this is replaced by its bounding box. Default 128. */
  readonly maxClipCorners?: number;
}

export interface LineInput {
  readonly ops: OpsTable;
  /** The page box in user space: [x0, y0, x1, y1]. Content outside it is left out. */
  readonly box: readonly [number, number, number, number];
  /** Whether the content of a marked-content property (`["OC", {type, id}]`'s second item) is visible. Default: all visible. */
  readonly isVisible?: (properties: unknown) => boolean;
}

export interface LineStats {
  /** Paths that were looked at. */
  readonly paths: number;
  /** Segments cut away or dropped by a clip, the page box, or being too short. */
  readonly dropped: number;
  /** Segments dropped by the hatching limit. */
  readonly limited: number;
  /** Paths left out because a layer is off or they paint nothing. */
  readonly hidden: number;
  /** The walk stopped at `maxLines`. */
  readonly truncated: boolean;
}

export interface PdfLineSet {
  readonly count: number;
  /** x0, y0, x1, y1 for each line. */
  readonly lines: Float32Array;
  readonly curveCount: number;
  /** Only with `curves: 'bezier'`: x0, y0, c1x, c1y, c2x, c2y, x1, y1 for each curve. */
  readonly curves: Float32Array;
  readonly stats: LineStats;
}

interface Polygon {
  readonly xs: Float64Array;
  readonly ys: Float64Array;
}

interface State {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  polygons: readonly Polygon[];
  strokeAlpha: number;
  fillAlpha: number;
}

/** A growing Float32Array. */
class Growing {
  private data: Float32Array;
  public length = 0;

  public constructor(private readonly stride: number, capacity = 4096) {
    this.data = new Float32Array(capacity * stride);
  }

  public get count(): number {
    return this.length / this.stride;
  }

  public push4(a: number, b: number, c: number, d: number): void {
    if (this.length + 4 > this.data.length) this.grow();
    const data = this.data;
    const at = this.length;
    data[at] = a;
    data[at + 1] = b;
    data[at + 2] = c;
    data[at + 3] = d;
    this.length = at + 4;
  }

  public push8(v: ArrayLike<number>): void {
    if (this.length + 8 > this.data.length) this.grow();
    this.data.set(v as ArrayLike<number> as number[], this.length);
    this.length += 8;
  }

  public finish(): Float32Array {
    return this.data.slice(0, this.length);
  }

  private grow(): void {
    const next = new Float32Array(this.data.length * 2);
    next.set(this.data);
    this.data = next;
  }
}

const PAINT = {
  stroke: 20,
  closeStroke: 21,
  fill: 22,
  eoFill: 23,
  fillStroke: 24,
  eoFillStroke: 25,
  closeFillStroke: 26,
  closeEOFillStroke: 27,
  endPath: 28,
} as const;

const MOVE = 0;
const LINE = 1;
const CURVE = 2;
const QUAD = 3;
const CLOSE = 4;

/** Whether a point is inside a polygon (even-odd). */
function insidePolygon(p: Polygon, x: number, y: number): boolean {
  const { xs, ys } = p;
  let inside = false;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    if (ys[i] > y !== ys[j] > y && x < ((xs[j] - xs[i]) * (y - ys[i])) / (ys[j] - ys[i]) + xs[i]) inside = !inside;
  }
  return inside;
}

/** The pieces of a segment that lie inside a polygon, appended to `out` as x0, y0, x1, y1. */
function clipToPolygon(p: Polygon, x0: number, y0: number, x1: number, y1: number, out: number[]): void {
  const { xs, ys } = p;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const ts: number[] = [0, 1];
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    const ex = xs[i] - xs[j];
    const ey = ys[i] - ys[j];
    const denominator = dx * ey - dy * ex;
    if (denominator === 0) continue;
    const t = ((xs[j] - x0) * ey - (ys[j] - y0) * ex) / denominator;
    const s = ((xs[j] - x0) * dy - (ys[j] - y0) * dx) / denominator;
    if (t > 0 && t < 1 && s >= 0 && s <= 1) ts.push(t);
  }
  ts.sort((a, b) => a - b);
  for (let k = 0; k + 1 < ts.length; k++) {
    const t0 = ts[k];
    const t1 = ts[k + 1];
    if (t1 - t0 <= 1e-12) continue;
    const mid = (t0 + t1) / 2;
    if (insidePolygon(p, x0 + dx * mid, y0 + dy * mid)) out.push(x0 + dx * t0, y0 + dy * t0, x0 + dx * t1, y0 + dy * t1);
  }
}

/** Liang-Barsky: the part of a segment inside a box, or null. */
function clipToBox(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  out: Float64Array,
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const edge = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (!edge(-dx, x0 - minX) || !edge(dx, maxX - x0) || !edge(-dy, y0 - minY) || !edge(dy, maxY - y0)) return false;
  out[0] = x0 + dx * t0;
  out[1] = y0 + dy * t0;
  out[2] = x0 + dx * t1;
  out[3] = y0 + dy * t1;
  return true;
}

/** Walks an operator list and returns the lines. */
export function extractLines(list: OperatorListLike, input: LineInput, options: LineOptions = {}): PdfLineSet {
  const { ops, box } = input;
  const bezier = options.curves === 'bezier';
  const tolerance = options.curveTolerance ?? 0.05;
  const minLength = options.minLength ?? 0.001;
  const tiny = options.tinyLength ?? 0.5;
  const cell = options.cellSize ?? 5;
  const maxTiny = options.maxTinyPerCell ?? 150;
  const maxLines = options.maxLines ?? 3_000_000;
  const maxCorners = options.maxClipCorners ?? 128;
  const isVisible = input.isVisible ?? (() => true);
  const ox = box[0];
  const oy = box[1];

  const OP = {
    save: ops['save'],
    restore: ops['restore'],
    transform: ops['transform'],
    formBegin: ops['paintFormXObjectBegin'],
    formEnd: ops['paintFormXObjectEnd'],
    clip: ops['clip'],
    eoClip: ops['eoClip'],
    path: ops['constructPath'],
    mcBegin: ops['beginMarkedContent'],
    mcBeginProps: ops['beginMarkedContentProps'],
    mcEnd: ops['endMarkedContent'],
    gstate: ops['setGState'],
  };

  const lines = new Growing(4);
  const curves = new Growing(8, 256);
  const tinyCells = new Map<number, number>();
  const scratch = new Float64Array(4);
  const pieces: number[] = [];
  let paths = 0;
  let dropped = 0;
  let limited = 0;
  let hiddenPaths = 0;
  let truncated = false;

  let cur: State = {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    e: 0,
    f: 0,
    x0: box[0],
    y0: box[1],
    x1: box[2],
    y1: box[3],
    polygons: [],
    strokeAlpha: 1,
    fillAlpha: 1,
  };
  const stack: State[] = [];
  /** One entry per open marked-content section: whether it hid its content. */
  const marked: boolean[] = [];
  let hiddenDepth = 0;
  let pendingClip = false;

  const record = (x0: number, y0: number, x1: number, y1: number): void => {
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (length < minLength) {
      dropped++;
      return;
    }
    if (length < tiny) {
      const cx = Math.floor((x0 + x1) / 2 / cell);
      const cy = Math.floor((y0 + y1) / 2 / cell);
      const key = cx * 1_000_003 + cy;
      const seen = tinyCells.get(key) ?? 0;
      if (seen >= maxTiny) {
        limited++;
        return;
      }
      tinyCells.set(key, seen + 1);
    }
    if (lines.count >= maxLines) {
      truncated = true;
      return;
    }
    lines.push4(x0 - ox, y0 - oy, x1 - ox, y1 - oy);
  };

  /** A segment in user space, through the clip. */
  const segment = (x0: number, y0: number, x1: number, y1: number): void => {
    if (!clipToBox(x0, y0, x1, y1, cur.x0, cur.y0, cur.x1, cur.y1, scratch)) {
      dropped++;
      return;
    }
    const polygons = cur.polygons;
    if (polygons.length === 0) {
      record(scratch[0], scratch[1], scratch[2], scratch[3]);
      return;
    }
    let current: number[] = [scratch[0], scratch[1], scratch[2], scratch[3]];
    for (const polygon of polygons) {
      const next: number[] = [];
      for (let i = 0; i < current.length; i += 4) clipToPolygon(polygon, current[i], current[i + 1], current[i + 2], current[i + 3], next);
      current = next;
      if (current.length === 0) break;
    }
    if (current.length === 0) dropped++;
    for (let i = 0; i < current.length; i += 4) record(current[i], current[i + 1], current[i + 2], current[i + 3]);
  };

  const inBox = (minX: number, minY: number, maxX: number, maxY: number): boolean =>
    minX >= cur.x0 && minY >= cur.y0 && maxX <= cur.x1 && maxY <= cur.y1 && cur.polygons.length === 0;

  const cubic = (
    p0x: number,
    p0y: number,
    c1x: number,
    c1y: number,
    c2x: number,
    c2y: number,
    p1x: number,
    p1y: number,
  ): void => {
    if (bezier) {
      const minX = Math.min(p0x, c1x, c2x, p1x);
      const maxX = Math.max(p0x, c1x, c2x, p1x);
      const minY = Math.min(p0y, c1y, c2y, p1y);
      const maxY = Math.max(p0y, c1y, c2y, p1y);
      if (inBox(minX, minY, maxX, maxY)) {
        curves.push8([p0x - ox, p0y - oy, c1x - ox, c1y - oy, c2x - ox, c2y - oy, p1x - ox, p1y - oy]);
        return;
      }
    }
    const ddx = Math.max(Math.abs(p0x - 2 * c1x + c2x), Math.abs(c1x - 2 * c2x + p1x));
    const ddy = Math.max(Math.abs(p0y - 2 * c1y + c2y), Math.abs(c1y - 2 * c2y + p1y));
    const n = Math.min(32, Math.max(1, Math.ceil(Math.sqrt((0.75 * Math.hypot(ddx, ddy)) / tolerance))));
    let px = p0x;
    let py = p0y;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      const qx = u * u * u * p0x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p1x;
      const qy = u * u * u * p0y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p1y;
      segment(px, py, qx, qy);
      px = qx;
      py = qy;
    }
  };

  /** The clip that a path makes: a box when it is axis-aligned, else a polygon, else its bounding box. */
  const applyClip = (data: ArrayLike<number>): void => {
    const xs: number[] = [];
    const ys: number[] = [];
    let subpaths = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const add = (x: number, y: number): void => {
      const tx = cur.a * x + cur.c * y + cur.e;
      const ty = cur.b * x + cur.d * y + cur.f;
      xs.push(tx);
      ys.push(ty);
      if (tx < minX) minX = tx;
      if (tx > maxX) maxX = tx;
      if (ty < minY) minY = ty;
      if (ty > maxY) maxY = ty;
    };
    for (let j = 0; j < data.length; ) {
      const code = data[j++];
      if (code === MOVE) {
        subpaths++;
        add(data[j++], data[j++]);
      } else if (code === LINE) {
        add(data[j++], data[j++]);
      } else if (code === CURVE) {
        add(data[j], data[j + 1]);
        add(data[j + 2], data[j + 3]);
        add(data[j + 4], data[j + 5]);
        j += 6;
      } else if (code === QUAD) {
        add(data[j], data[j + 1]);
        add(data[j + 2], data[j + 3]);
        j += 4;
      } else if (code !== CLOSE) {
        return;
      }
    }
    if (xs.length === 0) {
      // An empty clip path clips everything.
      cur.x1 = cur.x0;
      cur.y1 = cur.y0;
      return;
    }
    const eps = 1e-6 * Math.max(1, maxX - minX, maxY - minY);
    let axisAligned = subpaths === 1 && (xs.length === 4 || (xs.length === 5 && Math.abs(xs[4] - xs[0]) < eps && Math.abs(ys[4] - ys[0]) < eps));
    if (axisAligned) {
      for (let i = 0; i < 4; i++) {
        const k = (i + 1) % 4;
        if (Math.abs(xs[i] - xs[k]) > eps && Math.abs(ys[i] - ys[k]) > eps) axisAligned = false;
      }
    }
    cur.x0 = Math.max(cur.x0, minX);
    cur.y0 = Math.max(cur.y0, minY);
    cur.x1 = Math.min(cur.x1, maxX);
    cur.y1 = Math.min(cur.y1, maxY);
    if (axisAligned || subpaths !== 1 || xs.length > maxCorners || xs.length < 3) return;
    // A real polygon (the bounding box is already applied above).
    cur.polygons = [...cur.polygons, { xs: Float64Array.from(xs), ys: Float64Array.from(ys) }].slice(-4);
  };

  const doPath = (paintOp: number, data: ArrayLike<number>): void => {
    paths++;
    const strokes =
      paintOp === PAINT.stroke || paintOp === PAINT.closeStroke || (paintOp >= PAINT.fillStroke && paintOp <= PAINT.closeEOFillStroke);
    const fills = paintOp >= PAINT.fill && paintOp <= PAINT.closeEOFillStroke && paintOp !== PAINT.closeStroke;
    const painted = paintOp >= PAINT.stroke && paintOp <= PAINT.closeEOFillStroke;
    const visible =
      painted && hiddenDepth === 0 && ((strokes && cur.strokeAlpha > 0) || (fills && cur.fillAlpha > 0 && paintOp !== PAINT.stroke));
    if (!visible) {
      if (painted) hiddenPaths++;
      return;
    }
    if (cur.x1 <= cur.x0 && cur.y1 <= cur.y0) return;
    const { a, b, c, d, e, f } = cur;
    const closes = paintOp !== PAINT.stroke;
    let lx = 0;
    let ly = 0;
    let sx = 0;
    let sy = 0;
    let open = false;
    for (let j = 0; j < data.length; ) {
      const code = data[j++];
      if (code === MOVE) {
        if (open && closes && (lx !== sx || ly !== sy) && fills) segment(lx, ly, sx, sy);
        const x = data[j++];
        const y = data[j++];
        sx = lx = a * x + c * y + e;
        sy = ly = b * x + d * y + f;
        open = true;
      } else if (code === LINE) {
        const x = data[j++];
        const y = data[j++];
        const tx = a * x + c * y + e;
        const ty = b * x + d * y + f;
        segment(lx, ly, tx, ty);
        lx = tx;
        ly = ty;
      } else if (code === CURVE) {
        const c1x = a * data[j] + c * data[j + 1] + e;
        const c1y = b * data[j] + d * data[j + 1] + f;
        const c2x = a * data[j + 2] + c * data[j + 3] + e;
        const c2y = b * data[j + 2] + d * data[j + 3] + f;
        const tx = a * data[j + 4] + c * data[j + 5] + e;
        const ty = b * data[j + 4] + d * data[j + 5] + f;
        j += 6;
        cubic(lx, ly, c1x, c1y, c2x, c2y, tx, ty);
        lx = tx;
        ly = ty;
      } else if (code === QUAD) {
        const qx = a * data[j] + c * data[j + 1] + e;
        const qy = b * data[j] + d * data[j + 1] + f;
        const tx = a * data[j + 2] + c * data[j + 3] + e;
        const ty = b * data[j + 2] + d * data[j + 3] + f;
        j += 4;
        cubic(lx, ly, lx + (2 / 3) * (qx - lx), ly + (2 / 3) * (qy - ly), tx + (2 / 3) * (qx - tx), ty + (2 / 3) * (qy - ty), tx, ty);
        lx = tx;
        ly = ty;
      } else if (code === CLOSE) {
        if (lx !== sx || ly !== sy) segment(lx, ly, sx, sy);
        lx = sx;
        ly = sy;
      } else {
        return;
      }
      if (truncated) return;
    }
    // A fill closes its open subpath.
    if (open && (lx !== sx || ly !== sy) && (fills || paintOp === PAINT.closeStroke)) segment(lx, ly, sx, sy);
  };

  const fn = list.fnArray;
  const argsArray = list.argsArray;
  for (let i = 0; i < fn.length && !truncated; i++) {
    const op = fn[i];
    if (op === OP.path) {
      const args = argsArray[i] as [number, ArrayLike<ArrayLike<number>>, unknown];
      const data = args[1]?.[0];
      if (!data) continue;
      const paintOp = args[0];
      if (paintOp !== PAINT.endPath) doPath(paintOp, data);
      if (pendingClip) {
        applyClip(data);
        pendingClip = false;
      }
    } else if (op === OP.save) {
      stack.push({ ...cur });
    } else if (op === OP.restore) {
      const previous = stack.pop();
      if (previous) cur = previous;
    } else if (op === OP.transform) {
      const m = argsArray[i] as ArrayLike<number>;
      const { a, b, c, d, e, f } = cur;
      cur.a = a * m[0] + c * m[1];
      cur.b = b * m[0] + d * m[1];
      cur.c = a * m[2] + c * m[3];
      cur.d = b * m[2] + d * m[3];
      cur.e = a * m[4] + c * m[5] + e;
      cur.f = b * m[4] + d * m[5] + f;
    } else if (op === OP.formBegin) {
      stack.push({ ...cur });
      const args = argsArray[i] as [ArrayLike<number> | null, ArrayLike<number> | null] | null;
      const m = args?.[0];
      if (m) {
        const { a, b, c, d, e, f } = cur;
        cur.a = a * m[0] + c * m[1];
        cur.b = b * m[0] + d * m[1];
        cur.c = a * m[2] + c * m[3];
        cur.d = b * m[2] + d * m[3];
        cur.e = a * m[4] + c * m[5] + e;
        cur.f = b * m[4] + d * m[5] + f;
      }
      const bb = args?.[1];
      if (bb) {
        const rect = [bb[0], bb[1], bb[2], bb[1], bb[2], bb[3], bb[0], bb[3], bb[0], bb[1]];
        const data = [MOVE, rect[0], rect[1], LINE, rect[2], rect[3], LINE, rect[4], rect[5], LINE, rect[6], rect[7], CLOSE];
        applyClip(data);
      }
    } else if (op === OP.formEnd) {
      const previous = stack.pop();
      if (previous) cur = previous;
    } else if (op === OP.clip || op === OP.eoClip) {
      pendingClip = true;
    } else if (op === OP.mcBeginProps) {
      const args = argsArray[i] as [unknown, unknown] | null;
      const hides = args?.[0] === 'OC' && !isVisible(args[1]);
      marked.push(hides);
      if (hides) hiddenDepth++;
    } else if (op === OP.mcBegin) {
      marked.push(false);
    } else if (op === OP.mcEnd) {
      if (marked.pop()) hiddenDepth--;
    } else if (op === OP.gstate) {
      const pairs = (argsArray[i] as [ArrayLike<[string, unknown]>])[0] ?? [];
      for (let k = 0; k < pairs.length; k++) {
        const [key, value] = pairs[k];
        if (key === 'CA' && typeof value === 'number') cur.strokeAlpha = value;
        else if (key === 'ca' && typeof value === 'number') cur.fillAlpha = value;
      }
    }
  }

  return {
    count: lines.count,
    lines: lines.finish(),
    curveCount: curves.count,
    curves: curves.finish(),
    stats: { paths, dropped, limited, hidden: hiddenPaths, truncated },
  };
}
