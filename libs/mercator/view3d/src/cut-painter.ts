import { boxAfterCut, planesIn, type CutPlane } from './cut';
import { cutMesh, forgetBodies, isInsideOut, type BodyCut } from './cut-faces';
import { mat4Determinant3, mat4Translate, unionBounds, vec3Dot, vec3Sub, type Bounds3, type Mat4, type Rgba, type Vec3 } from './math';
import type { MeshData } from './mesh';
import type { ScenePart } from './source';

// The cut faces on the graphics card (docs/mercator_3d_views_PRD.md D20). For each piece of a cut one triangle is drawn, from the piece
// to a place in the middle of its body, and only counted: up when it winds one way, down when it winds the other. What is left at a
// pixel is how often the pieces go round it, so what isn't 0 is inside a body. What one plane cuts in one colour is drawn at once, and
// all colours on the same surface: where two bodies lie in each other neither flickers through the other, and the smaller one is seen.

/** What one plane cuts in one colour, as x, y, z counted from a place nearby. */
export interface CutLayer {
  readonly color: Rgba;
  readonly byHeight: boolean;
  /** Three corners a piece, to be counted. */
  readonly fill: Float32Array;
  /** Two ends a piece, for the sheets. */
  readonly lines: Float32Array;
}

export interface CutFace {
  readonly plane: CutPlane;
  /** Four corners in the plane, round all that it cuts. */
  readonly round: readonly number[];
  /** The one with the largest faces first. */
  readonly layers: readonly CutLayer[];
}

export interface CutFaces {
  readonly origin: Vec3;
  readonly faces: readonly CutFace[];
}

/** Readies the renderer's program for a layer, and says how to switch between all of it and what the other planes leave. */
export type LayerPen = (part: ScenePart, others: readonly CutPlane[]) => (whole: boolean) => void;

interface OnCard {
  readonly plane: CutPlane;
  readonly round: number;
  readonly layers: readonly { readonly part: ScenePart; readonly fill: number; readonly fills: number; readonly lines: number; readonly ends: number }[];
}

export class CutPainter {
  private vao: WebGLVertexArrayObject | null = null;
  private buffer: WebGLBuffer | null = null;
  private have: { readonly parts: readonly ScenePart[]; readonly planes: readonly CutPlane[]; readonly faces: readonly OnCard[] } | null = null;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  paint(parts: readonly ScenePart[], planes: readonly CutPlane[], pen: LayerPen): void {
    if (planes.length === 0) return;
    const { gl } = this;
    const crossed = parts.filter((part) => part.mesh && !part.uncut && boxAfterCut(planes, part.bounds) === 'crossed');
    if (crossed.length === 0) return;
    // Turning the view moves nothing here, so what is on the graphics card stays right.
    if (!this.have || !samePlanes(this.have.planes, planes) || !sameParts(this.have.parts, crossed)) {
      this.have = { parts: crossed, planes, faces: this.toCard(cutFaces(crossed, planes)) };
    }
    gl.bindVertexArray(this.vao);
    gl.vertexAttrib3f(1, 1, 1, 1);
    for (const face of this.have.faces) {
      const others = planes.filter((_, i) => i !== this.have!.planes.indexOf(face.plane));
      for (const { part, fill, fills, lines, ends } of face.layers) {
        const all = pen(part, others);
        if (fills > 0) this.fill(face.round, fill, fills, others.length > 0, all);
        if (ends > 0) gl.drawArrays(gl.LINES, lines, ends);
      }
    }
  }

  /** A mesh was edited in place, or won't be drawn again. */
  forget(data: object): void {
    forgetBodies(data as MeshData);
    if (this.have?.parts.some(({ mesh }) => mesh === data)) this.have = null;
  }

  dispose(): void {
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteBuffer(this.buffer);
    this.vao = this.buffer = this.have = null;
  }

