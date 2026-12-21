import { type Body, type Vec3, topologyOf } from './body';
import type { Facing, ViewLine } from './lines';

// Bodies and views for the tests, made without any other library.

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A view along a direction, with z up, or y up from straight above and below. */
export function facing(along: Vec3, origin: Vec3 = [0, 0, 0]): Facing {
  const forward = unit(along);
  const right = unit(cross(forward, Math.abs(forward[2]) > 0.999 ? [0, 1, 0] : [0, 0, 1]));
  return { right, up: cross(right, forward), forward, origin };
}
export const FRONT = facing([0, 1, 0]);
export const TOP = facing([0, 0, -1]);
export const ISO = facing([-1, 1, -1]);

export const placedAt = (x: number, y: number, z: number, turn = 0): Float64Array =>
  Float64Array.from([Math.cos(turn), Math.sin(turn), 0, 0, -Math.sin(turn), Math.cos(turn), 0, 0, 0, 0, 1, 0, x, y, z, 1]);

export function bodyOf(name: string, triangles: readonly (readonly Vec3[])[], place?: Float64Array): Body {
  return { name, positions: Float32Array.from(triangles.flat(2)), indices: Uint32Array.from({ length: triangles.length * 3 }, (_, i) => i), ...(place ? { place } : {}) };
}

export function boxBody(name: string, [x0, y0, z0]: Vec3, [x1, y1, z1]: Vec3, place?: Float64Array): Body {
  const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): Vec3[][] => [[a, b, c], [a, c, d]];
  return bodyOf(
    name,
    [
      ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
      ...quad([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0]),
      ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
      ...quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]),
      ...quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]),
      ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
    ],
    place,
  );
}

/** Standing on z0, solid when `inner` is 0. */
export function tubeBody(name: string, x: number, y: number, outer: number, inner: number, z0: number, z1: number, segments = 48, place?: Float64Array): Body {
  const at = (r: number, i: number, z: number): Vec3 => [x + r * Math.cos((2 * Math.PI * i) / segments), y + r * Math.sin((2 * Math.PI * i) / segments), z];
  const triangles: Vec3[][] = [];
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    triangles.push([at(outer, i, z0), at(outer, j, z0), at(outer, j, z1)], [at(outer, i, z0), at(outer, j, z1), at(outer, i, z1)]);
    if (inner === 0) triangles.push([[x, y, z1], at(outer, i, z1), at(outer, j, z1)], [[x, y, z0], at(outer, j, z0), at(outer, i, z0)]);
    else {
      triangles.push([at(inner, j, z0), at(inner, i, z0), at(inner, i, z1)], [at(inner, j, z0), at(inner, i, z1), at(inner, j, z1)]);
      triangles.push([at(outer, i, z1), at(outer, j, z1), at(inner, j, z1)], [at(outer, i, z1), at(inner, j, z1), at(inner, i, z1)]);
      triangles.push([at(outer, j, z0), at(outer, i, z0), at(inner, i, z0)], [at(outer, j, z0), at(inner, i, z0), at(inner, j, z0)]);
    }
  }
  return bodyOf(name, triangles, place);
}

/** How deep a piece of a line lies, worked out again from the body itself. */
export function depthOf(bodies: readonly Body[], { forward, origin }: Facing): (line: ViewLine, t: number) => number {
  return ({ body, edge, from, to }, t) => {
    const { positions, place } = bodies[body];
    const { ends } = topologyOf(bodies[body]);
    const m = place ?? placedAt(0, 0, 0);
    const [a, b] = [0, 1].map((k) => {
      const i = ends[edge * 2 + k] * 3;
      const p = [0, 1, 2].map((r) => m[r] * positions[i] + m[4 + r] * positions[i + 1] + m[8 + r] * positions[i + 2] + (m[12 + r] - origin[r]));
      return p[0] * forward[0] + p[1] * forward[1] + p[2] * forward[2];
    });
    const at = from + t * (to - from);
    return a + at * (b - a);
  };
}
