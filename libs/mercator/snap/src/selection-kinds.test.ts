import { BlockRecord, blockModelSpaceName, CadDocument, Insert, Layer, Line, STYLE_APP, writeKeyValues, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { CellSnaps, packSnaps, SnapCellSet } from './cell-snaps';
import { EntityGeometry, type Primitive } from './primitives';
import { pickEntityAmong, type PickCandidate } from './selection';

// What a click picks (docs/mercator_leftovers_PRD.md D20, G7): anywhere inside a symbol's drawn box, and the kind of
// shape decides who wins: points, lines, point symbols and texts, symbols along a line, planes. Within a kind, the nearest.

const X = 150_000;
const Y = 170_000;

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const line = new Line();
  line.startPoint = new XYZ(x0, y0, 0);
  line.endPoint = new XYZ(x1, y1, 0);
  return line;
}

/** A symbol block drawn as a rectangle from (0, 0) to (width, height), its hotspot at (cx, cy). */
function symbolBlock(document: CadDocument, layer: Layer, name: string, width: number, height: number, hotspot: [number, number]): BlockRecord {
  const record = new BlockRecord(name);
  record.begin.basePoint = new XYZ(hotspot[0], hotspot[1], 0);
  writeKeyValues(record, STYLE_APP, { source: 'styles/1', layer: '3', version: 'v1', kind: 'symbol' });
  for (const [a, b, c, d] of [
    [0, 0, width, 0],
    [width, 0, width, height],
    [width, height, 0, height],
    [0, height, 0, 0],
  ]) {
    const side = line(a, b, c, d);
    side.layer = layer;
    side.owner = record;
    record.entities.push(side);
  }
  document.blockRecords.add(record);
  return record;
}

function build() {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const entities: [string, Entity][] = [];
  const add = (id: string, entity: Entity): void => {
    entity.layer = layer;
    entity.owner = model;
    model.entities.push(entity);
    entities.push([id, entity]);
  };
  const place = (id: string, block: BlockRecord, at: [number, number], rotation = 0, scale = 1): void => {
    const insert = new Insert();
    insert.block = block;
    insert.insertPoint = new XYZ(X + at[0], Y + at[1], 0);
    insert.rotation = rotation;
    insert.xScale = scale;
    insert.yScale = scale;
    add(id, insert);
  };
  const pick = (cursor: [number, number], radius = 0.1): string | null => {
    const set = new SnapCellSet();
    set.add(0, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), entities));
    return set.pickEntity([X + cursor[0], Y + cursor[1]], radius, [0])?.handle ?? null;
  };
  return { document, layer, add, place, pick, entities };
}

