import { BlockRecord, blockModelSpaceName, CadDocument, Insert, Layer, Line, XYZ } from '@mintplayer/mercator-cad';
import {
  BlockBoxes,
  EntityMeasurer,
  CellPlacement,
  CELL_BYTES,
  CELL_ENTITIES,
  type CellNode,
  ENTRY,
  ENTRY_LENGTH,
  EntryStats,
  FLOOR_LEVEL,
  PACK_BYTES,
  type PendingBlock,
  ROOT,
  buildCells,
  cellBounds,
  cellKey,
  childNode,
  childOf,
  importMeasure,
  packBlocks,
} from './cells';
import { DrawContext, entityBounds } from './draw';

// D33's cells (docs/mercator_PRD.md §5.11).

const X = 152_345.678;
const Y = 171_234.567;

function entries(boxes: [number, number, number, number, number][]): Float64Array {
  const out = new Float64Array(boxes.length * ENTRY);
  boxes.forEach((b, i) => {
    out.set([b[0], b[1], b[2], b[3], i * 100, b[4], 0], i * ENTRY);
  });
  return out;
}

function cells(all: Float64Array, node: CellNode = ROOT): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const count = all.length / ENTRY;
  buildCells(all, Uint32Array.from({ length: count }, (_, i) => i), node, (at, items) => {
    const key = cellKey(at);
    expect(out.has(key), key).toBe(false);
    out.set(key, [...items].sort((a, b) => a - b));
  });
  return out;
}

// The tree the rule describes, one level at a time, with nothing skipped: what buildCells must give.
function naive(all: Float64Array, node: CellNode, items: number[], out: Map<string, number[]>): void {
  const stats = new EntryStats();
  for (const i of items) stats.add(all[i * ENTRY], all[i * ENTRY + 1], all[i * ENTRY + 2], all[i * ENTRY + 3], all[i * ENTRY + ENTRY_LENGTH]);
  if (stats.fits) {
    out.set(cellKey(node), [...items].sort((a, b) => a - b));
    return;
  }
  const parts: number[][] = [[], [], [], [], []];
  for (const i of items) parts[childOf(all[i * ENTRY], all[i * ENTRY + 1], all[i * ENTRY + 2], all[i * ENTRY + 3], node) + 1].push(i);
  if (parts[0].length > 0) out.set(cellKey(node), parts[0].sort((a, b) => a - b));
  for (let child = 0; child < 4; child++) if (parts[child + 1].length > 0) naive(all, childNode(node, child), parts[child + 1], out);
}

// Whether an entity's box lies in the node's bounds grown by half the node on each side.
function inLooseBounds(box: number[], node: CellNode): boolean {
  const [x0, y0, x1, y1] = cellBounds(node);
  const half = (x1 - x0) / 2;
  return box[0] >= x0 - half && box[1] >= y0 - half && box[2] <= x1 + half && box[3] <= y1 + half;
}

function nodeOf(key: string): CellNode {
  const [level, ix, iy] = key.split('/').map(Number);
  return { level, ix, iy };
}

describe('the cell of an entity', () => {
  it('goes to the child holding its centre, when its larger side fits the child', () => {
    const node: CellNode = { level: 4, ix: 2 ** 35, iy: 2 ** 35 };
    // The node covers [0, 16) twice; its children are 8 units.
    expect(childOf(1, 1, 3, 3, node)).toBe(0);
    expect(childOf(9, 1, 11, 3, node)).toBe(1);
    expect(childOf(1, 9, 3, 11, node)).toBe(2);
    expect(childOf(6, 6, 13, 13, node)).toBe(3);
    // Larger than a child, no box, outside the node, or on the floor: it stays.
    expect(childOf(0, 0, 9, 1, node)).toBe(-1);
    expect(childOf(NaN, NaN, NaN, NaN, node)).toBe(-1);
    expect(childOf(20, 20, 21, 21, node)).toBe(-1);
    expect(childOf(0, 0, 0, 0, { level: FLOOR_LEVEL, ix: 0, iy: 0 })).toBe(-1);
  });
});

