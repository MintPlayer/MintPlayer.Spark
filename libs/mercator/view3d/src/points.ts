import { type Bounds3, type Mat4, type Vec3, unionBounds } from './math';

// Point clouds, ready for the point-cloud stage (docs/mercator_pcb_PRD.md §5.10 T1): a cloud is a list of chunks, each with its
// own box, so the renderer can skip the chunks outside the view and keep to a budget of points.

export interface PointChunk {
  readonly positions: Float32Array;
  /** Red, green, blue a point, 0..255. */
  readonly colors?: Uint8Array;
  readonly bounds: Bounds3;
}

export class PointCloud {
  /** The size of a point in pixels. */
  pointSize = 2;
  /** The most points drawn in a frame. */
  budget = 1_000_000;

  constructor(readonly chunks: readonly PointChunk[]) {}

  bounds(): Bounds3 | null {
    let b: Bounds3 | null = null;
    for (const c of this.chunks) b = unionBounds(b, c.bounds);
    return b;
  }
}

/** The six planes of the frustum of a view-projection matrix, each (a, b, c, d) with the inside where a*x + b*y + c*z + d >= 0. */
export function frustumPlanes(m: Mat4): number[][] {
  const row = (r: number): number[] => [m[r], m[4 + r], m[8 + r], m[12 + r]];
  const r0 = row(0);
  const r1 = row(1);
  const r2 = row(2);
  const r3 = row(3);
  const add = (a: number[], b: number[], s: number): number[] => a.map((v, i) => v + s * b[i]);
  return [add(r3, r0, 1), add(r3, r0, -1), add(r3, r1, 1), add(r3, r1, -1), add(r3, r2, 1), add(r3, r2, -1)];
}

/** Is any of the box inside the frustum? (It may say yes for a box near a corner that is just outside; never no for one inside.) */
export function boxInFrustum(planes: readonly number[][], b: Bounds3): boolean {
  for (const p of planes) {
    // The corner furthest along the plane's normal: if even that is outside, the whole box is.
    const x = p[0] >= 0 ? b.max[0] : b.min[0];
    const y = p[1] >= 0 ? b.max[1] : b.min[1];
    const z = p[2] >= 0 ? b.max[2] : b.min[2];
    if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
  }
  return true;
}

function distanceToBox(eye: Vec3, b: Bounds3): number {
  let s = 0;
  for (let a = 0; a < 3; a++) {
    const d = Math.max(b.min[a] - eye[a], 0, eye[a] - b.max[a]);
    s += d * d;
  }
  return Math.sqrt(s);
}

/** The chunks to draw this frame: those inside the view, nearest first, while their points fit the budget. */
export function chunksToDraw(chunks: readonly PointChunk[], viewProjection: Mat4, eye: Vec3, budget: number): PointChunk[] {
  const planes = frustumPlanes(viewProjection);
  const visible = chunks
    .filter((c) => boxInFrustum(planes, c.bounds))
    .map((c) => ({ c, d: distanceToBox(eye, c.bounds) }))
    .sort((a, b) => a.d - b.d);
  const out: PointChunk[] = [];
  let used = 0;
  for (const { c } of visible) {
    const n = c.positions.length / 3;
    if (used + n > budget) break;
    used += n;
    out.push(c);
  }
  return out;
}
