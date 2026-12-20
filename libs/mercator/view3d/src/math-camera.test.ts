import { describe, expect, it } from 'vitest';
import {
  cameraClip,
  cameraEye,
  cameraView,
  cameraViewProjection,
  createCamera,
  fitCamera,
  orbitBy,
  panBy,
  pixelRay,
  viewCamera,
  zoomAt,
  type ViewName,
} from './camera';
import {
  mat4Identity,
  mat4Invert,
  mat4LookAt,
  mat4Multiply,
  mat4Ortho,
  mat4Perspective,
  mat4RotateX,
  mat4RotateY,
  mat4RotateZ,
  mat4Scale,
  mat4Translate,
  transformPoint,
  type Vec3,
} from './math';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-9): void => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(eps);
};

describe('matrix maths', () => {
  it('multiplies with the right operand applied first', () => {
    const m = mat4Multiply(mat4Translate(10, 0, 0), mat4Scale(2, 2, 2));
    near(transformPoint(m, [1, 1, 1]), [12, 2, 2]);
    near(mat4Multiply(mat4Identity(), m), m);
  });

  it('rotates about each axis by the right-hand rule', () => {
    near(transformPoint(mat4RotateZ(Math.PI / 2), [1, 0, 0]), [0, 1, 0]);
    near(transformPoint(mat4RotateX(Math.PI / 2), [0, 1, 0]), [0, 0, 1]);
    near(transformPoint(mat4RotateY(Math.PI / 2), [0, 0, 1]), [1, 0, 0]);
  });

  it('inverts, and says null for a singular matrix', () => {
    const m = mat4Multiply(mat4Translate(3, -4, 5), mat4Multiply(mat4RotateZ(0.7), mat4Scale(2, 3, 4)));
    const inv = mat4Invert(m);
    expect(inv).not.toBeNull();
    near(mat4Multiply(m, inv!), mat4Identity());
    expect(mat4Invert(mat4Scale(1, 0, 1))).toBeNull();
  });

  it('builds a lookAt that puts the eye at the origin looking down -z', () => {
    const view = mat4LookAt([0, -10, 0], [0, 0, 0], [0, 0, 1]);
    near(transformPoint(view, [0, -10, 0]), [0, 0, 0]);
    near(transformPoint(view, [0, 0, 0]), [0, 0, -10]);
    // World up stays up on the screen, world +x stays right.
    near(transformPoint(view, [0, -10, 1]), [0, 1, 0]);
    near(transformPoint(view, [1, -10, 0]), [1, 0, 0]);
  });

  it('builds a known perspective: near and far map to -1 and 1, the fov edge to the border', () => {
    const p = mat4Perspective(Math.PI / 2, 2, 1, 11);
    near(transformPoint(p, [0, 0, -1]), [0, 0, -1]);
    near(transformPoint(p, [0, 0, -11]), [0, 0, 1]);
    // At 90 degrees the half height at distance 5 is 5, and the half width is 10.
    near(transformPoint(p, [10, 5, -5]).slice(0, 2), [1, 1]);
    expect(p[11]).toBe(-1);
  });

  it('builds an orthographic box that maps its corners to the clip cube', () => {
    const o = mat4Ortho(-2, 2, -1, 1, 1, 5);
    near(transformPoint(o, [2, 1, -5]), [1, 1, 1]);
    near(transformPoint(o, [-2, -1, -1]), [-1, -1, -1]);
  });
});

