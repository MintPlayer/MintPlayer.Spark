import { describe, expect, it } from 'vitest';
import { cutPlanes, planesIn } from './cut';
import { cutBodies, cutMesh, cutPieces, isClosedMesh, isInsideOut } from './cut-faces';
import { cutFaces } from './cut-painter';
import { mat4Identity, mat4Multiply, mat4RotateZ, mat4Translate, vec3Dot, vec3Normalize, type Mat4, type Rgba, type Vec3 } from './math';
import { box, extrudePolygon, mergeMeshes, tube, type MeshData } from './mesh';
import { NodeSource } from './source';
import { SceneNode } from './scene';

const plane = (at: Vec3, normal: Vec3): Float64Array => planesIn(cutPlanes([{ kind: 'plane', at, normal }]), mat4Identity());
const colored = (mesh: MeshData, color: readonly number[]): MeshData => ({ ...mesh, colors: Float32Array.from({ length: (mesh.positions.length / 3) * 4 }, (_, i) => color[i % 4]) });
/** One triangle of a mesh less. */
const opened = (mesh: MeshData): MeshData => ({ ...mesh, indices: mesh.indices.slice(3) });

/** How often the pieces go round a place in the plane z = `z`: what the graphics card counts, by the angles to their ends. */
function timesRound(pieces: Float32Array, x: number, y: number): number {
  let turned = 0;
  for (let i = 0; i < pieces.length; i += 6) {
    const [ax, ay, bx, by] = [pieces[i] - x, pieces[i + 1] - y, pieces[i + 3] - x, pieces[i + 4] - y];
    turned += Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
  }
  return Math.round(turned / (2 * Math.PI));
}

/** The ends of the pieces that no other piece starts at. */
function loose(pieces: Float32Array): number {
  const ends = new Map<string, number>();
  for (let i = 0; i < pieces.length; i += 3) {
    const key = [pieces[i], pieces[i + 1], pieces[i + 2]].join();
    ends.set(key, (ends.get(key) ?? 0) + (i % 6 === 0 ? 1 : -1));
  }
  return [...ends.values()].filter((n) => n !== 0).length;
}

function flatPieces(mesh: MeshData, z: number, normal: Vec3 = [0, 0, 1]): Float32Array {
  return Float32Array.from(cutMesh(mesh, plane([0, 0, z], normal)).flatMap(({ pieces }) => [...pieces]));
}

/** The same count for triangles that all have their first corner in the middle of their body. */
function timesFilled(fill: Float32Array, x: number, y: number): number {
  let times = 0;
  for (let i = 0; i < fill.length; i += 9) {
    const side = (a: number, b: number): number => (fill[i + a] - x) * (fill[i + b + 1] - y) - (fill[i + a + 1] - y) * (fill[i + b] - x);
    const [p, q, r] = [side(0, 3), side(3, 6), side(6, 0)];
    if (p > 0 && q > 0 && r > 0) times++;
    if (p < 0 && q < 0 && r < 0) times--;
  }
  return times;
}

function faces(things: readonly { mesh: MeshData; color?: Rgba; place?: Mat4 }[], at: Vec3, normal: Vec3 = [0, 0, 1]) {
  const root = new SceneNode();
  for (const { mesh, color, place } of things) {
    const node = new SceneNode();
    node.mesh = mesh;
    node.color = color ?? [1, 1, 1, 1];
    if (place) node.matrix = place;
    root.add(node);
  }
  const planes = cutPlanes([{ kind: 'plane', at, normal }]);
  const parts = new NodeSource(root).ask().parts;
  return cutFaces(parts, planes);
}

