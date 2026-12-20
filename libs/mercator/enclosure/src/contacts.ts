import { flatPolygon, transformDirection, transformPoint, type Mat4, type MeshData, type Vec3 } from '@mintplayer/mercator-view3d';
import type { CaseProblem, CaseProblemKind, CasePost } from './case';
import { boardKey, type BoardName, type PosedBoard } from './poses';
import { circle, hull, pointsOf, type Ring } from './rings';

// What touches what in a case (docs/mercator_multi_board_PRD.md D24). Two convex things are apart when there is a direction in which one ends before the
// other begins, and for flat faces and straight edges it is enough to look in a few directions. Everything on a board is an upright block,
// its plate is cut into blocks with three sides, and what it is compared with is a block or a triangle: so a bought case, which is only
// triangles, needs nothing of its own (D47).

/** How deep two things may be in each other: a board rests on its posts, and a drawing has its roundings. */
export const ALLOWED = 0.1;

type Box3 = readonly [number, number, number, number, number, number];

/** A convex thing: its corners, and the directions of its faces and its edges. */
interface Convex {
  readonly corners: readonly Vec3[];
  readonly faces: readonly Vec3[];
  readonly edges: readonly Vec3[];
  readonly box: Box3;
}

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function unit(a: Vec3): Vec3 | null {
  const length = Math.hypot(a[0], a[1], a[2]);
  return length < 1e-9 ? null : [a[0] / length, a[1] / length, a[2] / length];
}

function boxRound(corners: readonly Vec3[]): Box3 {
  const box: [number, number, number, number, number, number] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const corner of corners) {
    for (const d of [0, 1, 2] as const) {
      box[d] = Math.min(box[d], corner[d]);
      box[d + 3] = Math.max(box[d + 3], corner[d]);
    }
  }
  return box as Box3;
}

/** Directions without their doubles: what points the other way says the same. */
function distinct(directions: readonly (Vec3 | null)[]): Vec3[] {
  const found: Vec3[] = [];
  for (const one of directions) {
    if (one !== null && !found.some((other) => Math.abs(one[0] * other[0] + one[1] * other[1] + one[2] * other[2]) > 1 - 1e-9)) found.push(one);
  }
  return found;
}

/** An upright block of a board, as it stands; a hollow outline counts as full. */
function block(matrix: Mat4, outline: Ring, z0: number, z1: number): Convex {
  const ring = hull(pointsOf(outline));
  const points = pointsOf(ring);
  const corners = points.flatMap(([x, y]) => [transformPoint(matrix, [x, y, z0]), transformPoint(matrix, [x, y, z1])]);
  const up = transformDirection(matrix, [0, 0, 1]);
  const sides = points.map(([x, y], at): Vec3 => {
    const next = points[(at + 1) % points.length];
    return transformDirection(matrix, [next[0] - x, next[1] - y, 0]);
  });
  return { corners, faces: distinct([unit(up), ...sides.map((side) => unit(cross(side, up)))]), edges: distinct([unit(up), ...sides.map(unit)]), box: boxRound(corners) };
}

function triangle(a: Vec3, b: Vec3, c: Vec3): Convex {
  const edges = distinct([unit(minus(b, a)), unit(minus(c, b)), unit(minus(a, c))]);
  const flat = unit(cross(minus(b, a), minus(c, a)));
  return { corners: [a, b, c], faces: flat === null ? [] : distinct([flat, ...edges.map((edge) => unit(cross(flat, edge)))]), edges, box: boxRound([a, b, c]) };
}

const boxesApart = (a: Box3, b: Box3): boolean =>
  a[3] - b[0] <= ALLOWED || b[3] - a[0] <= ALLOWED || a[4] - b[1] <= ALLOWED || b[4] - a[1] <= ALLOWED || a[5] - b[2] <= ALLOWED || b[5] - a[2] <= ALLOWED;

