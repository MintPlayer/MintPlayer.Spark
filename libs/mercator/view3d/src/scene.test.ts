import { describe, expect, it } from 'vitest';
import { cameraViewProjection, createCamera, viewCamera } from './camera';
import { mat4RotateZ, mat4Translate, type Bounds3, type Vec3 } from './math';
import { box } from './mesh';
import { PointCloud, boxInFrustum, chunksToDraw, frustumPlanes, type PointChunk } from './points';
import { SceneNode, planDraw, raycast } from './scene';

const boxNode = (min: Vec3, max: Vec3, name = 'box'): SceneNode => {
  const n = new SceneNode();
  n.name = name;
  n.mesh = box(min, max);
  return n;
};

describe('SceneNode', () => {
  it('adds and removes children, and moves a child between parents', () => {
    const a = new SceneNode();
    const b = new SceneNode();
    const c = new SceneNode();
    expect(a.add(c)).toBe(c);
    expect(c.parent).toBe(a);
    b.add(c);
    expect(a.children).toEqual([]);
    expect(b.children).toEqual([c]);
    b.remove(c);
    expect(c.parent).toBeNull();
    b.remove(c); // not a child any more: nothing happens
  });

  it('gives world bounds through the ancestors, and skips hidden nodes', () => {
    const root = new SceneNode();
    root.matrix = mat4Translate(100, 0, 0);
    const child = root.add(boxNode([0, 0, 0], [1, 1, 1]));
    child.matrix = mat4Translate(0, 10, 0);
    expect(child.worldBounds()).toEqual({ min: [100, 10, 0], max: [101, 11, 1] });
    expect(root.worldBounds()).toEqual({ min: [100, 10, 0], max: [101, 11, 1] });
    const other = root.add(boxNode([0, 0, 0], [2, 2, 2]));
    expect(root.worldBounds()).toEqual({ min: [100, 0, 0], max: [102, 11, 2] });
    other.visible = false;
    expect(root.worldBounds()).toEqual({ min: [100, 10, 0], max: [101, 11, 1] });
    expect(new SceneNode().worldBounds()).toBeNull();
  });

  it('includes lines in the bounds', () => {
    const n = new SceneNode();
    n.lines = new Float32Array([0, 0, 0, 5, 6, 7]);
    expect(n.worldBounds()).toEqual({ min: [0, 0, 0], max: [5, 6, 7] });
  });

  it('bounds a turned node exactly', () => {
    const n = boxNode([0, 0, 0], [2, 1, 1]);
    n.matrix = mat4RotateZ(Math.PI / 2);
    const b = n.worldBounds() as Bounds3;
    expect(b.min[0]).toBeCloseTo(-1, 6);
    expect(b.max[1]).toBeCloseTo(2, 6);
  });
});

describe('planDraw', () => {
  it('draws opaque nodes first in scene order, transparent ones after, far to near', () => {
    const root = new SceneNode();
    const near = root.add(boxNode([0, 1, 0], [1, 2, 1], 'near glass'));
    const far = root.add(boxNode([0, 50, 0], [1, 51, 1], 'far glass'));
    const solid = root.add(boxNode([0, 100, 0], [1, 101, 1], 'solid'));
    const hidden = root.add(boxNode([0, 0, 0], [1, 1, 1], 'hidden'));
    near.color = [1, 0, 0, 0.5];
    far.color = [0, 1, 0, 0.5];
    hidden.visible = false;
    const plan = planDraw(root, [0, -10, 0]);
    expect(plan.opaque.map((d) => d.node)).toEqual([solid]);
    expect(plan.transparent.map((d) => d.node)).toEqual([far, near]);
    expect(plan.bounds).toEqual({ min: [0, 1, 0], max: [1, 101, 1] });
    // From the other side the order turns round.
    expect(planDraw(root, [0, 200, 0]).transparent.map((d) => d.node)).toEqual([near, far]);
  });

  it('skips nodes with nothing to draw, and gives the world matrix of nested nodes', () => {
    const root = new SceneNode();
    const group = root.add(new SceneNode());
    group.matrix = mat4Translate(5, 0, 0);
    const leaf = group.add(boxNode([0, 0, 0], [1, 1, 1]));
    const plan = planDraw(root, [0, 0, 0]);
    expect(plan.opaque).toHaveLength(1);
    expect(plan.opaque[0].node).toBe(leaf);
    expect(plan.opaque[0].world[12]).toBe(5);
    expect(plan.opaque[0].center).toEqual([5.5, 0.5, 0.5]);
    expect(planDraw(new SceneNode(), [0, 0, 0]).bounds).toBeNull();
  });
});