describe('the orbit camera', () => {
  it('puts the eye on the +x side at yaw 0 and above at a positive pitch', () => {
    const c = { ...createCamera(), target: [0, 0, 0] as Vec3, distance: 10, yaw: 0, pitch: 0 };
    near(cameraEye(c), [10, 0, 0]);
    near(cameraEye({ ...c, pitch: Math.PI / 2 }), [0, 0, 10], 1e-9);
  });

  const looks: Record<ViewName, Vec3> = {
    // The eye's direction from the target.
    top: [0, 0, 1],
    bottom: [0, 0, -1],
    front: [0, -1, 0],
    back: [0, 1, 0],
    left: [-1, 0, 0],
    right: [1, 0, 0],
    iso: [Math.SQRT1_2 * Math.sqrt(2 / 3), -Math.SQRT1_2 * Math.sqrt(2 / 3), Math.sqrt(1 / 3)],
  };
  for (const view of Object.keys(looks) as ViewName[]) {
    it(`looks from the ${view} side`, () => {
      const c = { ...createCamera(), distance: 10 };
      const eye = cameraEye(viewCamera(c, view));
      near(eye, looks[view].map((v) => v * 10), 1e-3);
    });
  }

  it('keeps the target and distance when the view changes', () => {
    const c = { ...createCamera(), target: [5, 6, 7] as Vec3, distance: 33 };
    const t = viewCamera(c, 'top');
    expect(t.target).toEqual([5, 6, 7]);
    expect(t.distance).toBe(33);
  });

  it('shows x to the right and y up in the top view', () => {
    const c = viewCamera({ ...createCamera(), distance: 10 }, 'top');
    const view = cameraView(c);
    const a = transformPoint(view, [0, 0, 0]);
    const x = transformPoint(view, [1, 0, 0]);
    const y = transformPoint(view, [0, 1, 0]);
    expect(x[0] - a[0]).toBeGreaterThan(0.99);
    expect(y[1] - a[1]).toBeGreaterThan(0.99);
  });

  it('turns the board over as a page in the bottom view: x to the left, y still up (docs/mercator_pcb_quality_PRD.md Q-D24)', () => {
    const c = viewCamera({ ...createCamera(), distance: 10 }, 'bottom');
    const view = cameraView(c);
    const a = transformPoint(view, [0, 0, 0]);
    expect(transformPoint(view, [1, 0, 0])[0] - a[0]).toBeLessThan(-0.99);
    expect(transformPoint(view, [0, 1, 0])[1] - a[1]).toBeGreaterThan(0.99);
  });

  it('fits the bounds: the target is their centre, every corner is in the picture and the picture is filled', () => {
    const bounds = { min: [0, 0, 0] as Vec3, max: [100, 50, 10] as Vec3 };
    const corners = (): Vec3[] =>
      [0, 100].flatMap((x) => [0, 50].flatMap((y) => [0, 10].map((z) => [x, y, z] as Vec3)));
    for (const view of ['top', 'iso', 'front'] as ViewName[]) {
      for (const orthographic of [false, true]) {
        for (const aspect of [2, 0.5]) {
          const c = fitCamera({ ...viewCamera(createCamera(), view), orthographic }, bounds, aspect);
          near(c.target, [50, 25, 5]);
          const vp = cameraViewProjection(c, aspect, bounds);
          const reach = Math.max(...corners().map((p) => Math.max(Math.abs(transformPoint(vp, p)[0]), Math.abs(transformPoint(vp, p)[1]))));
          // Inside, with the margin to spare, and not a loose sphere's fit: the widest corner reaches most of the way out.
          expect(reach).toBeLessThan(1);
          expect(reach).toBeGreaterThan(0.85);
        }
      }
    }
    // A tall canvas has less room across, so it backs off further.
    expect(fitCamera(createCamera(), bounds, 0.5).distance).toBeGreaterThan(fitCamera(createCamera(), bounds, 2).distance);
  });

  it('frames a flat board seen from the top by its own size, not by its diagonal', () => {
    const board = { min: [0, 0, 0] as Vec3, max: [40, 30, 1.6] as Vec3 };
    const c = fitCamera({ ...viewCamera(createCamera(), 'top'), orthographic: true }, board, 1);
    // The visible half height at the target is distance * tan(fov / 2): the board's 20 mm half width, plus the margin.
    expect(c.distance * Math.tan(c.fov / 2)).toBeCloseTo(20 * 1.1, 1);
  });

  it('sets near and far from the bounds so that every corner is between them', () => {
    const bounds = { min: [-50, -50, 0] as Vec3, max: [50, 50, 2] as Vec3 };
    const c = fitCamera(createCamera(), bounds, 1.5);
    const { near: n, far: f } = cameraClip(c, bounds);
    expect(n).toBeGreaterThan(0);
    expect(f).toBeGreaterThan(n);
    const vp = cameraViewProjection(c, 1.5, bounds);
    for (const x of [-50, 50]) {
      for (const y of [-50, 50]) {
        for (const z of [0, 2]) {
          const p = transformPoint(vp, [x, y, z]);
          expect(Math.abs(p[2])).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('orbits: a drag to the right turns yaw back, a drag down lifts the pitch, and pitch stays short of the pole', () => {
    const c = createCamera();
    const o = orbitBy(c, 10, 0);
    expect(o.yaw).toBeLessThan(c.yaw);
    expect(orbitBy(c, 0, 10).pitch).toBeGreaterThan(c.pitch);
    expect(orbitBy(c, 0, 1e6).pitch).toBeLessThan(Math.PI / 2);
    expect(orbitBy(c, 0, -1e6).pitch).toBeGreaterThan(-Math.PI / 2);
  });

  it('pans so that the scene follows the pointer', () => {
    const c = viewCamera({ ...createCamera(), distance: 100 }, 'front');
    const p = panBy(c, 100, 0, 500);
    // Dragging right moves the target to the left (-x) in the front view.
    expect(p.target[0]).toBeLessThan(0);
    near([p.target[1], p.target[2]], [0, 0], 1e-9);
  });

  it('zooms about the pointer: the point under it stays under it', () => {
    const c = viewCamera({ ...createCamera(), distance: 100 }, 'front');
    const aspect = 1.5;
    const before = cameraViewProjection(c, aspect, null);
    // The point on the target's plane that sits at ndc (0.5, 0.25).
    const half = Math.tan(c.fov / 2) * c.distance;
    const P: Vec3 = [0.5 * aspect * half, 0, 0.25 * half];
    near(transformPoint(before, P).slice(0, 2), [0.5, 0.25], 1e-9);
    const z = zoomAt(c, 0.5, 0.5, 0.25, aspect);
    expect(z.distance).toBeCloseTo(50);
    near(transformPoint(cameraViewProjection(z, aspect, null), P).slice(0, 2), [0.5, 0.25], 1e-9);
  });

  it('unprojects a pixel to a ray that runs through the target at the centre', () => {
    const c = viewCamera({ ...createCamera(), distance: 100 }, 'front');
    const ray = pixelRay(cameraViewProjection(c, 1, null), 0, 0)!;
    near(ray.direction, [0, 1, 0], 1e-6);
    expect(Math.abs(ray.origin[0])).toBeLessThan(1e-6);
    // The same in orthographic.
    const ray2 = pixelRay(cameraViewProjection({ ...c, orthographic: true }, 1, null), 0, 0)!;
    near(ray2.direction, [0, 1, 0], 1e-6);
  });
});
