import { lookAt, type Look, type PlacedCamera, type Vec3 } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import { cameraMark, cameraPoints, SHORT, type CameraMark } from './camera-marks';
import { boundsWithCameras, cameraNames, MOST_NAMES, nearestNamed } from './camera-names';

// Cameras seen from outside (docs/mercator_3d_views_PRD.md D7).

const cameraAt = (position: Vec3, aim: Vec3 = [0, 0, 0]): PlacedCamera => ({ position, aim, up: [0, 0, 1], lens: 50, width: 1000, height: 1000 });
const named = (name: string, position: Vec3) => ({ id: name, name, points: cameraPoints(cameraAt(position)) });

describe('cameraMark', () => {
  it('has blocks to take hold of only when the camera can be moved', () => {
    const [still, movable] = [false, true].map((can) => cameraMark(cameraAt([0, -100, 0]), can));
    expect([[...still.handles.values()], [...movable.handles.values()]]).toEqual([[], ['position', 'aim']]);
    // Its body is there either way.
    expect([still.node.children.length, movable.node.children.length]).toEqual([1, 2]);
    // Among many it can go, but not from one that is to be taken hold of.
    for (const mark of [still, movable]) mark.body(false);
    expect([still, movable].map(({ node }) => node.children.map(({ visible }) => visible))).toEqual([[false], [true, true]]);
  });
});

describe('cameraMark, before what is pressed', () => {
  const sizeOf = (mark: CameraMark): number => mark.node.children[0].matrix[0];
  const lookFrom = (y: number) => lookAt([0, y, 0], [0, 0, 0], [0, 0, 1], { kind: 'perspective', tanHalf: 0.4 });

  it('lets a press through when it can not be moved', () => {
    expect([true, false].map((movable) => cameraMark(cameraAt([0, -100, 0]), movable).node.children.map((block) => block.pressedThrough))).toEqual([[false, false], [true]]);
  });

  it('has no size where the window itself looks from', () => {
    const mark = cameraMark(cameraAt([0, -100, 0]), true);
    mark.sized(lookFrom(-100.01), 500, 7);
    expect(sizeOf(mark)).toBe(1e-6);
    mark.sized(lookFrom(-200), 500, 7);
    expect(sizeOf(mark)).toBeGreaterThan(0.5);
  });
});

describe('cameraMark, among many', () => {
  it('has short lines, and is as large as ever for who wants it in view', () => {
    const [whole, short] = [1, SHORT].map((reach) => cameraMark(cameraAt([0, -100, 0]), false, reach));
    expect(short.points).toEqual(whole.points);
    // The first line goes from the eye to a corner.
    expect(short.node.lines![4]).toBeCloseTo(SHORT * whole.node.lines![4], 3);
  });
});

describe('cameraNames', () => {
  // 100 × 100 of the scene at its middle, in 200 × 200 pixels.
  const look = lookAt([0, -100, 0], [0, 0, 0], [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 });

  it('puts a name where its camera is seen', () => {
    expect(cameraNames([named('Front', [25, 0, 25])], look, 200, 200)).toEqual([{ id: 'Front', name: 'Front', x: 150, y: 50 }]);
  });

  it('puts names that would lie over each other under each other', () => {
    const names = cameraNames([named('One', [0, 0, 0.5]), named('Two', [1, 0, 0]), named('Three', [2, 0, 0]), named('Beside', [40, 0, 0])], look, 200, 200);
    expect(names.map(({ name, y }) => [name, y])).toEqual([
      ['One', 99],
      ['Two', 117],
      ['Three', 135],
      ['Beside', 100],
    ]);
  });

  it('has none for a camera that is behind the window, or that it looks from', () => {
    expect(cameraNames([named('Behind', [0, -300, 0]), named('Here', [0, -100, 0])], look, 200, 200)).toEqual([]);
  });
});

describe('nearestNamed', () => {
  it('names the nearest when there are many, and the one in hand wherever it is', () => {
    const all = Array.from({ length: 50 }, (_, i) => ({ id: i, kept: i === 49, points: [[0, 0, -i]] as readonly Vec3[] }));
    const look = { eye: [0, 0, 1] } as unknown as Look;
    expect(nearestNamed(all.slice(0, MOST_NAMES), look)).toHaveLength(MOST_NAMES);
    expect(nearestNamed(all, look).map(({ id }) => id)).toEqual([...Array.from({ length: MOST_NAMES - 1 }, (_, i) => i), 49]);
  });
});

describe('boundsWithCameras', () => {
  const scene = { min: [-5, -5, -5] as Vec3, max: [5, 5, 5] as Vec3 };

  it('takes in where a camera stands and what it sees', () => {
    const bounds = boundsWithCameras(scene, [cameraPoints(cameraAt([0, -100, 0]))])!;
    expect([bounds.min[1], bounds.max[1]]).toEqual([-100, 5]);
    // A lens of 50 mm sees 36 mm of a square of 100 mm: more than the scene.
    expect(bounds.max[0]).toBeGreaterThan(30);
  });

  it('leaves out what belongs to something much larger', () => {
    expect(boundsWithCameras(scene, [cameraPoints(cameraAt([0, -200_000, 0], [0, 200_000, 0]))])).toEqual(scene);
  });

  it('is the cameras alone when there is nothing else', () => {
    expect(boundsWithCameras(null, [])).toBeNull();
    expect(boundsWithCameras(null, [cameraPoints(cameraAt([0, -100, 0]))])!.min[1]).toBe(-100);
  });
});