describe('raycast', () => {
  it('hits the near face of a box and reports the point, node and distance', () => {
    const root = new SceneNode();
    const b = root.add(boxNode([0, 0, 0], [10, 10, 10]));
    const hit = raycast(root, [5, -20, 5], [0, 2, 0])!;
    expect(hit.node).toBe(b);
    expect(hit.point).toEqual([5, 0, 5]);
    expect(hit.distance).toBeCloseTo(20, 9);
  });

  it('misses a box beside the ray, behind it, and a hidden one', () => {
    const root = new SceneNode();
    const b = root.add(boxNode([0, 0, 0], [10, 10, 10]));
    expect(raycast(root, [50, -20, 5], [0, 1, 0])).toBeNull();
    expect(raycast(root, [5, 20, 5], [0, 1, 0])).toBeNull();
    expect(raycast(root, [5, -20, 5], [0, 0, 0])).toBeNull();
    b.visible = false;
    expect(raycast(root, [5, -20, 5], [0, 1, 0])).toBeNull();
  });

  it('finds the nearest of several and works through a node matrix', () => {
    const root = new SceneNode();
    root.add(boxNode([0, 10, 0], [1, 11, 1], 'behind'));
    const front = root.add(boxNode([0, 0, 0], [1, 1, 1], 'front'));
    front.matrix = mat4Translate(0, -5, 0);
    const hit = raycast(root, [0.5, -20, 0.5], [0, 1, 0])!;
    expect(hit.node.name).toBe('front');
    expect(hit.point[1]).toBeCloseTo(-5, 9);
    expect(hit.distance).toBeCloseTo(15, 9);
  });

  it('measures the distance in world units when the node is scaled', () => {
    const root = new SceneNode();
    const n = root.add(boxNode([0, 0, 0], [1, 1, 1]));
    n.matrix = new Float64Array([4, 0, 0, 0, 0, 4, 0, 0, 0, 0, 4, 0, 0, 0, 0, 1]);
    const hit = raycast(root, [2, -10, 2], [0, 1, 0])!;
    expect(hit.distance).toBeCloseTo(10, 9);
    expect(hit.point[1]).toBeCloseTo(0, 9);
  });
});

describe('point chunks', () => {
  const chunk = (x: number, y: number, z: number, count = 100): PointChunk => ({
    positions: new Float32Array(count * 3),
    bounds: { min: [x, y, z], max: [x + 1, y + 1, z + 1] },
  });
  // The front view looks along +y from y = -100.
  const cam = viewCamera({ ...createCamera(), distance: 100, fov: Math.PI / 3 }, 'front');
  const vp = cameraViewProjection(cam, 1, { min: [-500, -500, -500], max: [500, 500, 500] });
  const eye: Vec3 = [0, -100, 0];

  it('skips chunks behind the eye and outside the view', () => {
    const inView = chunk(0, 0, 0);
    const behind = chunk(0, -300, 0);
    const aside = chunk(400, 0, 0);
    const above = chunk(0, 0, 400);
    const out = chunksToDraw([behind, aside, inView, above], vp, eye, 1000);
    expect(out).toEqual([inView]);
  });

  it('draws the nearest first', () => {
    const a = chunk(0, 300, 0);
    const b = chunk(0, 0, 0);
    const c = chunk(0, 100, 0);
    expect(chunksToDraw([a, b, c], vp, eye, 1000)).toEqual([b, c, a]);
  });

  it('keeps to the budget, dropping the farthest chunks', () => {
    const a = chunk(0, 300, 0, 100);
    const b = chunk(0, 0, 0, 100);
    const c = chunk(0, 100, 0, 100);
    expect(chunksToDraw([a, b, c], vp, eye, 250)).toEqual([b, c]);
    expect(chunksToDraw([a, b, c], vp, eye, 99)).toEqual([]);
    expect(chunksToDraw([], vp, eye, 100)).toEqual([]);
  });

  it('tests a box against the frustum planes', () => {
    const planes = frustumPlanes(vp);
    expect(planes).toHaveLength(6);
    expect(boxInFrustum(planes, { min: [-1, -1, -1], max: [1, 1, 1] })).toBe(true);
    expect(boxInFrustum(planes, { min: [1000, 0, 0], max: [1001, 1, 1] })).toBe(false);
  });

  it('knows its bounds as a cloud', () => {
    const cloud = new PointCloud([chunk(0, 0, 0), chunk(5, 6, 7)]);
    expect(cloud.bounds()).toEqual({ min: [0, 0, 0], max: [6, 7, 8] });
    expect(cloud.pointSize).toBe(2);
    expect(cloud.budget).toBeGreaterThan(0);
    expect(new PointCloud([]).bounds()).toBeNull();
  });
});
