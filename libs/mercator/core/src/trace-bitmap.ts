/**
 * Bitmap tracing: turns the dark pixels of an image into polygons with holes, in drawing units.
 *
 * Generic on purpose (no PCB type): the caller decodes the image and gets rings back.
 *
 * Method:
 *  1. Threshold the pixels to a dark/light mask (Rec. 709 luminance; alpha below 50 % counts as light).
 *  2. Trace the boundaries on the pixel edges. Every edge between a dark and a non-dark pixel becomes a directed
 *     unit edge with the dark pixel on its left, so outer rings run counter-clockwise and holes clockwise.
 *  3. Saddle rule: where two dark pixels touch only at a corner, that vertex has two ways out. The walk always
 *     takes the left-most turn, which keeps the two dark pixels in separate rings (dark pixels are 4-connected).
 *     Rings then touch at that corner but never cross. An outer ring is a simple polygon; a hole (light pixels are
 *     8-connected) may touch itself at such a corner, a pinch that does not cross.
 *  4. Despeckle on the exact pixel area, then simplify each ring with Ramer-Douglas-Peucker.
 *  5. Nest by containment. Because dark is 4-connected, every hole's dark neighbour belongs to exactly one dark
 *     component, and that component has exactly one outer ring: so the parent of a hole is found by a flood-fill
 *     label, in linear time, at any nesting depth. An island inside a hole is a component of its own, hence a
 *     new outer polygon.
 *
 * Smoothing: there is none. Corner-cutting or curve fitting changes the area and can make rings cross; the
 * simplification tolerance already removes the pixel staircase, which is the only noise a threshold leaves.
 *
 * Simplification can in principle make a ring touch a neighbour when the tolerance is large against the feature
 * size (a thin wall narrower than the tolerance); keep the tolerance below half the thinnest feature you care about.
 */

export type TracePoint = readonly [x: number, y: number];
/** A closed ring: no repeated closing point. */
export type TraceRing = TracePoint[];

export interface TracedPolygon {
  /** Counter-clockwise (positive signed area) in the output frame. */
  outer: TraceRing;
  /** Clockwise holes inside `outer`. */
  holes: TraceRing[];
}

export interface TraceBitmapInput {
  width: number;
  height: number;
  /** RGBA, row-major, top row first, 4 bytes per pixel (as `ImageData.data`). */
  data: Uint8ClampedArray | Uint8Array;
}

export interface TraceBitmapOptions {
  /** 0-255 on luminance: a pixel is dark when its luminance is below this. Default 128. */
  threshold?: number;
  /** Trace the light pixels instead of the dark ones. */
  invert?: boolean;
  /** Side of one pixel in drawing units. Default 1. */
  pixelSize?: number;
  /** Where the image's bottom-left corner lies (top-left when `yUp` is false). Default [0, 0]. */
  origin?: TracePoint;
  /** The drawing's convention (default true): the image's top row is at the top. False: y grows downward. */
  yUp?: boolean;
  /** Ramer-Douglas-Peucker tolerance in drawing units. 0 (default) keeps every pixel corner. */
  tolerance?: number;
  /** Rings (and holes) with an area below this, in drawing units squared, are dropped. Default 0. */
  minArea?: number;
}

/** Edge directions in the y-up grid; a left turn is `(d + 1) & 3`. */
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