describe('the pieces of a cut', () => {
  it('go round a body, and round its holes the other way', () => {
    const plate = extrudePolygon([[0, 0, 10, 0, 10, 6, 0, 6], [2, 2, 2, 4, 4, 4, 4, 2]], 0, 1.6);
    const pieces = flatPieces(plate, 0.7);
    expect(loose(pieces)).toBe(0);
    expect(timesRound(pieces, 8, 3)).not.toBe(0);
    expect([timesRound(pieces, 3, 3), timesRound(pieces, 12, 3), timesRound(pieces, -1, 3)]).toEqual([0, 0, 0]);
    for (let i = 2; i < pieces.length; i += 3) expect(pieces[i]).toBeCloseTo(0.7, 5);
  });

  it('count a place in two bodies twice, so that it stays filled', () => {
    const pieces = flatPieces(mergeMeshes([box([0, 0, 0], [4, 4, 4]), box([2, 2, 1], [6, 6, 3])]), 2);
    const times = [timesRound(pieces, 1, 1), timesRound(pieces, 3, 3), timesRound(pieces, 5, 5), timesRound(pieces, 5, 1)];
    expect(times.map(Math.abs)).toEqual([1, 2, 1, 0]);
  });

  it('run the other way round when the other side goes', () => {
    const [up, down] = [flatPieces(box([0, 0, 0], [2, 2, 2]), 1), flatPieces(box([0, 0, 0], [2, 2, 2]), 1, [0, 0, -1])];
    expect(timesRound(up, 1, 1)).toBe(-timesRound(down, 1, 1));
  });

  it('fit together in any direction, through corners as well', () => {
    const rod = tube(3, 2, 1.5, 0.5, -1, 7, 24);
    for (const [at, normal] of [[[3, 2, 1], [0.3, 0.5, 0.8]], [[3, 2, 1], [1, 0, 0]], [[0, 0, 7], [0, 0, 1]], [[0, 0, -1], [0, 0, 1]]] as [Vec3, Vec3][]) {
      const pieces = cutPieces(rod, cutBodies(rod)[0].triangles, plane(at, normal));
      expect(loose(pieces)).toBe(0);
    }
  });

  it('are nothing for a plane beside it, and for one that lies on its top', () => {
    const block = box([0, 0, 0], [2, 2, 2]);
    expect(flatPieces(block, 3)).toHaveLength(0);
    expect(flatPieces(block, 2)).toHaveLength(0);
  });
});

describe('a mesh taken apart', () => {
  it('fills each body beside a loose face, in its own colour', () => {
    const [red, blue] = [[1, 0, 0, 1], [0, 0, 1, 1]];
    const mesh = mergeMeshes([colored(box([0, 0, 0], [1, 1, 1]), red), colored(box([5, 0, 0], [6, 1, 1]), blue), colored(box([9, 0, 0], [10, 1, 1]), red), colored(opened(box([12, 0, 0], [13, 1, 1])), blue)]);
    const bodies = cutBodies(mesh).map(({ triangles, closed, color }) => ({ triangles: triangles.length, closed, color }));
    expect(bodies).toEqual([
      { triangles: 12, closed: true, color: red },
      { triangles: 12, closed: true, color: blue },
      { triangles: 12, closed: true, color: red },
      { triangles: 11, closed: false, color: blue },
    ]);
    expect(isClosedMesh(mesh)).toBe(false);
    expect(cutBodies(mesh)).toBe(cutBodies(mesh));
  });

  it('gives a body of several colours the one that covers most of it', () => {
    const mesh = colored(box([0, 0, 0], [4, 4, 1]), [0.2, 0.2, 0.2, 1]);
    const [a, b, c] = mesh.indices;
    for (const corner of [a, b, c]) mesh.colors!.set([1, 1, 1, 1], corner * 4);
    const [body, ...more] = cutBodies(mesh);
    expect(more).toEqual([]);
    expect(body.color!.map((v) => +v.toFixed(3))).toEqual([0.2, 0.2, 0.2, 1]);
  });

  it('knows a body from a sheet, also when -0 and 0 meet in it, and nothing from either', () => {
    const block = box([0, 0, 0], [2, 2, 2]);
    expect(isClosedMesh(block)).toBe(true);
    let flipped = false;
    const positions = block.positions.map((v) => (v === 0 && (flipped = !flipped) ? -0 : v));
    expect(isClosedMesh({ ...block, positions })).toBe(true);
    expect(isClosedMesh(opened(block))).toBe(false);
    expect(isClosedMesh({ positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0) })).toBe(false);
  });
});

