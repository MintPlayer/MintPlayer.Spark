import { BlockRecord, blockModelSpaceName, CadDocument, Insert, Layer, Line, XYZ, type RecordObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { blockBoxesOf, entitiesOf, SystemMap } from './convert-records';

// What a conversion to another coordinate system needs beside the library (docs/mercator_surveying_PRD.md D26, M9).

const L72 = 'EPSG:31370';
const L08 = 'EPSG:3812';

describe('SystemMap', () => {
  it('counts in drawing units, whatever they are', () => {
    const metres = new SystemMap({ from: L72, to: L08, metresPerUnit: 1 });
    const millimetres = new SystemMap({ from: L72, to: L08, metresPerUnit: 0.001 });
    const [x, y] = metres.point([150_000, 170_000]);
    // The two systems lie 500 km apart on both axes, and up to a few metres besides.
    expect(Math.abs(x - 650_000)).toBeLessThan(200);
    expect(Math.abs(y - 670_000)).toBeLessThan(200);
    const [u, v] = millimetres.point([150_000_000, 170_000_000]);
    expect(u / 1000).toBeCloseTo(x, 6);
    expect(v / 1000).toBeCloseTo(y, 6);
    expect(millimetres.inArea([150_000_000, 170_000_000])).toBe(true);
    expect(millimetres.inArea([150_000, 170_000])).toBe(false);
  });

  it('knows what lies where the system has its coordinates', () => {
    const map = new SystemMap({ from: L72, to: L08, metresPerUnit: 1 });
    expect([map.inArea([150_000, 170_000]), map.inArea([0, 0]), map.inArea([650_000, 670_000])]).toEqual([true, false, false]);
    expect(new SystemMap({ from: 'EPSG:28992', to: L08, metresPerUnit: 1 }).inArea([150_000, 170_000])).toBe(false);
  });

  it('remembers a point that the grid does not hold', () => {
    const map = new SystemMap({ from: L72, to: L08, metresPerUnit: 1 });
    expect(map.outside).toBe(false);
    // No spec reads the grid: without it every point has the seven-parameter shift alone.
    map.point([150_000, 170_000]);
    expect(map.outside).toBe(true);
  });
});

describe('blockBoxesOf', () => {
  it('measures a block with what it inserts, and gives null for an empty or an unknown one', () => {
    const document = new CadDocument();
    const layer = new Layer('0');
    document.layers.add(layer);
    const block = (name: string, handle: number): BlockRecord => {
      const record = new BlockRecord(name);
      record.handle = handle;
      document.blockRecords.add(record);
      return record;
    };
    const line = (owner: BlockRecord, from: [number, number], to: [number, number]): void => {
      const entity = new Line();
      entity.startPoint = new XYZ(...from, 0);
      entity.endPoint = new XYZ(...to, 0);
      entity.layer = layer;
      entity.owner = owner;
      owner.entities.push(entity);
    };
    const insert = (owner: BlockRecord, inserted: BlockRecord, at: [number, number]): void => {
      const entity = new Insert();
      entity.block = inserted;
      entity.insertPoint = new XYZ(...at, 0);
      entity.layer = layer;
      entity.owner = owner;
      owner.entities.push(entity);
    };
    block(blockModelSpaceName, 0x1f);
    const inner = block('inner', 0xa0);
    line(inner, [0, 0], [2, 1]);
    const outer = block('outer', 0xa1);
    line(outer, [10, 10], [11, 11]);
    insert(outer, inner, [100, 50]);
    // A block that inserts itself ends there.
    insert(outer, outer, [1000, 1000]);
    block('empty', 0xa2);

    const box = blockBoxesOf(document);
    box('A1')!.slice(0, 2).forEach((value) => expect(value).toBeCloseTo(10, 9));
    expect(box('A1')![2]).toBeGreaterThanOrEqual(102);
    expect(box('A1')![3]).toBeGreaterThanOrEqual(51);
    expect(box('A0')).toEqual([0, 0, 2, 1]);
    expect([box('A2'), box('FF')]).toEqual([null, null]);
  });
});

describe('entitiesOf', () => {
  it('gives each entity with what travels with it, its own record first', () => {
    const insert: RecordObject = { $t: 'Insert', $k: 0, owner: { $h: '1F' } };
    const line: RecordObject = { $t: 'Line', $k: 1, owner: { $h: '1F' } };
    const attribute: RecordObject = { $t: 'AttributeEntity', owner: { $h: 'A' } };
    expect(entitiesOf([['C', attribute], ['A', insert], ['B', line]])).toEqual([
      { owner: '1F', records: [['A', insert], ['C', attribute]] },
      { owner: '1F', records: [['B', line]] },
    ]);
  });
});
