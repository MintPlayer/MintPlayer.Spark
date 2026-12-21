import { Face3D, faceCorners, Insert, Line, LwPolyline, LwPolylineVertex, Point, Polyline3D, polyline3D, setFaceCorners, Vertex3D, XY, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { cornerHeights, sameHeight, withCornerHeights } from './corner-heights';
import { detachRaised, followNodes, linkNew, linksOf, moveNode, setLinks, vertexSlots } from './nodes';

// The heights of a shape's corners, one by one (docs/mercator_leftovers_PRD.md D7, D28, D30).

let handles = 0x100;
const placed = <T extends Entity>(entity: T): T => {
  entity.handle = handles++;
  return entity;
};

function line(from: readonly [number, number, number], to: readonly [number, number, number]): Line {
  const l = new Line();
  l.startPoint = new XYZ(...from);
  l.endPoint = new XYZ(...to);
  return placed(l);
}

function flat(elevation: number, ...points: readonly (readonly [x: number, y: number, bulge?: number])[]): LwPolyline {
  const p = new LwPolyline();
  p.elevation = elevation;
  p.vertices = points.map(([x, y, bulge]) => {
    const vertex = new LwPolylineVertex(new XY(x, y));
    vertex.bulge = bulge ?? 0;
    return vertex;
  });
  return placed(p);
}

function point(x: number, y: number, z: number): Point {
  const p = new Point();
  p.location = new XYZ(x, y, z);
  return placed(p);
}

const junctions = () => {
  let n = 0;
  return () => `J${++n}`;
};
const corners = (entity: Entity) => vertexSlots(entity).map(({ at, height }) => [...at, height]);

describe('cornerHeights', () => {
  it('reads 0 as no height, and gives a flat polyline one height for all its corners', () => {
    expect(cornerHeights(line([0, 0, 12.5], [4, 0, 0]))).toEqual([12.5, null]);
    expect(cornerHeights(flat(3, [0, 0], [4, 0], [4, 4]))).toEqual([3, 3, 3]);
    expect(cornerHeights(flat(0, [0, 0], [4, 0]))).toEqual([null, null]);
    expect(cornerHeights(placed(polyline3D([new XYZ(0, 0, 1), new XYZ(4, 0, 2)], false)))).toEqual([1, 2]);
    expect(cornerHeights(point(1, 2, 7))).toEqual([7]);
  });

  it('turns the height of a polyline whose normal is turned down, and its x too', () => {
    const p = flat(3, [-1, 0], [-4, 0]);
    p.normal = new XYZ(0, 0, -1);
    expect(corners(p)).toEqual([
      [1, 0, -3],
      [4, 0, -3],
    ]);
    vertexSlots(p)[1].move([6, 2]);
    expect(p.vertices[1].location).toEqual(new XY(-6, 2));
  });

  it('counts two heights within half a millimetre as one', () => {
    expect(sameHeight(1, 1.0004)).toBe(true);
    expect(sameHeight(1, 1.001)).toBe(false);
    expect(sameHeight(null, 0)).toBe(false);
    expect(sameHeight(null, null)).toBe(true);
  });
});

describe('withCornerHeights', () => {
  it('changes a line, a point and a 3D polyline in place', () => {
    const l = line([0, 0, 1], [4, 0, 2]);
    expect(withCornerHeights(l, new Map([[1, 5]]))).toBe(l);
    expect(l.endPoint).toEqual(new XYZ(4, 0, 5));
    const p = placed(polyline3D([new XYZ(0, 0, 1), new XYZ(4, 0, 2)], false));
    expect(withCornerHeights(p, new Map([[0, null]]))).toBe(p);
    expect(p.vertices[0].location).toEqual(new XYZ(0, 0, 0));
    const at = point(1, 2, 3);
    withCornerHeights(at, new Map([[0, 4]]));
    expect(at.location.z).toBe(4);
  });

  it('keeps a flat polyline flat while its corners are at one height', () => {
    const p = flat(1, [0, 0], [4, 0]);
    expect(withCornerHeights(p, new Map([[0, 2], [1, 2]]))).toBe(p);
    expect(p.elevation).toBe(2);
  });

  it('makes a flat polyline a 3D one in its place, with its handle, its links and its layer', () => {
    const p = flat(1, [0, 0], [4, 0], [4, 4]);
    p.isClosed = true;
    setLinks(p, new Map([[2, { node: 'J1', at: [4, 4] }]]));
    const result = withCornerHeights(p, new Map([[1, 7]]));
    expect(result).toBeInstanceOf(Polyline3D);
    expect(result!.handle).toBe(p.handle);
    expect((result as Polyline3D).isClosed()).toBe(true);
    expect(corners(result!)).toEqual([
      [0, 0, 1],
      [4, 0, 7],
      [4, 4, 1],
    ]);
    expect(linksOf(result!).get(2)?.node).toBe('J1');
  });

  it('gives a polyline with an arc one height for all of it, and refuses another for a corner', () => {
    const p = flat(1, [0, 0, 0.5], [4, 0]);
    expect(withCornerHeights(p, new Map([[0, 9]]))).toBeNull();
    expect(p.elevation).toBe(1);
    expect(withCornerHeights(p, new Map([[0, 9], [1, 9]]))).toBe(p);
    expect(p.elevation).toBe(9);
  });

  it('gives a 3D face the height of each corner, and moves one corner alone', () => {
    const face = placed(new Face3D());
    setFaceCorners(face, [new XYZ(0, 0, 1), new XYZ(4, 0, 0), new XYZ(4, 3, 2)]);
    expect(cornerHeights(face)).toEqual([1, null, 2]);
    expect(withCornerHeights(face, new Map([[2, 7]]))).toBe(face);
    expect(cornerHeights(face)).toEqual([1, null, 7]);
    const slots = vertexSlots(face);
    expect(slots.map(({ at }) => at)).toEqual([[0, 0], [4, 0], [4, 3]]);
    slots[2].move([5, 5]);
    expect(faceCorners(face).map(({ x, y, z }) => [x, y, z])).toEqual([[0, 0, 1], [4, 0, 0], [5, 5, 7]]);
  });

  it('has nothing for an entity without corners', () => {
    expect(withCornerHeights(placed(new Insert()), new Map([[0, 1]]))).toBeNull();
  });

  it('leaves a 3D polyline that became a curve alone', () => {
    const p = placed(polyline3D([new XYZ(0, 0, 1), new XYZ(4, 0, 2), new XYZ(8, 0, 3)], false));
    expect(p.vertices[0]).toBeInstanceOf(Vertex3D);
    expect(vertexSlots(p)).toHaveLength(3);
  });
});

describe('a node with a height (D28)', () => {
  const joined = () => {
    const at = point(4, 0, 2);
    const a = line([0, 0, 1], [4, 0, 2]);
    const b = line([4, 0, 0], [8, 0, 0]);
    const node = `P${at.handle.toString(16)}`;
    const made = linkNew([a, b], [at], [[4, 0]], 0.001, junctions());
    expect(made.size).toBe(0);
    return { at, a, b, node: linksOf(a).get(1)?.node ?? node };
  };

  it('takes along the corners that were at its height, and leaves one without', () => {
    const { at, a, b, node } = joined();
    moveNode([at, a, b], node, [4, 1], { was: 2, now: 6 });
    expect(at.location).toEqual(new XYZ(4, 1, 6));
    expect(a.endPoint).toEqual(new XYZ(4, 1, 6));
    expect(b.startPoint).toEqual(new XYZ(4, 1, 0));
  });

  it('keeps every height where only the place changes', () => {
    const { at, a, node } = joined();
    moveNode([at, a], node, [5, 5]);
    expect(at.location.z).toBe(2);
    expect(a.endPoint).toEqual(new XYZ(5, 5, 2));
  });

  it('says which 3D polyline a flat one became, also when a second node moves it again', () => {
    const p = flat(2, [0, 0], [4, 0], [8, 0]);
    setLinks(p, new Map([[0, { node: 'J1', at: [0, 0] }], [2, { node: 'J2', at: [8, 0] }]]));
    const changed = followNodes(
      [p],
      [
        { node: 'J1', to: [0, 0], height: { was: 2, now: 3 } },
        { node: 'J2', to: [8, 1], height: { was: 2, now: 4 } },
      ],
    );
    expect([...changed.keys()]).toEqual([p]);
    expect(corners(changed.get(p)!)).toEqual([
      [0, 0, 3],
      [4, 0, 2],
      [8, 1, 4],
    ]);
  });
});

describe('linkNew with a chosen height (D28)', () => {
  it('shares the node of the point at that height, and not of the one above it', () => {
    const low = line([0, 0, 1], [4, 0, 1]);
    const high = line([4, 0, 9], [8, 0, 9]);
    const added = line([4, 0, 9], [4, 5, 9]);
    linkNew([added], [low, high], [[4, 0, 9]], 0.001, junctions());
    expect(linksOf(high).get(0)?.node).toBeDefined();
    expect(linksOf(high).get(0)?.node).toBe(linksOf(added).get(0)?.node);
    expect(linksOf(low).size).toBe(0);
  });

  it('shares with a corner that has no height, where none is at the chosen one', () => {
    const none = line([0, 0, 0], [4, 0, 0]);
    const added = line([4, 0, 9], [4, 5, 9]);
    linkNew([added], [none], [[4, 0, 9]], 0.001, junctions());
    expect(linksOf(none).get(1)?.node).toBe(linksOf(added).get(0)?.node);
  });

  it('shares nothing where the only corner there is at another height', () => {
    const other = line([0, 0, 1], [4, 0, 1]);
    const added = line([4, 0, 9], [4, 5, 9]);
    expect(linkNew([added], [other], [[4, 0, 9]], 0.001, junctions()).size).toBe(0);
    expect(linksOf(added).size).toBe(0);
  });
});

describe('detachRaised (D30)', () => {
  it('frees the link of the corner whose height was typed, and no other', () => {
    const l = line([0, 0, 1], [4, 0, 2]);
    setLinks(l, new Map([[0, { node: 'J1', at: [0, 0] }], [1, { node: 'J2', at: [4, 0] }]]));
    const before = cornerHeights(l);
    l.endPoint = new XYZ(4, 0, 5);
    expect(detachRaised(l, before)).toBe(1);
    expect([...linksOf(l).keys()]).toEqual([0]);
  });
});