/** How deep two convex things are in each other: the shortest way to pull them apart. 0 when they don't touch, or no deeper than is allowed. */
function depthOf(a: Convex, b: Convex): number {
  if (boxesApart(a.box, b.box)) return 0;
  let least = Infinity;
  const along = (direction: Vec3): boolean => {
    let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y, z] of a.corners) {
      const at = x * direction[0] + y * direction[1] + z * direction[2];
      if (at < a0) a0 = at;
      if (at > a1) a1 = at;
    }
    for (const [x, y, z] of b.corners) {
      const at = x * direction[0] + y * direction[1] + z * direction[2];
      if (at < b0) b0 = at;
      if (at > b1) b1 = at;
    }
    const depth = Math.min(a1 - b0, b1 - a0);
    if (depth < least) least = depth;
    return depth > ALLOWED;
  };
  for (const face of a.faces) if (!along(face)) return 0;
  for (const face of b.faces) if (!along(face)) return 0;
  for (const one of a.edges) {
    for (const other of b.edges) {
      const direction = unit(cross(one, other));
      if (direction !== null && !along(direction)) return 0;
    }
  }
  return least;
}

/** A thing on a board: a part's block or a piece of the plate, and whether it belongs to a plug that goes into another board. */
interface Thing extends Convex {
  readonly part: string;
  readonly plug: boolean;
}

function thingsOf({ matrix, body }: PosedBoard): Thing[] {
  const plugs = new Set(body.connectors.filter(({ inside }) => inside).map(({ designator }) => designator));
  const plate = flatPolygon(body.outlines, 0, true);
  const at = (index: number): number[] => [plate.positions[3 * index], plate.positions[3 * index + 1]];
  const pieces: Thing[] = [];
  for (let i = 0; i + 2 < plate.indices.length; i += 3) {
    const ring = [...at(plate.indices[i]), ...at(plate.indices[i + 1]), ...at(plate.indices[i + 2])];
    pieces.push({ ...block(matrix, ring, 0, body.thickness), part: '', plug: false });
  }
  return [...pieces, ...body.parts.map(({ designator, ring, z0, z1 }): Thing => ({ ...block(matrix, ring, z0, z1), part: designator, plug: plugs.has(designator) }))];
}

/** The triangles of a mesh as convex things, made when something comes near one. */
class Faces {
  private readonly made = new Map<number, Convex>();
  private readonly boxes: Float32Array;

  constructor(private readonly mesh: Pick<MeshData, 'positions' | 'indices'>) {
    const { positions, indices } = mesh;
    this.boxes = new Float32Array(indices.length * 2);
    for (let t = 0; t * 3 < indices.length; t++) {
      for (let d = 0; d < 3; d++) {
        const [a, b, c] = [positions[3 * indices[3 * t] + d], positions[3 * indices[3 * t + 1] + d], positions[3 * indices[3 * t + 2] + d]];
        this.boxes[6 * t + d] = Math.min(a, b, c);
        this.boxes[6 * t + d + 3] = Math.max(a, b, c);
      }
    }
  }

  private convex(t: number): Convex {
    let found = this.made.get(t);
    if (found === undefined) {
      const { positions, indices } = this.mesh;
      const at = (k: number): Vec3 => [positions[3 * indices[3 * t + k]], positions[3 * indices[3 * t + k] + 1], positions[3 * indices[3 * t + k] + 2]];
      this.made.set(t, (found = triangle(at(0), at(1), at(2))));
    }
    return found;
  }

  depth(thing: Convex): number {
    const { boxes } = this;
    const [x0, y0, z0, x1, y1, z1] = thing.box;
    let deepest = 0;
    const touched: Convex[] = [];
    for (let t = 0, i = 0; i < boxes.length; t++, i += 6) {
      if (boxes[i] >= x1 || boxes[i + 3] <= x0 || boxes[i + 1] >= y1 || boxes[i + 4] <= y0 || boxes[i + 2] >= z1 || boxes[i + 5] <= z0) continue;
      const face = this.convex(t);
      const depth = touching(thing, face);
      if (depth === 0) continue;
      deepest = Math.max(deepest, depth);
      touched.push(face);
    }
    // A file can cut a flat wall into small triangles, and out of one of those the way is always short: the wall is what counts.
    for (const { corners, faces } of wallsOf(touched)) deepest = Math.max(deepest, touching(thing, { corners, faces, edges: [], box: boxRound(corners) }));
    return deepest;
  }
}

const rounded = (value: number): number => Math.round(value * 1e3) / 1e3 + 0;

