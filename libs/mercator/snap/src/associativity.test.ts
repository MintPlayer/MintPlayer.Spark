import { HandleSeed, Hatch, HatchLineEdge, Line, LwPolyline, LwPolylineVertex, numberParts, polyline3D, XY, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { BoundaryIndex, updateAssociative } from './associativity';
import { DEFAULT_PLANE_FILL } from './fill-patterns';
import { chainLoop, hatchFromDraft, planeSourceOf } from './plane';
import { findRegion } from './plane-region';

// An associative hatch follows its boundary (styles PRD D35, S4): regenerated in the command that moved it, and
// non-associative, in place, when the boundary is broken open, erased or exploded, or the hatch itself is edited.

const X = 150_000;
const Y = 170_000;

function line(handle: number, x0: number, y0: number, x1: number, y1: number): Line {
  const l = new Line();
  l.handle = handle;
  l.startPoint = new XYZ(X + x0, Y + y0, 0);
  l.endPoint = new XYZ(X + x1, Y + y1, 0);
  return l;
}
const key = (e: Entity): string => e.handle.toString(16).toUpperCase();

/** A rectangle of four overshooting lines, handles 0x10..0x13, and its plane's hatch (handle 0x20). */
function rectangle() {
  const lines = [line(0x10, -2, 0, 12, 0), line(0x11, 10, -2, 10, 8), line(0x12, 12, 6, -2, 6), line(0x13, 0, 8, 0, -2)];
  const picks = lines.map((l, i) => ({ source: planeSourceOf(l, key(l))!, at: [[X + 5, Y], [X + 10, Y + 4], [X + 5, Y + 6], [X, Y + 3]][i] as [number, number] }));
  const loop = chainLoop(picks)!;
  const draft = { loops: [loop], seeds: [[X + 5, Y + 3]] as [number, number][] };
  const hatch = hatchFromDraft(draft, DEFAULT_PLANE_FILL, (id) => lines.find((l) => key(l) === id)!);
  hatch.handle = 0x20;
  return { lines, hatch };
}

const areaOf = (hatch: Hatch, path = 0): number => {
  const edges = hatch.paths[path].edges as HatchLineEdge[];
  let area = 0;
  for (const e of edges) area += (e.start.x * e.end.y - e.end.x * e.start.y) / 2;
  return Math.abs(area);
};

describe('updateAssociative', () => {
  it('regenerates the hatch when a boundary line moves, in place, still associative', () => {
    const { lines, hatch } = rectangle();
    expect(areaOf(hatch)).toBeCloseTo(60, 6);
    // The right side moves 2 to the right.
    lines[1].startPoint = new XYZ(X + 12, Y - 2, 0);
    lines[1].endPoint = new XYZ(X + 12, Y + 8, 0);
    const result = updateAssociative([hatch], { changed: new Map([['11', lines[1]]]), removed: new Set() }, (h) => lines.find((l) => key(l) === h) ?? null);
    expect(result.regenerated).toEqual([hatch]);
    expect(result.detached).toEqual([]);
    expect(hatch.isAssociative).toBe(true);
    expect(areaOf(hatch)).toBeCloseTo(72, 6);
    // The seed follows into the new area, and the path still names its four lines.
    expect(hatch.paths[0].entities).toHaveLength(4);
    expect(hatch.seedPoints).toHaveLength(1);
  });

  it('regenerates when the whole boundary moved away from the seed, while the hatch stayed', () => {
    const { lines, hatch } = rectangle();
    for (const l of lines) {
      l.startPoint = new XYZ(l.startPoint.x + 100, l.startPoint.y, 0);
      l.endPoint = new XYZ(l.endPoint.x + 100, l.endPoint.y, 0);
    }
    const result = updateAssociative([hatch], { changed: new Map(lines.map((l) => [key(l), l])), removed: new Set() }, () => null);
    expect(result.regenerated).toEqual([hatch]);
    expect(areaOf(hatch)).toBeCloseTo(60, 6);
    const edge = hatch.paths[0].edges[0] as HatchLineEdge;
    expect(edge.start.x).toBeGreaterThan(X + 90);
  });

  it('makes the hatch non-associative, and leaves it where it was, when a boundary entity is erased or exploded', () => {
    const { lines, hatch } = rectangle();
    const before = hatch.paths[0].edges.map((e) => (e as HatchLineEdge).start.x);
    const result = updateAssociative([hatch], { changed: new Map(), removed: new Set(['12']) }, (h) => lines.find((l) => key(l) === h) ?? null);
    expect(result.detached).toEqual([hatch]);
    expect(hatch.isAssociative).toBe(false);
    expect(hatch.paths[0].entities).toHaveLength(0);
    expect(hatch.paths[0].edges.map((e) => (e as HatchLineEdge).start.x)).toEqual(before);
  });

  it('makes it non-associative when the boundary is broken open by a trim', () => {
    const { lines, hatch } = rectangle();
    // The top line is cut short of the left one.
    lines[2].endPoint = new XYZ(X + 4, Y + 6, 0);
    const result = updateAssociative([hatch], { changed: new Map([['12', lines[2]]]), removed: new Set() }, (h) => lines.find((l) => key(l) === h) ?? null);
    expect(result.detached).toEqual([hatch]);
    expect(hatch.isAssociative).toBe(false);
    expect(areaOf(hatch)).toBeCloseTo(60, 6);
  });

  it('makes it non-associative when the hatch\'s own boundary is edited by grips', () => {
    const { lines, hatch } = rectangle();
    const result = updateAssociative([hatch], { changed: new Map(), removed: new Set(), edited: new Set(['20']) }, (h) => lines.find((l) => key(l) === h) ?? null);
    expect(result.detached).toEqual([hatch]);
    expect(hatch.isAssociative).toBe(false);
  });

  it('leaves a hatch alone that none of the changes touches, and one that is not associative', () => {
    const { lines, hatch } = rectangle();
    const other = line(0x99, 50, 50, 60, 60);
    const idle = updateAssociative([hatch], { changed: new Map([['99', other]]), removed: new Set(['98']) }, () => null);
    expect(idle.regenerated).toEqual([]);
    expect(idle.detached).toEqual([]);
    hatch.isAssociative = false;
    lines[0].startPoint = new XYZ(X - 50, Y, 0);
    const loose = updateAssociative([hatch], { changed: new Map([['10', lines[0]]]), removed: new Set() }, () => null);
    expect(loose.regenerated).toEqual([]);
    expect(loose.detached).toEqual([]);
  });

  it('regenerates each path of a hatch with an island, by its own seed', () => {
    const { lines, hatch } = rectangle();
    const inner = [line(0x30, 4, 2, 6, 2), line(0x31, 6, 2, 6, 4), line(0x32, 6, 4, 4, 4), line(0x33, 4, 4, 4, 2)];
    const all = [...lines, ...inner];
    const picks = inner.map((l) => ({ source: planeSourceOf(l, key(l))!, at: [(Number(l.startPoint.x) + Number(l.endPoint.x)) / 2, (Number(l.startPoint.y) + Number(l.endPoint.y)) / 2] as [number, number] }));
    const island = chainLoop(picks)!;
    const withIsland = hatchFromDraft({ loops: [chainLoop(lines.map((l, i) => ({ source: planeSourceOf(l, key(l))!, at: [[X + 5, Y], [X + 10, Y + 4], [X + 5, Y + 6], [X, Y + 3]][i] as [number, number] })))!, island], seeds: [[X + 1, Y + 1], [X + 5, Y + 3.5]] }, DEFAULT_PLANE_FILL, (id) => all.find((l) => key(l) === id)!);
    withIsland.handle = 0x21;
    expect(withIsland.paths).toHaveLength(2);
    // The island's lines move up by 1.
    for (const l of inner) {
      l.startPoint = new XYZ(l.startPoint.x, l.startPoint.y + 1, 0);
      l.endPoint = new XYZ(l.endPoint.x, l.endPoint.y + 1, 0);
    }
    const result = updateAssociative([withIsland], { changed: new Map(inner.map((l) => [key(l), l])), removed: new Set() }, (h) => all.find((l) => key(l) === h) ?? null);
    expect(result.regenerated).toEqual([withIsland]);
    const edge = withIsland.paths[1].edges[0] as HatchLineEdge;
    expect(edge.start.y).toBeGreaterThan(Y + 2.5);
    expect(areaOf(withIsland, 1)).toBeCloseTo(4, 6);
    expect(withIsland.seedPoints[1].y).toBeCloseTo(Y + 4, 6);
  });
});

describe('a 3D polyline as the boundary of a plane (D32 of the leftovers PRD)', () => {
  /** A closed 3D polyline 10 by 6 with corners at different heights, handle 0x30, and the plane (0x31) made over it. */
  function solidRectangle() {
    const outline = polyline3D(
      [[0, 0, 5], [10, 0, 6], [10, 6, 7], [0, 6, 8]].map(([x, y, z]) => new XYZ(X + x, Y + y, z)),
      true,
    );
    outline.handle = 0x30;
    numberParts(outline, new HandleSeed(0x500));
    const draft = findRegion([planeSourceOf(outline, '30')!], [X + 5, Y + 3], false)!;
    const hatch = hatchFromDraft(draft, DEFAULT_PLANE_FILL, () => outline);
    hatch.handle = 0x31;
    return { outline, hatch };
  }

  it('is a source, and the plane stays flat at its own height', () => {
    const { outline, hatch } = solidRectangle();
    expect(planeSourceOf(outline, '30')).toMatchObject({ closed: true });
    expect(areaOf(hatch)).toBeCloseTo(60, 6);
    expect(hatch.elevation).toBe(0);
    expect(hatch.paths[0].entities.map(key)).toEqual(['30']);
  });

  it('is followed by the plane when a corner moves', () => {
    const { outline, hatch } = solidRectangle();
    outline.vertices[1].location = new XYZ(X + 12, Y, 6);
    outline.vertices[2].location = new XYZ(X + 12, Y + 6, 7);
    const result = updateAssociative([hatch], { changed: new Map([['30', outline]]), removed: new Set() }, () => null);
    expect(result.regenerated).toEqual([hatch]);
    expect(hatch.isAssociative).toBe(true);
    expect(areaOf(hatch)).toBeCloseTo(72, 6);
    expect(hatch.elevation).toBe(0);
  });

  it('is followed by the plane when a flat polyline that is its boundary becomes a 3D one under the same handle, and back', () => {
    const flat = new LwPolyline();
    flat.handle = 0x30;
    flat.isClosed = true;
    flat.vertices = [[0, 0], [10, 0], [10, 6], [0, 6]].map(([x, y]) => new LwPolylineVertex(new XY(X + x, Y + y)));
    const draft = findRegion([planeSourceOf(flat, '30')!], [X + 5, Y + 3], false)!;
    const hatch = hatchFromDraft(draft, DEFAULT_PLANE_FILL, () => flat);
    hatch.handle = 0x31;
    const { outline } = solidRectangle();
    // The same plan with heights: the plane has nothing to follow, and stays as it is.
    const raised = updateAssociative([hatch], { changed: new Map([['30', outline]]), removed: new Set() }, () => null);
    expect(raised.regenerated).toEqual([hatch]);
    expect(hatch.isAssociative).toBe(true);
    expect(areaOf(hatch)).toBeCloseTo(60, 6);
    // And the way back.
    const back = updateAssociative([hatch], { changed: new Map([['30', flat]]), removed: new Set() }, () => null);
    expect(back.regenerated).toEqual([hatch]);
    expect(areaOf(hatch)).toBeCloseTo(60, 6);
  });

  it('makes the plane stand alone when the polyline is deleted', () => {
    const { hatch } = solidRectangle();
    const result = updateAssociative([hatch], { changed: new Map(), removed: new Set(['30']) }, () => null);
    expect(result.detached).toEqual([hatch]);
    expect(hatch.isAssociative).toBe(false);
    expect(areaOf(hatch)).toBeCloseTo(60, 6);
  });
});

describe('BoundaryIndex', () => {
  it('finds the associative hatches that name a handle, and forgets one that is removed', () => {
    const { hatch } = rectangle();
    const index = new BoundaryIndex();
    index.add(hatch);
    expect(index.naming(['11'])).toEqual([hatch]);
    expect(index.naming(['11', '12'])).toEqual([hatch]);
    expect(index.naming(['99'])).toEqual([]);
    index.remove(hatch);
    expect(index.naming(['11'])).toEqual([]);
  });

  it('does not index a hatch that is not associative', () => {
    const { hatch } = rectangle();
    hatch.isAssociative = false;
    const index = new BoundaryIndex();
    index.add(hatch);
    expect(index.naming(['11'])).toEqual([]);
  });
});
