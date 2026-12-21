import { describe, expect, it } from 'vitest';
import { cameraAxes, createCamera, facingCamera, viewCamera } from './camera';
import { cutPlanes, staysAfter, type Cut } from './cut';
import { lookAt } from './look';
import { cutGrips, cutOnSurface, cutOutline, flipped, numbersOf, stretchedCut, withNumbers, withThickness } from './cut-shape';
import { mat4Translate, vec3Dot, vec3Normalize, type Vec3 } from './math';
import { box, type MeshData } from './mesh';
import { keptRay, nearestOnLine } from './ray';
import { SceneNode, raycast } from './scene';
import { NodeSource, drawingOrder, rayOnParts } from './source';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, digits = 6): void => {
  expect(a).toHaveLength(b.length);
  for (let i = 0; i < b.length; i++) expect(a[i]).toBeCloseTo(b[i], digits);
};
const level = (z: number): Extract<Cut, { kind: 'plane' }> => ({ kind: 'plane', at: [0, 0, z], normal: [0, 0, 1] });
const nodeOf = (mesh: MeshData, name = ''): SceneNode => Object.assign(new SceneNode(), { mesh, name });

describe('a ray in a cut scene', () => {
  const block = nodeOf(box([0, 0, 0], [10, 10, 10]), 'block');
  const root = new SceneNode();
  root.add(block);
  const down: [Vec3, Vec3] = [[5, 5, 100], [0, 0, -1]];

  it('meets the cut face, which looks the way of what is gone', () => {
    const hit = raycast(root, ...down, cutPlanes([level(4)]))!;
    near(hit.point, [5, 5, 4]);
    near(hit.normal, [0, 0, 1]);
    expect(hit.distance).toBeCloseTo(96);
    expect(hit.node).toBe(block);
    near(raycast(root, ...down)!.point, [5, 5, 10]);
  });

  it('goes through what is taken away, and past a body that is gone', () => {
    const under = nodeOf(box([0, 0, -5], [10, 10, -4]), 'under');
    root.add(under);
    expect(raycast(root, ...down, cutPlanes([level(-2)]))!.node).toBe(under);
    root.remove(under);
    expect(raycast(root, ...down, cutPlanes([level(-2)]))).toBeNull();
  });

  it('meets what is behind a sheet or an open body, which has no cut face', () => {
    const mesh = box([0, 0, 0], [10, 10, 10]);
    const open = new SceneNode();
    // Without its bottom and top, which are its first or last triangles: seen from above there is nothing left to meet.
    const upright = [...Array(mesh.indices.length / 3).keys()].filter((t) => Math.abs(mesh.normals[mesh.indices[t * 3] * 3 + 2]) < 0.5);
    open.add(nodeOf({ ...mesh, indices: Uint32Array.from(upright.flatMap((t) => [...mesh.indices.slice(t * 3, t * 3 + 3)])) }));
    expect(raycast(open, ...down, cutPlanes([level(4)]))).toBeNull();
  });

  it('meets a handle also where the scene is gone', () => {
    const handles = root.add(new SceneNode());
    handles.uncut = true;
    const handle = handles.add(nodeOf(box([4, 4, 20], [6, 6, 22])));
    expect(raycast(root, ...down, cutPlanes([level(4)]))!.node).toBe(handle);
    root.remove(handles);
  });

  it('meets what a source gave as it meets nodes', () => {
    const parts = new NodeSource(root).ask().parts;
    for (const cut of [[], cutPlanes([level(4)]), cutPlanes([level(-2)])]) {
      const [a, b] = [raycast(root, ...down, cut), rayOnParts(parts, ...down, cut)];
      expect(b === null).toBe(a === null);
      if (a !== null) near(b!.point, a.point);
    }
  });

  it('keeps one piece of a ray, or none', () => {
    const slab = cutPlanes([{ kind: 'slice', at: [0, 0, 5], normal: [0, 0, 1], thickness: 2 }]);
    expect(keptRay(slab, [0, 0, 10], [0, 0, -1])).toMatchObject({ from: 4, to: 6, through: [0, 0, 1] });
    expect(keptRay(slab, [0, 0, 10], [1, 0, 0])).toBeNull();
    expect(keptRay(slab, [0, 0, 10], [0, 0, 1])).toBeNull();
    expect(keptRay(slab, [0, 0, 5], [1, 0, 0])).toEqual({ from: 0, to: Infinity, through: null });
  });
});

