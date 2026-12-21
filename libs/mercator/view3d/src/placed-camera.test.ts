import { describe, expect, it } from 'vitest';
import { type OrbitCamera, cameraEye, createCamera, orbitBy, viewCamera } from './camera';
import { lookMatrix, lookOfOrbit, type Look } from './look';
import { type Vec3, vec3Add, vec3Dot, vec3Length, vec3Scale, vec3Sub } from './math';
import { MAX_LENS, type PlacedCamera, cameraAfterWindow, cameraFromWindow, cornersAt, frameInWindow, lookOfCamera, movedCamera, windowThrough } from './placed-camera';

const camera: PlacedCamera = { position: [120, -200, 90], aim: [10, 20, 5], up: [0, 0, 1], lens: 50, width: 1280, height: 640 };

/** Where a point is in a picture, from -1 to 1 from its left to its right and from its bottom to its top. */
function seen(look: Look, aspect: number, p: Vec3): [number, number] {
  const d = vec3Sub(p, look.eye);
  const depth = vec3Dot(d, look.forward);
  const half = look.lens.kind === 'perspective' ? look.lens.tanHalf * depth : look.lens.halfHeight;
  return [vec3Dot(d, look.right) / (half * aspect), vec3Dot(d, look.up) / half];
}
const near = (one: readonly number[], other: readonly number[], digits = 9) => one.forEach((v, i) => expect(v).toBeCloseTo(other[i], digits));

describe('a placed camera', () => {
  it('has the angle of its lens over the longer side of its picture', () => {
    const angle = (c: PlacedCamera) => {
      const { lens } = lookOfCamera(c);
      const half = lens.kind === 'perspective' ? lens.tanHalf : 0;
      return (2 * Math.atan((half * Math.max(c.width, c.height)) / c.height) * 180) / Math.PI;
    };
    // The well-known angles of a 50 mm and a 24 mm lens, lying and standing.
    expect(angle(camera)).toBeCloseTo(39.6, 1);
    expect(angle({ ...camera, lens: 24 })).toBeCloseTo(73.74, 1);
    expect(angle({ ...camera, width: 640, height: 1280 })).toBeCloseTo(39.6, 1);
    // Double as long a lens shows a thing twice as large.
    const size = (lens: number) => seen(lookOfCamera({ ...camera, lens }), 2, [10, 20, 15])[1];
    expect(size(100) / size(50)).toBeCloseTo(2, 9);
  });

  it('sees what lies within its four corners', () => {
    const look = lookOfCamera(camera);
    near(cornersAt(camera, 77).flatMap((p) => seen(look, 2, p)), [-1, -1, 1, -1, 1, 1, -1, 1]);
  });

  it('shows all of its frame in a picture of another shape, and room round it when asked', () => {
    for (const [width, height] of [[256, 256], [100, 900], [4000, 100]]) {
      const look = lookOfCamera(camera, { width, height });
      const corners = cornersAt(camera, 77).flatMap((p) => seen(look, width / height, p).map(Math.abs));
      expect(Math.max(...corners)).toBeCloseTo(1, 9);
    }
    const [x] = seen(lookOfCamera(camera, { width: 256, height: 256 }, 0.1), 1, cornersAt(camera, 77)[1]);
    expect(x).toBeCloseTo(0.8, 9);
  });

  it('can look straight down, with north up, and be tilted', () => {
    const down = lookOfCamera({ ...camera, position: [10, 20, 100] });
    near(down.right, [1, 0, 0]);
    near(down.up, [0, 1, 0]);
    const tilted = lookOfCamera({ ...camera, position: [10, -100, 5], up: [1, 0, 1] });
    near(tilted.up, [Math.SQRT1_2, 0, Math.SQRT1_2]);
  });

  it('is moved by its place or its aim, and never put onto its aim', () => {
    const moved = movedCamera(camera, { aim: [0, 0, 0] });
    expect([moved.position, moved.aim]).toEqual([camera.position, [0, 0, 0]]);
    expect(vec3Dot(moved.up, moved.position)).toBeCloseTo(0, 9);
    expect(movedCamera(camera, { position: camera.aim })).toBe(camera);
  });
});

