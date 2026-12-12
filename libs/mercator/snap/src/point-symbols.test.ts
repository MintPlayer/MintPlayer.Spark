import { BlockRecord, COMMENT_APP, CadDocument, Color, Insert, Layer, Line, Point, STYLE_APP, readText, writeKeyValues, writeText, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { connectVertices, linksOf, moveNode, nodeMembers, pointNode, setLinks, vertexSlots } from './nodes';
import { insertToPoint, pointToInsert, symbolInsert } from './point-symbols';

// A point's symbol (styles PRD D28): POINTs become INSERTs of a symbol at the same place, with their layer, colour and
// comment, and back. A node that names the point by its handle keeps naming the INSERT, because the handle is kept.

function symbolBlock(): BlockRecord {
  const block = new BlockRecord('Survey$Pole');
  writeKeyValues(block, STYLE_APP, { source: 'styles/1', layer: '3', version: 'v1', kind: 'symbol' });
  return block;
}

function survey() {
  const layer = new Layer('Bomen');
  const point = new Point();
  point.handle = 0x2a;
  point.location = new XYZ(10, 20, 3);
  point.layer = layer;
  point.color = Color.fromIndex(3);
  point.owner = new BlockRecord('*Model_Space');
  writeText(point, COMMENT_APP, 'Eik, 40 cm');
  return { layer, point };
}

describe('POINT to INSERT (D28)', () => {
  it('puts an INSERT of the symbol at the same place, with its handle, layer, colour, owner and comment', () => {
    const { layer, point } = survey();
    const block = symbolBlock();
    const insert = pointToInsert(point, block, 0.5, 0);
    expect(insert).toBeInstanceOf(Insert);
    expect(insert.handle).toBe(0x2a);
    expect(insert.insertPoint).toEqual(new XYZ(10, 20, 3));
    expect(insert.block).toBe(block);
    expect(insert.layer).toBe(layer);
    expect(insert.color).toBe(point.color);
    expect(insert.owner).toBe(point.owner);
    expect(readText(insert, COMMENT_APP)).toBe('Eik, 40 cm');
    expect([insert.xScale, insert.yScale, insert.zScale]).toEqual([0.5, 0.5, 0.5]);
  });

  it('takes the symbol’s rotation', () => {
    const { point } = survey();
    expect(pointToInsert(point, symbolBlock(), 1, 1.25).rotation).toBe(1.25);
  });

  it('refuses a block that is not a symbol', () => {
    const { point } = survey();
    expect(() => pointToInsert(point, new BlockRecord('Plain'), 1, 0)).toThrow(/symbol/);
  });
});

describe('INSERT back to POINT (D28)', () => {
  it('writes a POINT where the insertion point is, with the same handle, layer, colour and comment', () => {
    const { layer, point } = survey();
    const back = insertToPoint(pointToInsert(point, symbolBlock(), 1, 0));
    expect(back).toBeInstanceOf(Point);
    expect(back.handle).toBe(0x2a);
    expect(back.location).toEqual(new XYZ(10, 20, 3));
    expect(back.layer).toBe(layer);
    expect(back.color).toBe(point.color);
    expect(readText(back, COMMENT_APP)).toBe('Eik, 40 cm');
  });

  it('knows a symbol INSERT from any other', () => {
    const { point } = survey();
    const symbol = pointToInsert(point, symbolBlock(), 1, 0);
    const other = new Insert();
    other.block = new BlockRecord('Plain');
    expect(symbolInsert(symbol)).toBe(true);
    expect(symbolInsert(other)).toBe(false);
    expect(symbolInsert(point)).toBe(false);
  });
});

describe('nodes through the replacement (D28, S4)', () => {
  function withLinework(): { line: Line; insert: Insert; point: Point } {
    const { point } = survey();
    point.location = new XYZ(10, 20, 0);
    const line = new Line();
    line.handle = 0x30;
    line.startPoint = new XYZ(10, 20, 0);
    line.endPoint = new XYZ(30, 20, 0);
    // The line's first vertex names the point's node.
    setLinks(line, new Map([[0, { node: pointNode(point), at: [10, 20] as [number, number] }]]));
    return { line, insert: pointToInsert(point, symbolBlock(), 1, 0), point };
  }

  it('keeps the node’s name: the link of the linework still names the same handle', () => {
    const { line, insert, point } = withLinework();
    expect(pointNode(insert)).toBe(pointNode(point));
    expect(linksOf(line).get(0)?.node).toBe(pointNode(insert));
  });

  it('gives a symbol INSERT one vertex, its insertion point', () => {
    const { insert } = withLinework();
    const [slot] = vertexSlots(insert);
    expect(slot.at).toEqual([10, 20]);
    slot.move([11, 21]);
    expect(insert.insertPoint).toEqual(new XYZ(11, 21, 0));
  });

  it('gives an INSERT of another block none', () => {
    const insert = new Insert();
    insert.block = new BlockRecord('Plain');
    expect(vertexSlots(insert)).toEqual([]);
  });

  it('lets the INSERT be the node: moving the node moves the INSERT and the linework with it', () => {
    const { line, insert } = withLinework();
    const entities: Entity[] = [line, insert];
    expect(nodeMembers(entities, pointNode(insert)).map((member) => member.entity)).toEqual([line, insert]);
    const changed = moveNode(entities, pointNode(insert), [12, 22]);
    expect(changed.has(line) && changed.has(insert)).toBe(true);
    expect(insert.insertPoint).toEqual(new XYZ(12, 22, 0));
    expect(line.startPoint).toEqual(new XYZ(12, 22, 0));
    expect(linksOf(line).get(0)?.at).toEqual([12, 22]);
  });

  it('CONNECT takes the symbol INSERT as the node at a vertex there, as it takes a POINT', () => {
    const { line, insert } = withLinework();
    setLinks(line, new Map());
    const result = connectVertices([line, insert], 0.001, () => 'J1');
    expect(result.nodes).toBe(1);
    expect(linksOf(line).get(0)?.node).toBe(pointNode(insert));
    // The INSERT keeps no link of its own: it is the node.
    expect(linksOf(insert).size).toBe(0);
  });
});
