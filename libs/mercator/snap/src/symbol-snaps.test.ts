import { BlockRecord, blockModelSpaceName, CadDocument, Insert, Layer, Line, Point, STYLE_APP, writeKeyValues, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { EntityGeometry, isSymbolBlock } from './primitives';
import { SnapIndex, type SnapKind } from './snap-index';

// A placed symbol snaps at its hotspot (insertion) and its snap points (node), and its drawn geometry does not snap
// (styles PRD D26). An INSERT of any other block keeps snapping into its geometry.

const X = 150_000;
const Y = 170_000;
const only = (...kinds: SnapKind[]) => ({ kinds: new Set(kinds) });

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const line = new Line();
  line.startPoint = new XYZ(x0, y0, 0);
  line.endPoint = new XYZ(x1, y1, 0);
  return line;
}

function build() {
  const document = new CadDocument();
  const layer0 = new Layer('0');
  document.layers.add(layer0);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);

  // The symbol: a line from (0, 0) to (2, 0), the hotspot (its base point) at (1, 0), and a snap point at (3, 0).
  const symbol = new BlockRecord('Survey$Pole');
  symbol.begin.basePoint = new XYZ(1, 0, 0);
  writeKeyValues(symbol, STYLE_APP, { source: 'styles/1', layer: '3', version: 'v1', kind: 'symbol' });
  const drawn = line(0, 0, 2, 0);
  const snapPoint = new Point();
  snapPoint.location = new XYZ(3, 0, 0);
  writeKeyValues(snapPoint, STYLE_APP, { role: 'snap' });
  for (const entity of [drawn, snapPoint]) {
    entity.layer = layer0;
    entity.owner = symbol;
    symbol.entities.push(entity);
  }
  document.blockRecords.add(symbol);

  // An ordinary block of the same shape.
  const plain = new BlockRecord('Plain');
  plain.begin.basePoint = new XYZ(1, 0, 0);
  const plainLine = line(0, 0, 2, 0);
  plainLine.layer = layer0;
  plainLine.owner = plain;
  plain.entities.push(plainLine);
  document.blockRecords.add(plain);

  const insert = (block: BlockRecord, rotation: number, scale: number): Insert => {
    const insert = new Insert();
    insert.layer = layer0;
    insert.block = block;
    insert.insertPoint = new XYZ(X, Y, 0);
    insert.rotation = rotation;
    insert.xScale = scale;
    insert.yScale = scale;
    insert.owner = model;
    model.entities.push(insert);
    return insert;
  };
  const context = new DrawContext(document);
  return { document, layer0, symbol, plain, insert, context, index: (entities: [string, Entity][]) => new SnapIndex(new EntityGeometry(context), entities) };
}

describe('a placed symbol (D26)', () => {
  it('recognises a block by its STYLE_APP kind', () => {
    const d = build();
    expect(isSymbolBlock(d.symbol)).toBe(true);
    expect(isSymbolBlock(d.plain)).toBe(false);
  });

  it('snaps at its insertion point and its snap points, through the insert’s rotation and scale', () => {
    const d = build();
    const placed = d.insert(d.symbol, Math.PI / 2, 2);
    const index = d.index([['s', placed]]);
    expect(index.snap([X + 0.01, Y + 0.01], 0.1, only('insertion'))).toMatchObject({ kind: 'insertion', point: [X, Y], ids: ['s'] });
    // The snap point is 2 past the hotspot along +X in the block: twice that, turned a quarter, is +4 along +Y.
    const node = index.snap([X + 0.01, Y + 4.01], 0.1, only('node'))!;
    expect(node.kind).toBe('node');
    expect(node.point[0]).toBeCloseTo(X, 9);
    expect(node.point[1]).toBeCloseTo(Y + 4, 9);
  });

  it('does not snap to what it draws', () => {
    const d = build();
    const placed = d.insert(d.symbol, 0, 1);
    const index = d.index([['s', placed]]);
    // The drawn line runs from (X - 1, Y) to (X + 1, Y).
    expect(index.snap([X - 0.99, Y + 0.01], 0.1, only('endpoint', 'midpoint', 'nearest'))).toBeNull();
    expect(index.snap([X + 0.5, Y + 0.01], 0.1, only('nearest'))).toBeNull();
  });

  it('never offers a snap POINT of the block as anything but its node at the transformed place', () => {
    const d = build();
    const placed = d.insert(d.symbol, 0, 1);
    const index = d.index([['s', placed]]);
    expect(index.snap([X + 2.01, Y], 0.1, only('node'))).toMatchObject({ kind: 'node', point: [X + 2, Y] });
  });

  it('leaves an INSERT of any other block snapping into its geometry, as before', () => {
    const d = build();
    const placed = d.insert(d.plain, 0, 1);
    const index = d.index([['p', placed]]);
    expect(index.snap([X - 0.99, Y + 0.01], 0.1, only('endpoint'))).toMatchObject({ kind: 'endpoint', point: [X - 1, Y] });
    expect(index.snap([X + 0.01, Y + 0.01], 0.1, only('insertion'))).toMatchObject({ point: [X, Y] });
  });

  it('an array of the symbol has a hotspot in each cell', () => {
    const d = build();
    const placed = d.insert(d.symbol, 0, 1);
    placed.columnCount = 2;
    placed.columnSpacing = 10;
    const index = d.index([['s', placed]]);
    expect(index.snap([X + 10.01, Y], 0.1, only('insertion'))).toMatchObject({ point: [X + 10, Y] });
  });

  it('is left out where its layer is off, as everything on it is', () => {
    const d = build();
    const off = new Layer('UIT');
    off.isOn = false;
    d.document.layers.add(off);
    const placed = d.insert(d.symbol, 0, 1);
    placed.layer = off;
    expect(d.index([['s', placed]]).snap([X + 0.01, Y], 0.1)).toBeNull();
  });

  it('carries its layer on its primitives for the viewer’s layer state (§5.24)', () => {
    const d = build();
    const placed = d.insert(d.symbol, 0, 1);
    const geometry = new EntityGeometry(d.context, 'all');
    const primitives = geometry.primitives(placed, 0);
    const kinds = primitives.map((p) => (p.k === 'point' ? p.kind : p.k)).sort();
    expect(kinds).toEqual(['insertion', 'node']);
    for (const p of primitives) expect(p).toMatchObject({ layer: d.context.indexOf(d.layer0), top: d.context.indexOf(d.layer0) });
  });
});
