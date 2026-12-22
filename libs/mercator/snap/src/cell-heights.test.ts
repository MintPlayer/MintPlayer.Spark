import {
  Arc,
  BlockRecord,
  blockModelSpaceName,
  CadDocument,
  Circle,
  Face3D,
  Layer,
  Line,
  LwPolyline,
  LwPolylineVertex,
  Point,
  polyline3D,
  setFaceCorners,
  surveyPointInsert,
  XY,
  XYZ,
  type Entity,
  type PointLabelStyle,
} from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { layerFilter, packSnaps, SnapCellSet, type PackedSnaps } from './cell-snaps';
import { EntityGeometry } from './primitives';

// The heights the packed snaps carry (docs/mercator_leftovers_PRD.md D28) and the heights found at a place.

const X = 150_000;
const Y = 170_000;
const TOLERANCE = 0.01;
const at = (x: number, y: number): Vec2 => [X + x, Y + y];

function drawing() {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const post = new BlockRecord('SURVEYPOINT');
  document.blockRecords.add(post);
  const geometry = new EntityGeometry(new DrawContext(document), 'all');
  const labels = { number: new Layer('Numbers'), height: new Layer('Heights'), code: new Layer('Codes') };
  const style: PointLabelStyle = { height: 0.5, layers: labels };
  const own = (entity: Entity): Entity => {
    entity.layer = layer;
    entity.owner = model;
    model.entities.push(entity);
    return entity;
  };
  const pack = (entities: [string, Entity][]): PackedSnaps => packSnaps(geometry, entities);
  const heights = (cells: PackedSnaps[], place: Vec2, edits?: PackedSnaps): ReturnType<SnapCellSet['heightsAt']> => {
    const set = new SnapCellSet();
    cells.forEach((cell, i) => set.add(i, cell));
    if (edits !== undefined) set.setEdits('E', edits);
    return set.heightsAt(place, TOLERANCE, cells.map((_, i) => i), undefined, edits === undefined ? undefined : 'E');
  };
  return { document, layer, own, pack, heights, post, style };
}

const xyz = (x: number, y: number, z: number): XYZ => new XYZ(X + x, Y + y, z);

function line(from: XYZ, to: XYZ): Line {
  const result = new Line();
  result.startPoint = from;
  result.endPoint = to;
  return result;
}

describe('the heights of a 3D face', () => {
  it('has one at each corner, and between two along its edge', () => {
    const d = drawing();
    const face = new Face3D();
    setFaceCorners(face, [xyz(0, 0, 10), xyz(10, 0, 20), xyz(10, 8, 30)]);
    const packed = d.pack([['f', d.own(face)]]);
    expect(d.heights([packed], at(0, 0))).toEqual([{ height: 10, id: 'f' }]);
    expect(d.heights([packed], at(5, 0))).toEqual([{ height: 15, id: 'f' }]);
    expect(d.heights([packed], at(10, 8))).toEqual([{ height: 30, id: 'f' }]);
  });
});

describe('the heights of a line and its place', () => {
  it('a line gives its two ends, and a height along it between two heights; 0 is no height', () => {
    const d = drawing();
    const packed = d.pack([['l', d.own(line(xyz(0, 0, 10), xyz(10, 0, 20)))]]);
    expect(d.heights([packed], at(0, 0))).toEqual([{ height: 10, id: 'l' }]);
    expect(d.heights([packed], at(10, 0))).toEqual([{ height: 20, id: 'l' }]);
    expect(d.heights([packed], at(5, 0.005))).toEqual([{ height: 15, id: 'l' }]);
    expect(d.heights([packed], at(5, 1))).toEqual([]);
    const half = d.pack([['h', d.own(line(xyz(0, 0, 10), xyz(10, 0, 0)))]]);
    expect(d.heights([half], at(0, 0))).toEqual([{ height: 10, id: 'h' }]);
    expect(d.heights([half], at(10, 0))).toEqual([]);
    expect(d.heights([half], at(5, 0))).toEqual([]);
  });

  it('a line at height 0 at both ends carries none', () => {
    const d = drawing();
    const packed = d.pack([['l', d.own(line(xyz(0, 0, 0), xyz(10, 0, 0)))]]);
    expect(d.heights([packed], at(0, 0))).toEqual([]);
    expect(packed.data.length).toBe(7);
  });
});

