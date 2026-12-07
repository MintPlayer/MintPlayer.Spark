import { BlockRecord, Insert, STYLE_APP, writeKeyValues, XYZ, type RecordObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { rescaledLineType, rescaleEntity } from './scale-change';

// The drawing's scale (styles PRD D29, D31): print-size items are written at the scale, so a new scale rewrites them by
// the ratio of the two.

function printInsert(scale: number): Insert {
  const block = new BlockRecord('Survey$Pole');
  writeKeyValues(block, STYLE_APP, { kind: 'symbol', size: 'print' });
  const insert = new Insert();
  insert.block = block;
  insert.insertPoint = new XYZ(10, 20, 0);
  insert.xScale = scale;
  insert.yScale = scale;
  insert.zScale = scale;
  return insert;
}

describe('rescaleEntity', () => {
  it('scales an INSERT of a print-size symbol about its insertion point, from 1:500 to 1:1000', () => {
    const insert = printInsert(0.5);
    expect(rescaleEntity(insert, 1000 / 500, 1000)).toBe(true);
    expect(insert.xScale).toBeCloseTo(1, 9);
    expect(insert.yScale).toBeCloseTo(1, 9);
    expect([insert.insertPoint.x, insert.insertPoint.y]).toEqual([10, 20]);
  });

  it('puts the symbol back at its first size by the inverse ratio', () => {
    const insert = printInsert(0.5);
    rescaleEntity(insert, 2, 1000);
    rescaleEntity(insert, 0.5, 500);
    expect(insert.xScale).toBeCloseTo(0.5, 9);
  });

  it('leaves an INSERT of a world-size block alone', () => {
    const insert = printInsert(0.5);
    writeKeyValues(insert.block!, STYLE_APP, { kind: 'symbol', size: 'world' });
    expect(rescaleEntity(insert, 2, 1000)).toBe(false);
    expect(insert.xScale).toBe(0.5);
  });
});

describe('rescaledLineType', () => {
  it('leaves a linetype of the drawing\'s own (no print size) alone', () => {
    const own = { $t: 'LineType', name: 'DASHED', segments: [{ length: 2 }] } as unknown as RecordObject;
    expect(rescaledLineType(own, 2, 1000, new Map())).toBeNull();
  });
});