describe('picking a symbol by its drawn box (D20)', () => {
  it('picks anywhere inside the box, not only at the insertion point or on the drawn lines', () => {
    const d = build();
    // A 4 by 2 symbol, hotspot at its middle.
    d.place('s', symbolBlock(d.document, d.layer, 'Box', 4, 2, [2, 1]), [0, 0]);
    expect(d.pick([1.2, 0.4])).toBe('s');
    expect(d.pick([-1.9, -0.9])).toBe('s');
    expect(d.pick([2.5, 0])).toBeNull();
    expect(d.pick([0, 1.5])).toBeNull();
  });

  it('turns the box with the symbol, not as its bounding rectangle', () => {
    const d = build();
    // A bar of 4 by 0.5 with its hotspot at one end, turned 45 degrees: the bounding rectangle holds (1.9, 0.1), the bar does not.
    d.place('s', symbolBlock(d.document, d.layer, 'Bar', 4, 0.5, [0, 0]), [0, 0], Math.PI / 4);
    expect(d.pick([1.5, 1.5])).toBe('s');
    expect(d.pick([1.9, 0.1], 0.05)).toBeNull();
  });

  it('takes the box at the symbol’s own size, through the insert’s scale', () => {
    const d = build();
    d.place('s', symbolBlock(d.document, d.layer, 'Box', 4, 2, [2, 1]), [0, 0], 0, 3);
    expect(d.pick([5, 2.5])).toBe('s');
    expect(d.pick([7, 0])).toBeNull();
  });

  it('a line through the box wins where the click is within the pick radius of it, the symbol elsewhere', () => {
    const d = build();
    d.place('s', symbolBlock(d.document, d.layer, 'Box', 4, 2, [2, 1]), [0, 0]);
    d.add('l', line(X - 6, Y + 0.6, X + 6, Y + 0.6));
    expect(d.pick([1, 0.65])).toBe('l');
    expect(d.pick([1, 0.2])).toBe('s');
  });

  it('a point wins over a line: the insertion point of a symbol on a line is picked first', () => {
    const d = build();
    d.place('s', symbolBlock(d.document, d.layer, 'Box', 4, 2, [2, 1]), [0, 0]);
    d.add('l', line(X - 6, Y, X + 6, Y));
    expect(d.pick([0.03, 0.02])).toBe('s');
    expect(d.pick([1, 0.02])).toBe('l');
  });

  it('inside the boxes of two symbols, the smaller box wins: a small symbol inside a big one stays reachable', () => {
    const d = build();
    d.place('big', symbolBlock(d.document, d.layer, 'Big', 100, 100, [50, 50]), [0, 0]);
    d.place('small', symbolBlock(d.document, d.layer, 'Small', 2, 2, [1, 1]), [10, 10]);
    expect(d.pick([10.5, 10.5])).toBe('small');
    expect(d.pick([-30, 20])).toBe('big');
  });
});

describe('the pack keeps what a primitive belongs to', () => {
  it('gives it back as along a line, or the edge of a plane', () => {
    const primitives: Primitive[] = [
      { k: 'segment', a: [0, 0], b: [1, 0] },
      { k: 'segment', a: [0, 0], b: [1, 0], along: true },
      { k: 'segment', a: [0, 0], b: [1, 1], chord: true, fill: true },
      { k: 'arc', c: [0, 0], r: 1, start: 0, end: 1, full: false, along: true },
      { k: 'point', p: [0, 0], kind: 'node', along: true },
    ];
    const fake = {
      items: () => [{ sub: 0, box: [0, 0, 1, 1] as [number, number, number, number] }],
      primitives: () => primitives,
    } as unknown as EntityGeometry;
    const back = new CellSnaps(packSnaps(fake, [['1', new Line()]])).near([0.5, 0.5], 1)[0].item.primitives;
    expect(back.map((p) => [p.along === true, p.fill === true])).toEqual([
      [false, false],
      [true, false],
      [false, true],
      [true, false],
      [true, false],
    ]);
  });
});