describe('a block record\'s tree', () => {
  it('is one cell at the root while it is small', () => {
    const all = entries([[X, Y, X + 1, Y + 1, 10], [X + 5, Y, X + 6, Y + 1, 10]]);
    expect([...cells(all)]).toEqual([[cellKey(ROOT), [0, 1]]]);
  });

  it('splits past the entity bound, and each entity lies in its cell\'s grown bounds', () => {
    // A survey's dense points, a few long lines across them, and two entities without a box.
    const boxes: [number, number, number, number, number][] = [];
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 20_000; i++) {
      const x = X + random() * 500;
      const y = Y + random() * 300;
      boxes.push([x, y, x + random() * 0.5, y + random() * 0.5, 120]);
    }
    for (let i = 0; i < 50; i++) boxes.push([X, Y + i, X + 500, Y + i + 1, 300]);
    boxes.push([NaN, NaN, NaN, NaN, 50], [NaN, NaN, NaN, NaN, 50]);
    const all = entries(boxes);
    const built = cells(all);

    const reference = new Map<string, number[]>();
    naive(all, ROOT, boxes.map((_, i) => i), reference);
    expect([...built.keys()].sort()).toEqual([...reference.keys()].sort());
    for (const [key, items] of reference) expect(built.get(key), key).toEqual(items);

    const seen = new Set<number>();
    for (const [key, items] of built) {
      const node = nodeOf(key);
      for (const i of items) {
        expect(seen.has(i)).toBe(false);
        seen.add(i);
        if (!Number.isNaN(boxes[i][0])) expect(inLooseBounds(boxes[i], node), `${i} in ${key}`).toBe(true);
      }
    }
    expect(seen.size).toBe(boxes.length);
    // The two without a box stay at the root; the points end in cells of at most the bound.
    expect(built.get(cellKey(ROOT))).toEqual([20_050, 20_051]);
    const leaves = [...built.values()].filter((items) => items.every((i) => i < 20_000));
    expect(leaves.length).toBeGreaterThan(4);
    expect(Math.max(...leaves.map((items) => items.length))).toBeLessThanOrEqual(CELL_ENTITIES);
  });

  it('splits past the byte bound, and an entity larger than it is a cell of its own', () => {
    const boxes: [number, number, number, number, number][] = [];
    for (let i = 0; i < 12; i++) boxes.push([X + i * 10, Y, X + i * 10 + 1, Y + 1, 300_000]);
    boxes.push([X + 200, Y, X + 201, Y + 1, CELL_BYTES + 1]);
    const built = cells(entries(boxes));
    expect(built.size).toBeGreaterThan(1);
    for (const items of built.values()) {
      const bytes = items.reduce((sum, i) => sum + boxes[i][4], 0);
      expect(items.length === 1 || bytes <= CELL_BYTES).toBe(true);
    }
    expect([...built.values()].some((items) => items.length === 1 && items[0] === 12)).toBe(true);
  });
});

describe('a new entity\'s cell (§5.36)', () => {
  it('is the root while the tree is empty or one cell', () => {
    expect(new CellPlacement([]).place(X, Y, X + 1, Y + 1)).toEqual(ROOT);
    const one = new CellPlacement([ROOT]);
    expect(one.place(X, Y, X + 1, Y + 1)).toEqual(ROOT);
    expect(one.place(NaN, NaN, NaN, NaN)).toEqual(ROOT);
  });

  it('is the cell the import put an entity with that box in', () => {
    // The tree of the test above: dense points, long lines across them, two entities without a box.
    const boxes: [number, number, number, number, number][] = [];
    let seed = 11;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 20_000; i++) {
      const x = X + random() * 500;
      const y = Y + random() * 300;
      boxes.push([x, y, x + random() * 0.5, y + random() * 0.5, 120]);
    }
    for (let i = 0; i < 50; i++) boxes.push([X, Y + i, X + 500, Y + i + 1, 300]);
    boxes.push([NaN, NaN, NaN, NaN, 50]);
    const built = cells(entries(boxes));
    expect(built.size).toBeGreaterThan(4);

    const placement = new CellPlacement([...built.keys()].map(nodeOf));
    for (const [key, items] of built) {
      for (const i of items) expect(cellKey(placement.place(boxes[i][0], boxes[i][1], boxes[i][2], boxes[i][3])), `${i}`).toBe(key);
    }
  });

  it('is a new cell where the tree has none, and the next entity there joins it', () => {
    const boxes: [number, number, number, number, number][] = [];
    for (let i = 0; i < 2 * CELL_ENTITIES; i++) boxes.push([X + (i % 100), Y + Math.floor(i / 100), X + (i % 100) + 0.5, Y + Math.floor(i / 100) + 0.5, 100]);
    const built = cells(entries(boxes));
    const placement = new CellPlacement([...built.keys()].map(nodeOf));

    const far = [X + 5000, Y + 5000, X + 5001, Y + 5001];
    const node = placement.place(far[0], far[1], far[2], far[3]);
    expect(built.has(cellKey(node))).toBe(false);
    expect(inLooseBounds(far, node)).toBe(true);
    // It is not inside a stored cell's node, nor above one: no import cell overlaps it.
    for (const key of built.keys()) {
      const other = nodeOf(key);
      const [a0, b0, a1, b1] = cellBounds(other);
      const [c0, d0, c1, d1] = cellBounds(node);
      expect(a1 <= c0 || c1 <= a0 || b1 <= d0 || d1 <= b0, key).toBe(true);
    }

    placement.add(node);
    expect(placement.place(far[0] + 2, far[1] + 2, far[2] + 2, far[3] + 2)).toEqual(node);
    // The import's cells still take their own.
    expect(cellKey(placement.place(boxes[0][0], boxes[0][1], boxes[0][2], boxes[0][3]))).not.toBe(cellKey(node));
  });
});