export function traceBitmap(input: TraceBitmapInput, options: TraceBitmapOptions = {}): TracedPolygon[] {
  const { width: w, height: h, data } = input;
  const threshold = options.threshold ?? 128;
  const invert = options.invert ?? false;
  const ps = options.pixelSize ?? 1;
  const [ox, oy] = options.origin ?? [0, 0];
  const yUp = options.yUp ?? true;
  const tolerance = options.tolerance ?? 0;
  const minArea = options.minArea ?? 0;
  if (w <= 0 || h <= 0) return [];
  if (data.length < w * h * 4) throw new RangeError('traceBitmap: data is shorter than width * height * 4');

  // 1. The mask.
  const dark = new Uint8Array(w * h);
  for (let p = 0, q = 0; p < dark.length; p++, q += 4) {
    const isDark = data[q + 3] >= 128 && 0.2126 * data[q] + 0.7152 * data[q + 1] + 0.0722 * data[q + 2] < threshold;
    dark[p] = isDark !== invert ? 1 : 0;
  }
  const at = (c: number, r: number) => (c >= 0 && c < w && r >= 0 && r < h && dark[r * w + c] === 1);

  // 2. The directed boundary edges, as a 4-bit set per grid vertex (vertex (i, j), j counted from the bottom).
  const stride = w + 1;
  const out = new Uint8Array(stride * (h + 1));
  for (let r = 0; r < h; r++) {
    const top = h - r; // y of the pixel's top edge
    for (let c = 0; c < w; c++) {
      if (dark[r * w + c] === 0) continue;
      if (!at(c, r + 1)) out[(top - 1) * stride + c] |= 1; // bottom edge, east
      if (!at(c + 1, r)) out[(top - 1) * stride + c + 1] |= 2; // right edge, north
      if (!at(c, r - 1)) out[top * stride + c + 1] |= 4; // top edge, west
      if (!at(c - 1, r)) out[top * stride + c] |= 8; // left edge, south
    }
  }

  // Dark components (4-connected), to nest holes in their outer rings.
  const label = new Int32Array(w * h).fill(-1);
  let labels = 0;
  const stack: number[] = [];
  for (let s = 0; s < dark.length; s++) {
    if (dark[s] === 0 || label[s] >= 0) continue;
    label[s] = labels;
    stack.push(s);
    while (stack.length > 0) {
      const p = stack.pop()!;
      const c = p % w;
      if (c > 0 && dark[p - 1] === 1 && label[p - 1] < 0) (label[p - 1] = labels), stack.push(p - 1);
      if (c < w - 1 && dark[p + 1] === 1 && label[p + 1] < 0) (label[p + 1] = labels), stack.push(p + 1);
      if (p >= w && dark[p - w] === 1 && label[p - w] < 0) (label[p - w] = labels), stack.push(p - w);
      if (p + w < dark.length && dark[p + w] === 1 && label[p + w] < 0) (label[p + w] = labels), stack.push(p + w);
    }
    labels++;
  }

  // 3. Walk the rings.
  const outerOf = new Int32Array(labels).fill(-1);
  const polygons: TracedPolygon[] = [];
  const pending: { hole: TraceRing; component: number }[] = [];
  const unit = ps * ps;

  for (let v0 = 0; v0 < out.length; v0++) {
    while (out[v0] !== 0) {
      const startDir = lowestBit(out[v0]);
      const i0 = v0 % stride;
      const j0 = (v0 - i0) / stride;
      // The dark pixel on the left of the first edge names the component.
      const [lc, lr] = leftPixel(i0, j0, startDir, h);
      const component = label[lr * w + lc];

      out[v0] &= ~(1 << startDir);
      const corners: number[] = []; // grid x, y pairs
      let i = i0 + DX[startDir];
      let j = j0 + DY[startDir];
      let prev = startDir;
      for (;;) {
        const v = j * stride + i;
        const mask = out[v] | (v === v0 ? 1 << startDir : 0);
        const d = pick(mask, prev);
        if (v === v0 && d === startDir) {
          if (prev !== startDir) corners.push(i0, j0);
          break;
        }
        if (d !== prev) corners.push(i, j);
        out[v] &= ~(1 << d);
        prev = d;
        i += DX[d];
        j += DY[d];
      }

      const gridArea = shoelace(corners) / 2;
      if (gridArea > 0) {
        // 4. Despeckle on the exact area, simplify, convert.
        if (gridArea * unit < minArea) continue;
        const ring = finish(corners, tolerance / ps, ps, ox, oy, h, yUp);
        if (ring === null) continue;
        outerOf[component] = polygons.length;
        polygons.push({ outer: ring, holes: [] });
      } else {
        if (-gridArea * unit < minArea) continue;
        const ring = finish(corners, tolerance / ps, ps, ox, oy, h, yUp);
        if (ring !== null) pending.push({ hole: ring, component });
      }
    }
  }

  // 5. Holes into their outer rings (a dropped outer drops its holes).
  for (const { hole, component } of pending) {
    const target = outerOf[component];
    if (target >= 0) polygons[target].holes.push(hole);
  }
  return polygons;
}