describe('a 3D polyline: each piece its own corners', () => {
  it('a corner passed twice has both heights, in the order of the pieces', () => {
    const d = drawing();
    const road = polyline3D([xyz(0, 0, 1), xyz(10, 0, 2), xyz(0, 0, 3)], false);
    const packed = d.pack([['r', d.own(road)]]);
    expect(d.heights([packed], at(0, 0))).toEqual([
      { height: 1, id: 'r' },
      { height: 3, id: 'r' },
    ]);
    expect(d.heights([packed], at(10, 0))).toEqual([{ height: 2, id: 'r' }]);
  });

  it('keeps 10,000 corners linear', () => {
    const d = drawing();
    const corners = Array.from({ length: 10_000 }, (_, i) => xyz(i, i % 7, i + 1));
    const started = performance.now();
    const packed = d.pack([['r', d.own(polyline3D(corners, false))]]);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(d.heights([packed], at(5_000, 5_000 % 7))).toEqual([{ height: 5_001, id: 'r' }]);
  });
});

describe('the one height of a flat shape', () => {
  it('an arc, a circle, a flat polyline and a POINT give theirs, and a normal along -Z turns the sign', () => {
    const d = drawing();
    const arc = new Arc();
    arc.center = xyz(0, 0, 5);
    arc.radius = 2;
    arc.startAngle = 0;
    arc.endAngle = Math.PI;
    const below = new Circle();
    below.center = xyz(20, 0, 7);
    below.radius = 2;
    below.normal = new XYZ(0, 0, -1);
    const flat = new LwPolyline();
    flat.elevation = 9;
    flat.vertices = [new LwPolylineVertex(new XY(X + 40, Y)), new LwPolylineVertex(new XY(X + 50, Y))];
    const point = new Point();
    point.location = xyz(60, 0, 4);
    const packed = d.pack([
      ['a', d.own(arc)],
      ['c', d.own(below)],
      ['p', d.own(flat)],
      ['n', d.own(point)],
    ]);
    expect(d.heights([packed], at(2, 0))).toEqual([{ height: 5, id: 'a' }]);
    // A normal along -Z mirrors the circle's x in the world, and its elevation is a depth.
    expect(d.heights([packed], [-(X + 20) + 2, Y])).toEqual([{ height: -7, id: 'c' }]);
    expect(d.heights([packed], at(45, 0))).toEqual([{ height: 9, id: 'p' }]);
    expect(d.heights([packed], at(40, 0))).toEqual([{ height: 9, id: 'p' }]);
    expect(d.heights([packed], at(60, 0))).toEqual([{ height: 4, id: 'n' }]);
  });
});

describe('a survey point', () => {
  it('has its height, 0 included, and gives its number and code', () => {
    const d = drawing();
    const flat = surveyPointInsert({ number: '12', code: 'gb', height: 0 }, [X, Y], d.post, d.style);
    const high = surveyPointInsert({ number: '13', code: '', height: 7.5 }, [X + 10, Y], d.post, d.style);
    const none = surveyPointInsert({ number: '14', code: '', height: null }, [X + 20, Y], d.post, d.style);
    const packed = d.pack([
      ['f', d.own(flat)],
      ['h', d.own(high)],
      ['n', d.own(none)],
    ]);
    expect(packed.points).toEqual([
      { entity: 0, number: '12', code: 'gb' },
      { entity: 1, number: '13', code: '' },
      { entity: 2, number: '14', code: '' },
    ]);
    expect(d.heights([packed], at(0, 0))).toEqual([{ height: 0, id: 'f', number: '12', code: 'gb' }]);
    expect(d.heights([packed], at(10, 0))).toEqual([{ height: 7.5, id: 'h', number: '13', code: '' }]);
    expect(d.heights([packed], at(20, 0))).toEqual([]);
  });

  it('wins over a line with the same height there, and comes first', () => {
    const d = drawing();
    const survey = surveyPointInsert({ number: '5', code: 'k', height: 10 }, [X, Y], d.post, d.style);
    const packed = d.pack([
      ['l', d.own(line(xyz(0, 0, 10.004), xyz(10, 0, 30)))],
      ['s', d.own(survey)],
      ['m', d.own(line(xyz(-10, 0, 40), xyz(0, 0, 20)))],
    ]);
    expect(d.heights([packed], at(0, 0))).toEqual([
      { height: 10, id: 's', number: '5', code: 'k' },
      { height: 20, id: 'm' },
    ]);
  });
});