describe('several new entities at once (surveying PRD S2)', () => {
  const points = (count: number, x: number, y: number): [number, number, number, number, number][] =>
    Array.from({ length: count }, (_, i) => [x + (i % 200), y + Math.floor(i / 200), x + (i % 200) + 0.5, y + Math.floor(i / 200) + 0.5, 100]);
  const counted = (nodes: readonly CellNode[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const node of nodes) counts.set(cellKey(node), (counts.get(cellKey(node)) ?? 0) + 1);
    return counts;
  };

  it('are divided in an empty layout as the import divides them', () => {
    const boxes = [...points(20_000, X, Y), [X, Y, X + 200, Y + 100, 100] as [number, number, number, number, number]];
    const all = entries(boxes);
    const placed = new CellPlacement([]).placeAll(all);
    for (const [key, items] of cells(all)) for (const i of items) expect(cellKey(placed[i]), `${i}`).toBe(key);
  });

  it('go under a leaf they do not fit in, and what it holds stays', () => {
    const placement = new CellPlacement([]);
    expect(counted(placement.placeAll(entries(points(4000, X, Y))))).toEqual(new Map([[cellKey(ROOT), 4000]]));
    // Room for 96 more, then no room: the next ones go to cells of their own, at the scale of what the leaf holds.
    expect(counted(placement.placeAll(entries(points(96, X, Y + 20)))).get(cellKey(ROOT))).toBe(96);
    const boxes = points(10_000, X, Y);
    const next = placement.placeAll(entries(boxes));
    const counts = counted(next);
    expect(counts.has(cellKey(ROOT))).toBe(false);
    expect(Math.max(...counts.values())).toBeLessThanOrEqual(CELL_ENTITIES);
    for (const node of next) expect(node.level).toBeLessThan(12);
    expect(next.every((node, i) => inLooseBounds(boxes[i], node))).toBe(true);
  });

  it('one by one join the cell made for the first, not a cell each', () => {
    const placement = new CellPlacement([]);
    placement.placeAll(entries(points(CELL_ENTITIES, X, Y)));
    const made = new Set(points(300, X, Y).map((box) => cellKey(placement.placeAll(entries([box]))[0])));
    expect(made.has(cellKey(ROOT))).toBe(false);
    expect(made.size).toBeLessThanOrEqual(4);
  });

  it('counts what the server says a cell holds', () => {
    const placement = new CellPlacement([]);
    placement.add(ROOT, CELL_ENTITIES, [X, Y, X + 200, Y + 20]);
    expect(placement.placeAll(entries(points(1, X, Y)))[0].level).toBeLessThan(12);
  });
});

describe('small blocks', () => {
  it('are packed in definition order, a pack up to its bound', () => {
    const third = Math.floor(PACK_BYTES / 3);
    const packs = packBlocks([
      { block: 1, bytes: third },
      { block: 2, bytes: third },
      { block: 3, bytes: third },
      { block: 4, bytes: third },
      { block: 5, bytes: PACK_BYTES * 2 },
      { block: 6, bytes: 10 },
    ]);
    expect(packs).toEqual([[1, 2, 3], [4], [5], [6]]);
  });
});