describe('the faces of a cut', () => {
  const [green, gold]: Rgba[] = [[0, 0.4, 0.1, 1], [0.8, 0.7, 0.3, 1]];

  it('lie in the plane, inside its four corners', () => {
    for (const normal of [[0, 0, 1], [1, 0, 0], [0.2, -0.7, 0.4]] as Vec3[]) {
      const at: Vec3 = [3, 3, 6];
      const { origin, faces: [{ round, layers: [{ fill, lines }] }] } = faces([{ mesh: box([1, 2, 3], [5, 4, 9]) }], at, normal);
      expect(lines).toHaveLength(0);
      const corner = (from: ArrayLike<number>, i: number): Vec3 => [from[i * 3] + origin[0], from[i * 3 + 1] + origin[1], from[i * 3 + 2] + origin[2]];
      const less = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
      for (let i = 0; i < 4; i++) expect(vec3Dot(vec3Normalize(normal), less(corner(round, i), at))).toBeCloseTo(0, 5);
      const [side, up] = [less(corner(round, 1), corner(round, 0)), less(corner(round, 3), corner(round, 0))];
      for (let i = 0; i < fill.length / 3; i++) {
        const p = less(corner(fill, i), corner(round, 0));
        expect(vec3Dot(vec3Normalize(normal), less(corner(fill, i), at))).toBeCloseTo(0, 5);
        for (const axis of [side, up]) {
          const part = vec3Dot(p, axis) / vec3Dot(axis, axis);
          expect(part).toBeGreaterThan(0);
          expect(part).toBeLessThan(1);
        }
      }
    }
  });

  it('come per colour, the smaller one last, and a sheet as a line', () => {
    const sheet = box([0, 0, 0], [10, 6, 2]);
    const { faces: [{ layers }] } = faces(
      [
        { mesh: box([2, 2, -1], [3, 3, 4]), color: gold },
        { mesh: box([0, 0, 0], [10, 6, 2]), color: green },
        { mesh: box([7, 2, -1], [8, 3, 4]), color: gold },
        { mesh: { ...sheet, indices: sheet.indices.slice(6) }, color: [1, 0, 0, 1] },
      ],
      [0, 0, 1],
    );
    expect(layers.map(({ color, fill, lines }) => [color, fill.length > 0, lines.length > 0])).toEqual([
      [green, true, false],
      [gold, true, false],
      [[1, 0, 0, 1], false, true],
    ]);
  });

  it('stay filled where bodies overlap, one of them mirrored or wound the wrong way round', () => {
    const block = box([0, 0, 0], [4, 4, 4]);
    const wrong: MeshData = { ...block, indices: block.indices.map((_, i, all) => all[i - (i % 3) + (2 - (i % 3))]) };
    expect([isInsideOut(block), isInsideOut(wrong)]).toEqual([false, true]);
    const mirrored = mat4Multiply(mat4Translate(6, 2, 0), Float64Array.from([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    for (const other of [{ mesh: block, place: mirrored }, { mesh: wrong, place: mat4Translate(2, 2, 0) }]) {
      const { origin, faces: [{ layers }] } = faces([{ mesh: block }, other], [0, 0, 2]);
      expect(layers).toHaveLength(1);
      const times = (x: number, y: number): number => Math.abs(timesFilled(layers[0].fill, x - origin[0], y - origin[1]));
      expect([times(1.1, 1.2), times(3.1, 3.2), times(5.1, 5.2), times(5.1, 1.2)]).toEqual([1, 2, 1, 0]);
    }
  });

  it('keep their shape far from 0, turned', () => {
    const place = mat4Multiply(mat4Translate(150_000_000, 170_000_000, 20_000), mat4RotateZ(0.5));
    const { origin, faces: [{ layers: [{ fill }] }] } = faces([{ mesh: box([0, 0, 0], [40, 10, 5]), place }], [150_000_000, 170_000_000, 20_002]);
    const area = (): number => {
      let twice = 0;
      for (let i = 0; i < fill.length; i += 9) twice += (fill[i + 3] - fill[i]) * (fill[i + 7] - fill[i + 1]) - (fill[i + 4] - fill[i + 1]) * (fill[i + 6] - fill[i]);
      return Math.abs(twice / 2);
    };
    expect(area()).toBeCloseTo(400, 3);
    expect(fill[2] + origin[2]).toBeCloseTo(20_002, 5);
  });

  it('are none beside the plane', () => {
    expect(faces([{ mesh: box([0, 0, 0], [1, 1, 1]) }], [0, 0, 5]).faces).toEqual([]);
  });
});