function lowestBit(mask: number): number {
  return mask & 1 ? 0 : mask & 2 ? 1 : mask & 4 ? 2 : 3;
}

/** The left-most turn first (it keeps corner-touching dark pixels in separate rings), then straight, then right. */
function pick(mask: number, prev: number): number {
  const left = (prev + 1) & 3;
  if (mask & (1 << left)) return left;
  if (mask & (1 << prev)) return prev;
  return (prev + 3) & 3;
}

/** The pixel (column, row from the top) on the left of the edge leaving grid vertex (i, j) in direction d. */
function leftPixel(i: number, j: number, d: number, h: number): [number, number] {
  switch (d) {
    case 0: return [i, h - j - 1];
    case 1: return [i - 1, h - j - 1];
    case 2: return [i - 1, h - j];
    default: return [i, h - j];
  }
}

function shoelace(pts: number[]): number {
  let s = 0;
  const n = pts.length;
  for (let k = 0; k < n; k += 2) {
    const k2 = k + 2 === n ? 0 : k + 2;
    s += pts[k] * pts[k2 + 1] - pts[k2] * pts[k + 1];
  }
  return s;
}

/** Simplifies a grid-unit ring (tolerance in pixels) and maps it to drawing units; null when it collapses. */
function finish(corners: number[], tol: number, ps: number, ox: number, oy: number, h: number, yUp: boolean): TraceRing | null {
  let kept: number[] = corners;
  if (tol > 0) kept = simplifyRing(corners, tol);
  const n = kept.length / 2;
  if (n < 3) return null;
  const ring: TraceRing = [];
  for (let k = 0; k < n; k++) {
    const x = ox + kept[2 * k] * ps;
    const y = yUp ? oy + kept[2 * k + 1] * ps : oy + (h - kept[2 * k + 1]) * ps;
    ring.push([x, y]);
  }
  // A flipped y axis reverses the winding; reverse back so the outer rings keep a positive signed area.
  if (!yUp) ring.reverse();
  return ring;
}

/** Ramer-Douglas-Peucker on a closed ring, split at the vertex farthest from the first. */
function simplifyRing(pts: number[], tol: number): number[] {
  const n = pts.length / 2;
  if (n <= 3) return pts;
  let far = 0;
  let best = -1;
  for (let k = 1; k < n; k++) {
    const d = (pts[2 * k] - pts[0]) ** 2 + (pts[2 * k + 1] - pts[1]) ** 2;
    if (d > best) (best = d), (far = k);
  }
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[far] = 1;
  const todo: number[] = [0, far, far, n]; // index n wraps to 0
  while (todo.length > 0) {
    const b = todo.pop()!;
    const a = todo.pop()!;
    if (b - a < 2) continue;
    const ax = pts[2 * a];
    const ay = pts[2 * a + 1];
    const bi = b === n ? 0 : b;
    const dx = pts[2 * bi] - ax;
    const dy = pts[2 * bi + 1] - ay;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let at = -1;
    for (let k = a + 1; k < b; k++) {
      const px = pts[2 * k] - ax;
      const py = pts[2 * k + 1] - ay;
      let d2: number;
      if (len2 === 0) d2 = px * px + py * py;
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        d2 = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      }
      if (d2 > worst) (worst = d2), (at = k);
    }
    if (worst > tol * tol) {
      keep[at] = 1;
      todo.push(a, at, at, b);
    }
  }
  const result: number[] = [];
  for (let k = 0; k < n; k++) if (keep[k] === 1) result.push(pts[2 * k], pts[2 * k + 1]);
  return result;
}