describe('a cut in the hand', () => {
  const slice: Cut = { kind: 'slice', at: [1, 2, 3], normal: [0, 0, 2], thickness: 4 };
  const block: Cut = { kind: 'box', center: [0, 0, 0], size: [10, 4, 2], turn: Math.PI / 2 };

  it('moves along its own direction', () => {
    const [grip, ...more] = cutGrips({ kind: 'plane', at: [1, 2, 3], normal: [0, 3, 0] });
    expect(more).toEqual([]);
    near(grip.along, [0, 1, 0]);
    expect(grip.moved(5)).toMatchObject({ at: [1, 7, 3], normal: [0, 3, 0] });
  });

  it('gets thicker from its middle, and never thinner than something', () => {
    const [, side] = cutGrips(slice);
    near(side.at, [1, 2, 5]);
    expect(side.moved(1)).toMatchObject({ at: [1, 2, 3], thickness: 6 });
    expect((side.moved(-50) as { thickness: number }).thickness).toBeGreaterThan(0);
  });

  it('has a grip on each side of a box, and the side across from it stays', () => {
    const grips = cutGrips(block);
    expect(grips).toHaveLength(6);
    for (const grip of grips) {
      const across = grips.find(({ along }) => vec3Dot(along, grip.along) < -0.99)!;
      for (const by of [3, -100]) {
        const moved = cutGrips(grip.moved(by));
        near(moved.find(({ along }) => vec3Dot(along, across.along) > 0.99)!.at, across.at);
        // It never turns inside out.
        const now = moved.find(({ along }) => vec3Dot(along, grip.along) > 0.99)!.at;
        expect(vec3Dot(grip.along, now)).toBeGreaterThan(vec3Dot(grip.along, across.at));
      }
    }
  });

  it('follows a pointer along its line, but not one that looks along it', () => {
    near(nearestOnLine([0, 0, 0], [0, 0, 1], [10, 0, 7], [-1, 0, 0])!, [0, 0, 7]);
    near(nearestOnLine([0, 0, 0], [0, 0, 1], [10, 3, 7], [-Math.SQRT1_2, 0, -Math.SQRT1_2])!, [0, 0, -3]);
    expect(nearestOnLine([0, 0, 0], [0, 0, 1], [1, 0, 7], [0, 0, -1])).toBeNull();
  });

  it('shows a frame round all that is cut, or the twelve edges of a box', () => {
    const shown = { min: [100, 100, 0] as Vec3, max: [110, 104, 6] as Vec3 };
    for (const normal of [[0, 0, 1], [1, 0, 0], [1, 1, 1]] as Vec3[]) {
      const lines = cutOutline({ kind: 'plane', at: [105, 102, 3], normal }, shown, [100, 100, 0]);
      expect(lines).toHaveLength(4 * 6);
      for (let i = 0; i < lines.length; i += 3) expect(vec3Dot(normal, [lines[i] - 5, lines[i + 1] - 2, lines[i + 2] - 3])).toBeCloseTo(0, 4);
    }
    expect(cutOutline(slice, shown, [0, 0, 0])).toHaveLength(8 * 6);
    const edges = cutOutline(block, shown, [0, 0, 0]);
    expect(edges).toHaveLength(12 * 6);
    // Turned a quarter, its long side lies along y.
    expect(Math.max(...edges.filter((_, i) => i % 3 === 1))).toBeCloseTo(5);
  });
});

describe('a cut on what was pointed at', () => {
  const on = (normal: Vec3, guessed?: boolean) => ({ point: [1, 2, 30] as Vec3, normal: vec3Normalize(normal), distance: 5, guessed });

  it('follows a face, but not the hair that it is off level', () => {
    expect(cutOnSurface(on([1e-7, 0, 1]))).toEqual({ kind: 'plane', at: [1, 2, 30], normal: [0, 0, 1] });
    near((cutOnSurface(on([0.02, 0, 1])) as { normal: Vec3 }).normal, vec3Normalize([0.02, 0, 1]));
  });

  it('is level on nearly level ground of points and upright on a wall of them, and slopes with a roof', () => {
    const normalOf = (normal: Vec3, times = 1): Vec3 => (cutOnSurface(on(normal, true), times) as { normal: Vec3 }).normal;
    expect([normalOf([0.02, -0.05, 1]), normalOf([0.02, 0, -1])]).toEqual([[0, 0, 1], [0, 0, -1]]);
    near(normalOf([3, 4, 0.4]), [0.6, 0.8, 0]);
    near(normalOf([0, -1, 1]), vec3Normalize([0, -1, 1]));
    // Shown ten times as high, the same ground looks as steep as a roof.
    expect(normalOf([-0.5, 0, 1], 10)).toEqual([0, 0, 1]);
    expect((cutOnSurface(on([-0.5, 0, 1], true), 10) as { at: Vec3 }).at).toEqual([1, 2, 3]);
  });
});

