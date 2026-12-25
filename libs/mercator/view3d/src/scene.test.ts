import { describe, expect, it } from 'vitest';
import { lookAt, lookMatrix, type Look } from './look';
import { mat4RotateZ, mat4Translate, type Bounds3, type Vec3 } from './math';
import { box } from './mesh';
import { boxInFrustum, frustumPlanes } from './points';
import { SceneNode, raycast } from './scene';
import { NodeSource, drawingOrder } from './source';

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

describe('a tree of nodes as a source', () => {
  const from = (y: number): Look => lookAt([0, y, 0], [0, 50, 0], [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 });

  it('is drawn with what is solid first, as it comes, and then what shines through, far to near', () => {
    const root = new SceneNode();
    const near = root.add(boxNode([0, 1, 0], [1, 2, 1], 'near glass'));
    const far = root.add(boxNode([0, 50, 0], [1, 51, 1], 'far glass'));
    const solid = root.add(boxNode([0, 100, 0], [1, 101, 1], 'solid'));
    const hidden = root.add(boxNode([0, 0, 0], [1, 1, 1], 'hidden'));
    near.color = [1, 0, 0, 0.5];
    far.color = [0, 1, 0, 0.5];
    hidden.visible = false;
    const { parts } = new NodeSource(root).ask();
    const order = drawingOrder(parts, from(-10));
    expect(order.solid.map((p) => p.mesh)).toEqual([solid.mesh]);
    expect(order.clear.map((p) => p.mesh)).toEqual([far.mesh, near.mesh]);
    // From the other side the order turns round.
    expect(drawingOrder(parts, from(200)).clear.map((p) => p.mesh)).toEqual([near.mesh, far.mesh]);
  });

  it('skips nodes with nothing to draw, and gives the place of nested nodes', () => {
    const root = new SceneNode();
    const group = root.add(new SceneNode());
    group.matrix = mat4Translate(5, 0, 0);
    const leaf = group.add(boxNode([0, 0, 0], [1, 1, 1]));
    const source = new NodeSource(root);
    const { parts, complete, trimmed } = source.ask();
    expect({ complete, trimmed, count: parts.length }).toEqual({ complete: true, trimmed: false, count: 1 });
    expect(parts[0].mesh).toBe(leaf.mesh);
    expect(parts[0].place[12]).toBe(5);
    expect(parts[0].bounds).toEqual({ min: [5, 0, 0], max: [6, 1, 1] });
    expect(source.bounds()).toEqual({ min: [5, 0, 0], max: [6, 1, 1] });
    expect(new NodeSource(new SceneNode()).ask().parts).toEqual([]);
  });

  it('gives a node with a mesh and lines as two things to draw', () => {
    const node = boxNode([0, 0, 0], [1, 1, 1]);
    node.lines = new Float32Array([0, 0, 0, 0, 0, 5]);
    const { parts } = new NodeSource(node).ask();
    expect(parts.map((p) => [p.mesh !== undefined, p.lines !== undefined, p.bounds.max[2]])).toEqual([
      [true, false, 1],
      [false, true, 5],
    ]);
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

  it('goes through what is only a sign, to what is behind it', () => {
    const root = new SceneNode();
    const sign = root.add(boxNode([0, -10, 0], [10, -9, 10]));
    const b = root.add(boxNode([0, 0, 0], [10, 10, 10]));
    expect(raycast(root, [5, -20, 5], [0, 1, 0])!.node).toBe(sign);
    sign.pressedThrough = true;
    expect(raycast(root, [5, -20, 5], [0, 1, 0])!.node).toBe(b);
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

describe('what a picture sees', () => {
  it('tests a box against its planes', () => {
    const look = lookAt([0, -100, 0], [0, 0, 0], [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 });
    const planes = frustumPlanes(lookMatrix(look, 1, { min: [-500, -500, -500], max: [500, 500, 500] }));
    expect(planes).toHaveLength(6);
    expect(boxInFrustum(planes, { min: [-1, -1, -1], max: [1, 1, 1] })).toBe(true);
    expect(boxInFrustum(planes, { min: [1000, 0, 0], max: [1001, 1, 1] })).toBe(false);
    expect(boxInFrustum(planes, { min: [0, -300, 0], max: [1, -299, 1] })).toBe(false);
  });
});