describe('the heights at a place', () => {
  it('lists each different height once: two within the tolerance are one', () => {
    const d = drawing();
    const packed = d.pack([
      ['a', d.own(line(xyz(0, 0, 10), xyz(10, 0, 20)))],
      ['b', d.own(line(xyz(0, 0, 10.005), xyz(0, 10, 30)))],
      ['c', d.own(line(xyz(0, 0, 11), xyz(-10, 0, 0)))],
    ]);
    expect(d.heights([packed], at(0, 0)).map((h) => [h.height, h.id])).toEqual([
      [10, 'a'],
      [11, 'c'],
    ]);
  });

  it('puts ends before heights along a piece, and those before the rest', () => {
    const d = drawing();
    const arc = new Arc();
    arc.center = xyz(0, 0, 99);
    arc.radius = 5;
    arc.startAngle = 0;
    arc.endAngle = Math.PI;
    const packed = d.pack([
      ['arc', d.own(arc)],
      ['through', d.own(line(xyz(0, 0, 10), xyz(10, 0, 30)))],
      ['end', d.own(line(xyz(5, 0, 7), xyz(15, 0, 8)))],
    ]);
    expect(d.heights([packed], at(5, 0)).map((h) => h.id)).toEqual(['end', 'through', 'arc']);
  });

  it('takes everything near, with no limit of candidates', () => {
    const d = drawing();
    const lines = Array.from({ length: 300 }, (_, i): [string, Entity] => [`l${i}`, d.own(line(xyz(0, 0, 100 + i), xyz(10 + i, 0, 100 + i)))]);
    expect(d.heights([d.pack(lines)], at(0, 0))).toHaveLength(300);
  });

  it('an entity the edit layer holds counts from there, not from its old cell', () => {
    const d = drawing();
    const old = d.pack([['l', d.own(line(xyz(0, 0, 10), xyz(10, 0, 20)))]]);
    const moved = d.pack([['l', d.own(line(xyz(0, 0, 55), xyz(10, 0, 20)))]]);
    expect(d.heights([old], at(0, 0), moved)).toEqual([{ height: 55, id: 'l' }]);
  });

  it('leaves out what a hidden layer holds', () => {
    const d = drawing();
    const packed = d.pack([['l', d.own(line(xyz(0, 0, 10), xyz(10, 0, 20)))]]);
    const set = new SnapCellSet();
    set.add(0, packed);
    const hidden = layerFilter([{ name: '0', rgb: [255, 255, 255], mode: 'hidden' }], 'pick');
    expect(set.heightsAt(at(0, 0), TOLERANCE, [0], hidden)).toEqual([]);
  });
});

describe('what a drawing without heights costs', () => {
  it('packs to the bytes it did before: no tag bit, no extra numbers', () => {
    const d = drawing();
    const circle = new Circle();
    circle.center = xyz(20, 0, 0);
    circle.radius = 2;
    const packed = d.pack([
      ['l', d.own(line(xyz(0, 0, 0), xyz(10, 0, 0)))],
      ['c', d.own(circle)],
    ]);
    // A segment is 3 header numbers and 4 coordinates, a circle 3 and 5.
    expect(packed.data.length).toBe(7 + 8);
    expect(Array.from(packed.data).filter((_, i) => i === 0 || i === 7).every((tag) => tag < 8)).toBe(true);
    expect(packed.frames).toBeUndefined();
    expect(packed.points).toEqual([]);
  });
});