describe('a camera from the window', () => {
  const windows: [string, OrbitCamera][] = [
    ['as it opens', { ...createCamera(), target: [40, 25, 3] }],
    ['turned', orbitBy({ ...createCamera(), distance: 333 }, 123, -77)],
    ['from above', viewCamera(createCamera(), 'top')],
    ['far from the origin', { ...createCamera(), target: [150_000_000, 170_000_000, 20_000] }],
  ];

  it.each(windows)('shows all that the window shows, %s', (_name, window) => {
    for (const aspect of [0.5, 1.6, 2.4]) {
      for (const [width, height] of [[1280, 640], [640, 1280], [256, 256]]) {
        const placed = cameraFromWindow(window, aspect, width, height);
        const [there, here] = [lookOfOrbit(window), lookOfCamera(placed)];
        near(here.forward, there.forward, 6);
        near(here.up, there.up, 6);
        // The corners of the window, at the depth of what it aims at: within the picture, and at the picture's edge one way.
        const half = Math.tan(window.fov / 2) * window.distance;
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => vec3Add(window.target, vec3Add(vec3Scale(there.right, x * half * aspect), vec3Scale(there.up, y * half))));
        const places = corners.map((p) => seen(here, width / height, p).map(Math.abs));
        for (const p of places) expect(Math.max(...p)).toBeCloseTo(1, 5);
      }
    }
  });

  it('keeps the size of what is aimed at when the window has no perspective', () => {
    const window = { ...createCamera(), orthographic: true };
    const p: Vec3 = vec3Add(window.target, vec3Scale(lookOfOrbit(window).up, 7));
    expect(seen(lookOfCamera(cameraFromWindow(window, 2, 1000, 500)), 2, p)[1]).toBeCloseTo(seen(lookOfOrbit(window), 2, p)[1], 9);
  });

  it('stands outside what is shown when the window has no perspective, and keeps the size', () => {
    // Fitted closely, such a window is drawn from an eye within the box.
    const window = { ...createCamera(), target: [0, 0, 0] as Vec3, distance: 30, orthographic: true };
    const placed = cameraFromWindow(window, 2, 1000, 500, { min: [-50, -50, -50], max: [50, 50, 50] });
    const { eye, forward } = lookOfCamera(placed);
    for (const x of [-50, 50]) for (const y of [-50, 50]) for (const z of [-50, 50]) expect(vec3Dot(vec3Sub([x, y, z], eye), forward)).toBeGreaterThan(100);
    const p: Vec3 = vec3Scale(lookOfOrbit(window).up, 7);
    expect(seen(lookOfCamera(placed), 2, p)[1]).toBeCloseTo(seen(lookOfOrbit(window), 2, p)[1], 9);
    // With perspective, it stands where the window's eye is.
    near(cameraFromWindow({ ...window, orthographic: false }, 2, 1000, 500, { min: [-50, -50, -50], max: [50, 50, 50] }).position, cameraEye(window));
  });

  it('never gets a lens that no camera has', () => {
    expect(cameraFromWindow({ ...createCamera(), fov: 0.001 }, 1, 100, 100).lens).toBe(MAX_LENS);
  });
});

describe('looking through a camera', () => {
  it.each([[1400, 700], [390, 600], [800, 800]])('shows its picture exactly within the frame, in a window of %i by %i', (w, h) => {
    const window = windowThrough(camera, w, h);
    const frame = frameInWindow(camera, w, h);
    expect(frame.width / frame.height).toBeCloseTo(2, 9);
    expect(Math.min(frame.left, frame.top)).toBeGreaterThan(0);
    for (const p of [[10, 20, 5], [40, 60, 12], [-30, 5, 40]] as Vec3[]) {
      const [x, y] = seen(lookOfCamera(camera), 2, p);
      const [wx, wy] = seen(lookOfOrbit(window), w / h, p);
      expect(((wx + 1) / 2) * w).toBeCloseTo(frame.left + ((x + 1) / 2) * frame.width, 6);
      expect(((1 - wy) / 2) * h).toBeCloseTo(frame.top + ((1 - y) / 2) * frame.height, 6);
    }
  });

  it.each<[string, Vec3]>([['a corner', [120, -200, 90]], ['above', [10, 20, 300]], ['below', [10, 20, -300]], ['the side', [500, 20, 5]]])('gives the same camera back when nothing was turned, from %s', (_name, position) => {
    const placed = movedCamera(camera, { position });
    const back = cameraAfterWindow(placed, windowThrough(placed, 1000, 500));
    // A window looks a ten-thousandth of a radian short of straight down.
    expect(vec3Length(vec3Sub(back.position, placed.position))).toBeLessThan(0.05);
    near(back.up, placed.up, 3);
    near(back.aim, placed.aim);
  });

  it('keeps a turned picture turned when it looks straight down', () => {
    const placed: PlacedCamera = { ...camera, position: [10, 20, 300], up: [1, 0, 0] };
    near(lookOfOrbit(windowThrough(placed, 1000, 500)).up, [1, 0, 0], 3);
  });

  it('moves the camera with the window, and leaves its lens and frame', () => {
    const window = orbitBy(windowThrough(camera, 1000, 500), 60, 10);
    const moved = cameraAfterWindow(camera, window);
    near(moved.position, cameraEye(window));
    expect([moved.lens, moved.width, moved.height]).toEqual([50, 1280, 640]);
    // It still draws: a matrix of finite numbers.
    expect(lookMatrix(lookOfCamera(moved), 2, { min: [-50, -50, -50], max: [50, 50, 50] }).every(Number.isFinite)).toBe(true);
  });
});