describe('the numbers of a cut', () => {
  it('say how high a level plane lies, whichever side goes', () => {
    expect(numbersOf(level(40))).toEqual({ position: 40, tilt: 0, turn: 0 });
    const under = flipped(level(40)) as Extract<Cut, { kind: 'plane' }>;
    expect(numbersOf(under).position).toBe(40);
    expect(staysAfter(cutPlanes([under]), [0, 0, 41])).toBe(true);
    expect(withNumbers(under, { position: 12 }).at[2]).toBeCloseTo(12);
    expect(staysAfter(cutPlanes([withNumbers(under, { position: 12 })]), [0, 0, 13])).toBe(true);
  });

  it('turn a plane round the place that it is held by, and read back the same', () => {
    const cut: Extract<Cut, { kind: 'plane' }> = { kind: 'plane', at: [5, 6, 7], normal: [0, 0, 1] };
    const leaning = withNumbers(cut, { tilt: 90 });
    near(leaning.normal, [1, 0, 0]);
    const turned = withNumbers(leaning, { turn: 30 });
    expect(turned.at).toEqual(cut.at);
    const { tilt, turn, position } = numbersOf(turned);
    near([tilt, turn], [90, 30]);
    expect(position).toBeCloseTo(5 * Math.cos(Math.PI / 6) + 6 * Math.sin(Math.PI / 6));
  });

  it('make a slice of a plane, and a plane of a slice', () => {
    const slice = withThickness(level(3), 2);
    expect(slice).toMatchObject({ kind: 'slice', thickness: 2, at: [0, 0, 3] });
    expect(withThickness(slice, null)).toEqual(level(3));
    expect(flipped(slice)).toBe(slice);
  });
});

describe('a cut under exaggerated heights', () => {
  it('takes away what it took away before', () => {
    const cuts: Cut[] = [
      level(4),
      { kind: 'plane', at: [1, 2, 3], normal: [1, 2, 3] },
      { kind: 'slice', at: [1, 2, 3], normal: [1, -2, 1], thickness: 3 },
      { kind: 'box', center: [1, 1, 2], size: [5, 4, 3], turn: 0.4 },
    ];
    let [stay, go] = [0, 0];
    for (const cut of cuts) {
      const [before, after] = [cutPlanes([cut]), cutPlanes([stretchedCut(cut, 5)])];
      for (let i = 0; i < 343; i++) {
        const p: Vec3 = [(i % 7) - 2.9, (Math.floor(i / 7) % 7) - 2.8, Math.floor(i / 49) - 1.1];
        const stays = staysAfter(before, p);
        expect(staysAfter(after, [p[0], p[1], p[2] * 5])).toBe(stays);
        if (stays) stay++;
        else go++;
      }
    }
    expect(Math.min(stay, go)).toBeGreaterThan(100);
    expect(stretchedCut(cuts[0], 1)).toBe(cuts[0]);
  });
});

describe('a look straight at a plane', () => {
  it('stands on the side that its normal points to', () => {
    const camera = createCamera();
    for (const normal of [[1, 0, 0], [0, -1, 0], [-0.6, 0.8, 0], [0.48, 0.64, 0.6]] as Vec3[]) near(cameraAxes(facingCamera(camera, normal)).forward, normal.map((v) => -v));
    expect(facingCamera(camera, [0, 0, 2])).toEqual(viewCamera(camera, 'top'));
    expect(facingCamera(camera, [0, 0, -1])).toEqual(viewCamera(camera, 'bottom'));
  });
});

describe('what stays whole', () => {
  it('is said of all that is under a node, and of what a source gives', () => {
    const root = new SceneNode();
    const handles = root.add(new SceneNode());
    handles.uncut = true;
    const inner = handles.add(nodeOf(box([0, 0, 0], [1, 1, 1])));
    inner.matrix = mat4Translate(5, 0, 0);
    root.add(nodeOf(box([0, 0, 0], [1, 1, 1])));
    expect(new NodeSource(root).ask().parts.map(({ uncut }) => uncut)).toEqual([true, false]);
  });

  it('is drawn last when it is seen through everything', () => {
    const root = new SceneNode();
    const handle = root.add(nodeOf(box([0, 0, 0], [1, 1, 1])));
    handle.inFront = true;
    const body = root.add(nodeOf(box([0, 0, 0], [9, 9, 9])));
    const { solid, clear, front } = drawingOrder(new NodeSource(root).ask().parts, lookAt([0, -100, 0], [0, 0, 0], [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 }));
    expect([solid.map(({ mesh }) => mesh), clear, front.map(({ mesh }) => mesh)]).toEqual([[body.mesh], [], [handle.mesh]]);
  });
});