  private fill(round: number, first: number, count: number, others: boolean, all: (whole: boolean) => void): void {
    const { gl } = this;
    gl.enable(gl.STENCIL_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.ALWAYS, 0, 0xff);
    gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
    gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
    all(true);
    gl.drawArrays(gl.TRIANGLES, first, count);

    // The colour goes where something was counted, and the count goes back to 0, also behind what is in front of it.
    gl.enable(gl.DEPTH_TEST);
    gl.colorMask(true, true, true, true);
    gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
    gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO);
    all(false);
    gl.drawArrays(gl.TRIANGLE_FAN, round, 4);
    if (others) {
      // What another plane took away was counted, but not drawn.
      gl.disable(gl.DEPTH_TEST);
      gl.colorMask(false, false, false, false);
      all(true);
      gl.drawArrays(gl.TRIANGLE_FAN, round, 4);
      all(false);
      gl.colorMask(true, true, true, true);
      gl.enable(gl.DEPTH_TEST);
    }
    gl.disable(gl.STENCIL_TEST);
  }

  private toCard({ origin, faces }: CutFaces): OnCard[] {
    const { gl } = this;
    const content = new Float32Array(faces.reduce((n, { layers }) => n + 12 + layers.reduce((m, { fill, lines }) => m + fill.length + lines.length, 0), 0));
    let at = 0;
    const put = (coords: ArrayLike<number>): number => {
      const first = at / 3;
      content.set(coords, at);
      at += coords.length;
      return first;
    };
    const place = mat4Translate(...origin);
    const bounds: Bounds3 = { min: origin, max: origin };
    const onCard = faces.map(({ plane, round, layers }) => ({
      plane,
      round: put(round),
      layers: layers.map(({ color, byHeight, fill, lines }) => ({ part: { place, bounds, color, byHeight }, fill: put(fill), fills: fill.length / 3, lines: put(lines), ends: lines.length / 3 })),
    }));
    this.vao ??= gl.createVertexArray();
    this.buffer ??= gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, content, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    return onCard;
  }
}

/** What each plane cuts, per colour. The numbers are counted from a place in the middle, in 64-bit until then. */
export function cutFaces(parts: readonly ScenePart[], planes: readonly CutPlane[]): CutFaces {
  const { min, max } = parts.reduce<Bounds3 | null>((all, { bounds }) => unionBounds(all, bounds), null) ?? { min: [0, 0, 0], max: [0, 0, 0] };
  const origin: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const faces = planes.flatMap((plane): CutFace[] => {
    const layers = new Map<string, Layer>();
    const across = new Across(plane, origin);
    /** Thirty equal chips on a board are cut at the same height. */
    const before = new Map<MeshData, { seen: Float64Array; cuts: readonly BodyCut[] }[]>();
    for (const { mesh, place, color, byHeight, bounds } of parts) {
      if (!mesh || boxAfterCut([plane], bounds) !== 'crossed') continue;
      const seen = planesIn([plane], place);
      let same = before.get(mesh);
      if (!same) before.set(mesh, (same = []));
      let one = same.find((s) => s.seen.every((v, i) => v === seen[i]));
      if (!one) same.push((one = { seen, cuts: cutMesh(mesh, seen) }));
      const turned = mat4Determinant3(place) < 0 !== isInsideOut(mesh);
      for (const { closed, color: own, pieces } of one.cuts) {
        const shade = own ? ([color[0] * own[0], color[1] * own[1], color[2] * own[2], color[3] * own[3]] as const) : color;
        // Colours that nobody can tell apart are one: each is drawn on its own.
        const key = `${shade.map((c) => Math.round(c * 15)).join()} ${!!byHeight}`;
        let layer = layers.get(key);
        if (!layer) layers.set(key, (layer = new Layer(shade, !!byHeight, across)));
        layer.add(placed(pieces, place, origin), closed, turned);
      }
    }
    if (layers.size === 0) return [];
    return [{ plane, round: across.round(), layers: [...layers.values()].sort((a, b) => b.area - a.area).map((layer) => layer.done()) }];
  });
  return { origin, faces };
}

/** The directions in a plane, and how far what it cuts reaches in them. */
class Across {
  readonly normal: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
  private readonly away: number;
  private readonly reach = [Infinity, -Infinity, Infinity, -Infinity];

  constructor({ at, normal: n }: CutPlane, origin: Vec3) {
    const [x, y, z] = Math.abs(n[2]) > 0.9 ? [0, n[2], -n[1]] : [-n[1], n[0], 0];
    const long = Math.hypot(x, y, z);
    this.normal = n;
    this.u = [x / long, y / long, z / long];
    this.v = [n[1] * this.u[2] - n[2] * this.u[1], n[2] * this.u[0] - n[0] * this.u[2], n[0] * this.u[1] - n[1] * this.u[0]];
    this.away = vec3Dot(n, vec3Sub(at, origin));
  }

  take(a0: number, a1: number, b0: number, b1: number): void {
    const { reach } = this;
    reach[0] = Math.min(reach[0], a0);
    reach[1] = Math.max(reach[1], a1);
    reach[2] = Math.min(reach[2], b0);
    reach[3] = Math.max(reach[3], b1);
  }

