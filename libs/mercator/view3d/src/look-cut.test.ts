import { describe, expect, it } from 'vitest';
import { createCamera, viewCamera } from './camera';
import { MAX_CUT_PLANES, boxAfterCut, cutPlanes, planesIn, staysAfter, type Cut } from './cut';
import { clipRange, depthOf, lookAt, lookMatrix, lookOfOrbit, onScreen, pixelSize, rayThrough, type Lens } from './look';
import { mat4Multiply, mat4RotateX, mat4RotateZ, mat4Translate, transformPoint, vec3Dot, type Vec3 } from './math';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-9): void => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(eps);
};
const lenses: Lens[] = [
  { kind: 'perspective', tanHalf: 0.5 },
  { kind: 'parallel', halfHeight: 5 },
];

describe('a look', () => {
  it('looks straight down with north up, and straight up the same way', () => {
    const down = lookAt([0, 0, 10], [0, 0, 0], [0, 0, 1], lenses[0]);
    near(down.right, [1, 0, 0]);
    near(down.up, [0, 1, 0]);
    const above = lookAt([0, 0, 0], [0, 0, 10], [0, 0, 1], lenses[0]);
    near(above.right, [-1, 0, 0]);
    near(above.up, [0, 1, 0]);
  });

  it('rolls with its up', () => {
    const { right, up } = lookAt([0, -10, 0], [0, 0, 0], [1, 0, 1], lenses[0]);
    near(up, [Math.SQRT1_2, 0, Math.SQRT1_2]);
    near(right, [Math.SQRT1_2, 0, -Math.SQRT1_2]);
  });

  it('says where a point is in the picture', () => {
    for (const lens of lenses) {
      const look = lookAt([0, -10, 0], [0, 0, 0], [0, 0, 1], lens);
      const { x, y } = onScreen(look, 200, 100, [10, 0, 2.5])!;
      near([x, y], [200, 25]);
      expect(onScreen(look, 200, 100, [0, -11, 0]) === null).toBe(lens.kind === 'perspective');
    }
  });

  it('puts the edge of the picture where the lens ends', () => {
    for (const lens of lenses) {
      const look = lookAt([0, -10, 0], [0, 0, 0], [0, 0, 1], lens);
      const matrix = lookMatrix(look, 2, { min: [-10, -1, -5], max: [10, 1, 5] });
      near(transformPoint(matrix, [10, 0, 5]).slice(0, 2), [1, 1]);
      expect(pixelSize(look, 100, 10)).toBeCloseTo(0.1);
    }
  });

  it('draws a part of a picture as that part of the whole', () => {
    const p: Vec3 = [3, 1, 2];
    for (const lens of lenses) {
      const look = lookAt([0, -10, 0], [0, 0, 0], [0, 0, 1], lens);
      const bounds = { min: [-5, -5, -5] as Vec3, max: [5, 5, 5] as Vec3 };
      const [x, y] = transformPoint(lookMatrix(look, 1.5, bounds), p).map((v) => (v + 1) / 2);
      const part = { left: 0.5, right: 0.75, bottom: 0.4, top: 0.8 };
      const [px, py] = transformPoint(lookMatrix(look, 1.5, bounds, part), p).map((v) => (v + 1) / 2);
      near([part.left + px * 0.25, part.bottom + py * 0.4], [x, y]);
    }
  });

  it('keeps everything between near and far, also beside the middle of a wide picture', () => {
    // By its distance, and not its depth, this thing at the edge would start behind the near plane.
    const look = lookAt([0, 0, 0], [0, 10, 0], [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 });
    const bounds = { min: [90, 50, -10] as Vec3, max: [110, 90, 10] as Vec3 };
    const { near: from, far } = clipRange(look, bounds);
    expect(from).toBeLessThanOrEqual(50);
    expect(far).toBeGreaterThanOrEqual(90);
    // What is behind a parallel look is in the picture too.
    expect(clipRange({ ...look, lens: lenses[1] }, { min: [-1, -20, -1], max: [1, -10, 1] }).near).toBeLessThan(-20 + 1);
  });

  it('sends a ray through the place it is asked for', () => {
    for (const lens of lenses) {
      const look = lookAt([4, -10, 3], [1, 2, 0], [0, 0, 1], lens);
      const { origin, direction } = rayThrough(look, 1.5, 0.4, -0.7, 2);
      const p = [0, 1, 2].map((a) => origin[a] + direction[a] * 7);
      near(transformPoint(lookMatrix(look, 1.5, { min: [-5, -5, -5], max: [5, 5, 5] }), p as Vec3).slice(0, 2), [0.4, -0.7]);
    }
  });

  it('is the window’s camera', () => {
    const camera = viewCamera({ ...createCamera(), target: [5, 6, 7], distance: 20 }, 'front');
    const look = lookOfOrbit(camera);
    near(look.eye, [5, -14, 7]);
    expect(depthOf(look, [5, 6, 7])).toBeCloseTo(20);
    expect(look.lens).toEqual({ kind: 'perspective', tanHalf: Math.tan(camera.fov / 2) });
    expect(lookOfOrbit({ ...camera, orthographic: true }).lens).toEqual({ kind: 'parallel', halfHeight: 20 * Math.tan(camera.fov / 2) });
  });
});