/** The flat pieces of surface that some triangles make together: those in one plane that hang together by their corners. */
function wallsOf(triangles: readonly Convex[]): { readonly corners: readonly Vec3[]; readonly faces: readonly Vec3[] }[] {
  const planes = new Map<string, Convex[]>();
  for (const one of triangles) {
    const [flat] = one.faces;
    if (flat === undefined) continue;
    const way = (flat.find((value) => Math.abs(value) > 1e-6) ?? 1) < 0 ? -1 : 1;
    const key = [...flat.map((value) => rounded(way * value)), rounded(way * (flat[0] * one.corners[0][0] + flat[1] * one.corners[0][1] + flat[2] * one.corners[0][2]))].join();
    planes.set(key, [...(planes.get(key) ?? []), one]);
  }
  return [...planes.values()].flatMap((all) => {
    const walls: { corners: Vec3[]; faces: readonly Vec3[]; names: Set<string> }[] = [];
    for (const { corners, faces } of all) {
      const names = corners.map((corner) => corner.map(rounded).join());
      const joined = walls.filter((wall) => names.some((name) => wall.names.has(name)));
      for (const wall of joined) walls.splice(walls.indexOf(wall), 1);
      walls.push({ corners: [...corners, ...joined.flatMap((wall) => wall.corners)], faces: faces.slice(0, 1), names: new Set([...names, ...joined.flatMap((wall) => [...wall.names])]) });
    }
    return walls.filter(({ corners }) => corners.length > 3);
  });
}

/** A thing against a triangle, whose box can be flat. */
function touching(thing: Convex, face: Convex): number {
  return depthOf(thing, { ...face, box: [face.box[0] - 1, face.box[1] - 1, face.box[2] - 1, face.box[3] + 1, face.box[4] + 1, face.box[5] + 1] });
}

const middle = ([x0, y0, z0, x1, y1, z1]: Box3): Vec3 => [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];

export interface ContactInput {
  readonly boards: readonly PosedBoard[];
  readonly case: Pick<MeshData, 'positions' | 'indices'> | null;
  readonly lid: Pick<MeshData, 'positions' | 'indices'> | null;
  readonly posts: readonly CasePost[];
}

/** Everything that is where something else is: one finding for each part, and one for two boards that are in each other. */
export function contacts({ boards, case: body, lid, posts }: ContactInput): CaseProblem[] {
  const found: CaseProblem[] = [];
  const all = boards.map((board) => ({ board, name: { design: board.design, board: board.board } satisfies BoardName, things: thingsOf(board) }));
  const pillars = posts.map(({ x, y, radius, z1 }) => block(Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1), circle(x, y, radius, 16), 0, z1));
  const surfaces = ([['touches-case', body], ['touches-lid', lid]] as const).flatMap(([kind, mesh]) => (mesh === null ? [] : [{ kind, faces: new Faces(mesh) }]));

  for (const { name, things } of all) {
    const worst = new Map<string, CaseProblem>();
    const note = (kind: CaseProblemKind, thing: Thing, amount: number): void => {
      const key = `${kind}/${thing.part}`;
      if (amount > 0 && amount > (worst.get(key)?.amount ?? 0)) worst.set(key, { kind, board: name, part: thing.part, amount, at: middle(thing.box) });
    };
    for (const thing of things) {
      // A post is part of the case: what stands in its way is said as that, once.
      const inPost = thing.part === '' ? 0 : Math.max(0, ...pillars.map((pillar) => depthOf(thing, pillar)));
      note('touches-post', thing, inPost);
      for (const { kind, faces } of surfaces) if (kind === 'touches-lid' || inPost === 0) note(kind, thing, faces.depth(thing));
    }
    found.push(...worst.values());
  }

  all.forEach((one, i) => {
    for (const other of all.slice(i + 1)) {
      const together = one.board.group === other.board.group;
      let deepest: CaseProblem | null = null;
      const pairs = new Set<string>();
      for (const a of one.things) {
        for (const b of other.things) {
          // Two plugs of boards that are plugged together are meant to be in each other.
          if (together && a.plug && b.plug) continue;
          const amount = depthOf(a, b);
          if (amount === 0) continue;
          pairs.add(`${a.part}/${b.part}`);
          if (amount > (deepest?.amount ?? 0)) deepest = { kind: 'touches-board', board: one.name, part: a.part, other: { ...other.name, part: b.part }, amount, at: middle(a.box) };
        }
      }
      if (deepest !== null) found.push({ ...(deepest as CaseProblem), count: pairs.size });
    }
  });
  return found;
}

/** The same for every run, whatever the order of the boards. */
export const problemKey = ({ kind, board, part, other }: CaseProblem): string =>
  [kind, board === undefined ? '' : boardKey(board), part ?? '', other === undefined ? '' : `${boardKey(other)}/${other.part}`].join('|');