describe('an import\'s boxes', () => {
  function drawing() {
    const document = new CadDocument();
    const layer0 = new Layer('0');
    document.layers.add(layer0);
    const model = new BlockRecord(blockModelSpaceName);
    document.blockRecords.add(model);
    const block = new BlockRecord('B');
    block.begin.basePoint = new XYZ(1, 0, 0);
    document.blockRecords.add(block);
    const line = new Line();
    line.startPoint = new XYZ(1, 0, 0);
    line.endPoint = new XYZ(3, 1, 0);
    line.layer = layer0;
    const insert = new Insert();
    insert.block = block;
    insert.insertPoint = new XYZ(X, Y, 0);
    insert.rotation = Math.PI / 2;
    insert.xScale = 2;
    insert.yScale = 2;
    insert.layer = layer0;
    return { document, block, line, insert, context: new DrawContext(document) };
  }

  it('take a block by its box, through the INSERT\'s transform', () => {
    const d = drawing();
    const blocks = new BlockBoxes();
    blocks.add(d.block, entityBounds(d.line, d.context));
    const pending: PendingBlock[] = [];
    const box = importMeasure(d.insert, d.context, blocks, pending).box!;
    expect(pending).toEqual([]);
    // The block's box [1, 0]–[3, 1], from its base point (1, 0), scaled by 2 and turned a quarter: [X - 2, Y]–[X, Y + 4].
    expect(box[0]).toBeCloseTo(X - 2, 9);
    expect(box[1]).toBeCloseTo(Y, 9);
    expect(box[2]).toBeCloseTo(X, 9);
    expect(box[3]).toBeCloseTo(Y + 4, 9);

    // The same as the INSERT draws with the block's entities in memory.
    d.block.entities.push(d.line);
    d.line.owner = d.block;
    const drawn = entityBounds(d.insert, d.context)!;
    drawn.forEach((value, i) => expect(box[i]).toBeCloseTo(value, 9));
  });

  it('note a block not met yet', () => {
    const d = drawing();
    const pending: PendingBlock[] = [];
    expect(importMeasure(d.insert, d.context, new BlockBoxes(), pending)).toEqual({ box: null, primitives: 0 });
    expect(pending.map((p) => p.record)).toEqual([d.block]);
  });

  it('count what an entity draws, an INSERT its block\'s count once per row and column (§5.16)', () => {
    const d = drawing();
    const blocks = new BlockBoxes();
    const line = importMeasure(d.line, d.context, blocks, []);
    expect(line.primitives).toBe(1);
    blocks.add(d.block, line.box, line.primitives);
    blocks.add(d.block, line.box, line.primitives);
    expect(importMeasure(d.insert, d.context, blocks, []).primitives).toBe(2);
    d.insert.rowCount = 2;
    d.insert.columnCount = 3;
    expect(importMeasure(d.insert, d.context, blocks, []).primitives).toBe(12);
  });

  it('make an INSERT wait for a block whose own entities wait for another, until it is settled', () => {
    const d = drawing();
    const blocks = new BlockBoxes();
    blocks.add(d.block, entityBounds(d.line, d.context), 1);
    // One of the block's entities waits for a block defined after it: its box and count are not whole yet.
    blocks.wait(d.block);
    const pending: PendingBlock[] = [];
    expect(importMeasure(d.insert, d.context, blocks, pending).box).toBeNull();
    expect(pending.map((p) => p.record)).toEqual([d.block]);
    blocks.settled(d.block);
    expect(importMeasure(d.insert, d.context, blocks, []).primitives).toBe(1);
  });

  it('are known at once in an open document, where each block is measured with its first INSERT (library update PRD S4)', () => {
    const d = drawing();
    d.block.entities.push(d.line);
    d.line.owner = d.block;
    const outer = new BlockRecord('Outer');
    d.document.blockRecords.add(outer);
    outer.entities.push(d.insert, d.insert);
    const around = new Insert();
    around.block = outer;
    around.insertPoint = new XYZ(10, 0, 0);
    around.layer = d.insert.layer;

    const measurer = new EntityMeasurer(d.context);
    const { box, primitives } = measurer.measure(around);
    expect(primitives).toBe(2);
    [X - 2 + 10, Y, X + 10, Y + 4].forEach((value, i) => expect(box![i]).toBeCloseTo(value, 9));
    expect(measurer.measure(d.insert).box![3]).toBeCloseTo(Y + 4, 9);
    expect(measurer.measure(d.line).primitives).toBe(1);
  });

  it('end for a block that draws nothing, and for one that holds itself', () => {
    const d = drawing();
    const measurer = new EntityMeasurer(d.context);
    expect(measurer.measure(d.insert)).toEqual({ box: null, primitives: 0 });
    const own = drawing();
    own.block.entities.push(own.line, own.insert);
    expect(new EntityMeasurer(own.context).measure(own.insert).box).not.toBeNull();
  });
});