  /** The place in the plane at these distances along its two directions. */
  at(a: number, b: number): Vec3 {
    const { u, v, normal, away } = this;
    return [u[0] * a + v[0] * b + normal[0] * away, u[1] * a + v[1] * b + normal[1] * away, u[2] * a + v[2] * b + normal[2] * away];
  }

  /** Four corners, with a little room. */
  round(): number[] {
    const [a0, a1, b0, b1] = this.reach;
    const room = Math.max(a1 - a0, b1 - b0) * 0.01;
    return [...this.at(a0 - room, b0 - room), ...this.at(a1 + room, b0 - room), ...this.at(a1 + room, b1 + room), ...this.at(a0 - room, b1 + room)];
  }
}

class Layer {
  /** Of its faces; what lies in two bodies counts twice. */
  area = 0;
  private readonly fills: Float32Array[] = [];
  private readonly lines: Float32Array[] = [];

  constructor(
    private readonly color: Rgba,
    private readonly byHeight: boolean,
    private readonly across: Across,
  ) {}

  /** The pieces of one body or sheet. `turned`: they run the other way round than those of the others. */
  add(ends: Float64Array, closed: boolean, turned: boolean): void {
    const { u, v } = this.across;
    const [ux, uy, uz, vx, vy, vz] = [u[0], u[1], u[2], v[0], v[1], v[2]];
    let a0 = Infinity;
    let a1 = -Infinity;
    let b0 = Infinity;
    let b1 = -Infinity;
    let twice = 0;
    let fromA = 0;
    let fromB = 0;
    for (let i = 0; i < ends.length; i += 3) {
      const a = ends[i] * ux + ends[i + 1] * uy + ends[i + 2] * uz;
      const b = ends[i] * vx + ends[i + 1] * vy + ends[i + 2] * vz;
      if (a < a0) a0 = a;
      if (a > a1) a1 = a;
      if (b < b0) b0 = b;
      if (b > b1) b1 = b;
      if (i % 6 !== 0) twice += fromA * b - fromB * a;
      fromA = a;
      fromB = b;
    }
    this.across.take(a0, a1, b0, b1);
    if (!closed) {
      this.lines.push(Float32Array.from(ends));
      return;
    }
    this.area += Math.abs(twice) / 2;
    const [x, y, z] = this.across.at((a0 + a1) / 2, (b0 + b1) / 2);
    const fill = new Float32Array((ends.length / 2) * 3);
    const first = turned ? 6 : 3;
    const second = 9 - first;
    for (let i = 0, o = 0; i < ends.length; i += 6, o += 9) {
      fill[o] = x;
      fill[o + 1] = y;
      fill[o + 2] = z;
      fill[o + first] = ends[i];
      fill[o + first + 1] = ends[i + 1];
      fill[o + first + 2] = ends[i + 2];
      fill[o + second] = ends[i + 3];
      fill[o + second + 1] = ends[i + 4];
      fill[o + second + 2] = ends[i + 5];
    }
    this.fills.push(fill);
  }

  done(): CutLayer {
    return { color: this.color, byHeight: this.byHeight, fill: joined(this.fills), lines: joined(this.lines) };
  }
}

function joined(arrays: readonly Float32Array[]): Float32Array {
  if (arrays.length === 1) return arrays[0];
  const out = new Float32Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    out.set(a, at);
    at += a.length;
  }
  return out;
}

function placed(coords: Float32Array, m: Mat4, origin: Vec3): Float64Array {
  const out = new Float64Array(coords.length);
  const [xx, xy, xz, yx, yy, yz, zx, zy, zz] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const [dx, dy, dz] = [m[12] - origin[0], m[13] - origin[1], m[14] - origin[2]];
  for (let i = 0; i < coords.length; i += 3) {
    const x = coords[i];
    const y = coords[i + 1];
    const z = coords[i + 2];
    out[i] = xx * x + yx * y + zx * z + dx;
    out[i + 1] = xy * x + yy * y + zy * z + dy;
    out[i + 2] = xz * x + yz * y + zz * z + dz;
  }
  return out;
}

function samePlanes(a: readonly CutPlane[], b: readonly CutPlane[]): boolean {
  return a.length === b.length && a.every(({ at, normal }, i) => sameNumbers(at, b[i].at) && sameNumbers(normal, b[i].normal));
}

function sameParts(a: readonly ScenePart[], b: readonly ScenePart[]): boolean {
  return a.length === b.length && a.every((p, i) => p.mesh === b[i].mesh && !!p.byHeight === !!b[i].byHeight && sameNumbers(p.color, b[i].color) && sameNumbers(p.place, b[i].place));
}

function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a === b) return true;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
