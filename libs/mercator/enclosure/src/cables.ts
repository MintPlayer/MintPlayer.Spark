import { transformDirection, transformPoint, vec3Add, vec3Cross, vec3Dot, vec3Length, vec3Normalize, vec3Scale, vec3Sub, type Mat4, type MeshData, type Vec3 } from '@mintplayer/mercator-view3d';

// A cable between two plugs, as a simple band (docs/mercator_multi_board_PRD.md D23): it goes up out of one, or out of its side, bends over, and comes down
// on the other. With its length known it hangs as wide as that length makes it.

export interface CableEnd {
  readonly at: Vec3;
  /** The way it leaves the plug. */
  readonly up: Vec3;
  /** Along the plug's pins, from contact 1 on: the band lies across it. */
  readonly along: Vec3;
}

/** Where a cable leaves a plug on a board, in the board's own coordinates. */
export interface PlugFace {
  readonly x: number;
  readonly y: number;
  readonly top: number;
  readonly below: boolean;
  readonly along: readonly [number, number];
  /** The way along the board it leaves; without it, it goes up from the board. */
  readonly out?: readonly [number, number];
}

/** Where a cable leaves a plug: above the middle of its body, on the side of the board the plug is on, or out of its side. */
export function cableEnd(matrix: Mat4, { x, y, top, below, along, out }: PlugFace): CableEnd {
  return {
    at: transformPoint(matrix, [x, y, top]),
    up: vec3Normalize(transformDirection(matrix, out === undefined ? [0, 0, below ? -1 : 1] : [out[0], out[1], 0])),
    along: vec3Normalize(transformDirection(matrix, [along[0], along[1], 0])),
  };
}

const STEPS = 32;
/** A ribbon cable's. */
const THICK = 0.9;

type Curve = readonly [Vec3, Vec3, Vec3, Vec3];

function curvePoint([a, b, c, d]: Curve, t: number): Vec3 {
  const s = 1 - t;
  const [p, q, r, u] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  return [p * a[0] + q * b[0] + r * c[0] + u * d[0], p * a[1] + q * b[1] + r * c[1] + u * d[1], p * a[2] + q * b[2] + r * c[2] + u * d[2]];
}

const lengthOf = (curve: Curve): number => {
  let [length, before] = [0, curve[0]];
  for (let i = 1; i <= STEPS; i++) {
    const at = curvePoint(curve, i / STEPS);
    length += vec3Length(vec3Sub(at, before));
    before = at;
  }
  return length;
};

/** The way of a cable: as short as its bends allow, or as wide as its length asks. */
function wayOf(from: CableEnd, to: CableEnd, length: number): Curve {
  const way = (pull: number): Curve => [from.at, vec3Add(from.at, vec3Scale(from.up, pull)), vec3Add(to.at, vec3Scale(to.up, pull)), to.at];
  const apart = vec3Length(vec3Sub(to.at, from.at));
  let [low, high] = [Math.max(8, apart / 3), Math.max(8, apart / 3)];
  if (length <= lengthOf(way(low))) return way(low);
  while (lengthOf(way(high)) < length) high *= 2;
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (lengthOf(way(middle)) < length) low = middle;
    else high = middle;
  }
  return way(low);
}

/** The band between two ends, `width` wide; a `length` of 0 is not known. Closed, with its faces outwards. */
export function cableBand(from: CableEnd, to: CableEnd, width: number, length = 0, thickness = THICK): MeshData {
  const curve = wayOf(from, to, length);
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  // The other end's contact 1 may lie the other way round: the band then turns over on its way, as a real one does.
  let across = from.along;
  const sections = Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = i / STEPS;
    const at = curvePoint(curve, t);
    const ahead = vec3Normalize(vec3Sub(curvePoint(curve, Math.min(1, t + 0.01)), curvePoint(curve, Math.max(0, t - 0.01))));
    const wanted = vec3Add(vec3Scale(from.along, 1 - t), vec3Scale(to.along, t));
    const flat = vec3Sub(wanted, vec3Scale(ahead, vec3Dot(wanted, ahead)));
    // Where the two ends say opposite things, it goes on as it went.
    if (vec3Length(flat) > 0.2) across = vec3Normalize(flat);
    const up = vec3Normalize(vec3Cross(ahead, across));
    const side = vec3Scale(vec3Normalize(vec3Cross(up, ahead)), width / 2);
    const thick = vec3Scale(up, thickness / 2);
    const corner = (s: number, u: number): Vec3 => vec3Add(at, vec3Add(vec3Scale(side, s), vec3Scale(thick, u)));
    return { corners: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)] };
  });
  const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): void => {
    const normal = vec3Normalize(vec3Cross(vec3Sub(b, a), vec3Sub(d, a)));
    const first = positions.length / 3;
    for (const corner of [a, b, c, d]) {
      positions.push(...corner);
      normals.push(...normal);
    }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };
  for (let i = 0; i < STEPS; i++) {
    const [one, next] = [sections[i].corners, sections[i + 1].corners];
    for (let k = 0; k < 4; k++) quad(one[k], one[(k + 1) % 4], next[(k + 1) % 4], next[k]);
  }
  const [first, last] = [sections[0].corners, sections[STEPS].corners];
  quad(first[3], first[2], first[1], first[0]);
  quad(last[0], last[1], last[2], last[3]);
  return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: Uint32Array.from(indices) };
}