describe('a cut', () => {
  const box: Cut = { kind: 'box', center: [100, 0, 0], size: [20, 10, 4], turn: Math.PI / 2 };

  it('keeps what a plane, a slice and a box keep', () => {
    const plane = cutPlanes([{ kind: 'plane', at: [0, 0, 5], normal: [0, 0, 3] }]);
    expect([staysAfter(plane, [0, 0, 4]), staysAfter(plane, [0, 0, 6])]).toEqual([true, false]);
    const slice = cutPlanes([{ kind: 'slice', at: [0, 0, 5], normal: [0, 0, 1], thickness: 2 }]);
    expect([3.9, 4.1, 5.9, 6.1].map((z) => staysAfter(slice, [0, 0, z]))).toEqual([false, true, true, false]);
    // Turned a quarter, its long side lies along y.
    expect([staysAfter(cutPlanes([box]), [100, 9, 0]), staysAfter(cutPlanes([box]), [109, 0, 0])]).toEqual([true, false]);
  });

  it('keeps only what all cuts keep, and refuses more than a picture takes', () => {
    const both = cutPlanes([box, { kind: 'plane', at: [0, 5, 0], normal: [0, 1, 0] }]);
    expect(both).toHaveLength(7);
    expect([staysAfter(both, [100, 4, 0]), staysAfter(both, [100, 6, 0])]).toEqual([true, false]);
    expect(cutPlanes([box, box])).toHaveLength(MAX_CUT_PLANES);
    expect(() => cutPlanes([box, box, box])).toThrow('18');
  });

  it('says the same in the small numbers of a thing that is turned and far away', () => {
    const place = mat4Multiply(mat4Translate(150_000_000, 170_000_000, 20_000), mat4Multiply(mat4RotateZ(0.3), mat4RotateX(1.1)));
    const planes = cutPlanes([{ kind: 'plane', at: [150_000_003, 170_000_001, 20_002], normal: [1, 2, 3] }]);
    const local = Float32Array.from(planesIn(planes, place));
    for (const p of [[0, 0, 0], [5, 6, 7], [-3, 8, 1]] as Vec3[]) {
      const inScene = transformPoint(place, p);
      const wanted = vec3Dot(planes[0].normal, inScene.map((v, a) => v - planes[0].at[a]));
      expect(local[0] * p[0] + local[1] * p[1] + local[2] * p[2] + local[3]).toBeCloseTo(wanted, 5);
    }
  });

  it('knows of a box whether it stays, goes or is crossed', () => {
    const slice = cutPlanes([{ kind: 'slice', at: [0, 0, 5], normal: [0, 0, 1], thickness: 2 }]);
    const between = (a: number, b: number) => boxAfterCut(slice, { min: [0, 0, a], max: [1, 1, b] });
    expect([between(4.5, 5.5), between(0, 3), between(7, 9), between(3, 5), between(0, 9)]).toEqual(['stays', 'goes', 'goes', 'crossed', 'crossed']);
    expect(boxAfterCut([], { min: [0, 0, 0], max: [1, 1, 1] })).toBe('stays');
  });
});