describe('the order of kinds (D20)', () => {
  const candidate = (id: string, primitives: Primitive[], extra: Partial<PickCandidate> = {}): PickCandidate => ({ item: { id, primitives }, box: 0, ...extra });
  const along: Primitive = { k: 'segment', a: [-1, 0], b: [1, 0], along: true };
  const plane: Primitive = { k: 'segment', a: [-1, 0], b: [1, 0], chord: true, fill: true };
  const wire: Primitive = { k: 'segment', a: [-1, 0], b: [1, 0] };
  const node: Primitive = { k: 'point', p: [0, 0], kind: 'node' };
  const insertion: Primitive = { k: 'point', p: [0, 0], kind: 'insertion' };

  it('points, lines, symbols, symbols along a line, planes', () => {
    const box = candidate('symbol', [insertion], { area: 4 });
    const farBox = candidate('symbol', [{ k: 'point', p: [5, 5], kind: 'insertion' }], { area: 4 });
    expect(pickEntityAmong([0, 0], 0.1, [candidate('plane', [plane]), candidate('along', [along]), farBox, candidate('wire', [wire]), candidate('node', [node])])).toBe('node');
    expect(pickEntityAmong([0, 0.05], 0.1, [candidate('plane', [plane]), candidate('along', [along]), farBox, candidate('wire', [wire])])).toBe('wire');
    expect(pickEntityAmong([0, 0.05], 0.1, [candidate('plane', [plane]), candidate('along', [along]), farBox])).toBe('symbol');
    expect(pickEntityAmong([0, 0.05], 0.1, [candidate('plane', [plane]), candidate('along', [along])])).toBe('along');
    expect(pickEntityAmong([0, 0.05], 0.1, [candidate('plane', [plane])])).toBe('plane');
    expect(pickEntityAmong([0, 0.5], 0.1, [candidate('plane', [plane]), box])).toBe('symbol');
    expect(pickEntityAmong([0, 3], 0.1, [candidate('plane', [plane], { box: 3 })])).toBeNull();
  });

  // D41: a plane's edge is most often the lines round it, which go first, so without its inside it can't be picked.
  describe('the inside of a plane', () => {
    const ring = (x0: number, y0: number, x1: number, y1: number): Primitive[] => {
      const corners: [number, number][] = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ];
      return corners.map((a, i): Primitive => ({ k: 'segment', a, b: corners[(i + 1) % 4], chord: true, fill: true }));
    };
    const parcel = candidate('parcel', ring(0, 0, 10, 10), { area: 100 });
    const round = candidate(
      'boundary',
      ring(0, 0, 10, 10).map((p): Primitive => ({ ...p, fill: undefined })),
      { area: 100 },
    );

    it('picks the plane where nothing else is, and at its edge the line', () => {
      expect(pickEntityAmong([5, 5], 0.1, [round, parcel])).toBe('parcel');
      expect(pickEntityAmong([9.95, 5], 0.1, [parcel, round])).toBe('boundary');
      expect(pickEntityAmong([5, 5], 0.1, [parcel, candidate('wire', [{ k: 'segment', a: [0, 5.05], b: [10, 5.05] }])])).toBe('wire');
      expect(pickEntityAmong([5, 5], 0.1, [parcel, candidate('symbol', [{ k: 'point', p: [5.5, 5.5], kind: 'insertion' }], { area: 4 })])).toBe('symbol');
      expect(pickEntityAmong([11, 5], 0.1, [candidate('parcel', ring(0, 0, 10, 10), { box: 1 })])).toBeNull();
    });

    it('picks the smaller of two planes, and the one that holds the click before one it only touches', () => {
      const house = candidate('house', ring(2, 2, 4, 4), { area: 4 });
      const neighbour = candidate('neighbour', ring(10, 0, 20, 10), { box: 0.05 });
      expect(pickEntityAmong([3, 3], 0.1, [parcel, house])).toBe('house');
      expect(pickEntityAmong([9.95, 5], 0.1, [neighbour, parcel])).toBe('parcel');
    });

    it('a hole is not inside, and a tap that means a rectangle sees the edge only', () => {
      const holed = candidate('holed', [...ring(0, 0, 10, 10), ...ring(4, 4, 6, 6)], { area: 100 });
      expect(pickEntityAmong([5, 5], 0.1, [holed])).toBeNull();
      expect(pickEntityAmong([2, 2], 0.1, [holed])).toBe('holed');
      expect(pickEntityAmong([5, 5], 0.1, [parcel], false)).toBeNull();
      expect(pickEntityAmong([9.95, 5], 0.1, [parcel], false)).toBe('parcel');
    });
  });

  it('within a kind, the nearest wins; among symbols, the smaller box', () => {
    const near: Primitive = { k: 'segment', a: [-1, 0.02], b: [1, 0.02] };
    expect(pickEntityAmong([0, 0.05], 0.1, [candidate('far', [{ k: 'segment', a: [-1, 0.1], b: [1, 0.1] }]), candidate('near', [near])])).toBe('near');
    const at = (id: string, area: number): PickCandidate => candidate(id, [{ k: 'point', p: [9, 9], kind: 'insertion' }], { area });
    expect(pickEntityAmong([0, 0], 0.1, [at('big', 100), at('small', 4), at('middle', 40)])).toBe('small');
  });
});
