import { describe, expect, it } from 'vitest';
import { BlockRecord, blockModelSpaceName, CadDictionary, CadDocument, Insert, Layer, XYZ } from '@mintplayer/mercator-cad';
import { buildImportPayload, DEFAULT_IMPORT_OPTIONS, placementMatrix } from './import-into';

const apply = (m: readonly number[], p: [number, number]): [number, number] => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

describe('placementMatrix', () => {
  it('places by system: the origin and the angle, after the unit scale', () => {
    const placed = placementMatrix({ kind: 'system', ucs: { name: 'S', origin: [100, 200], angle: Math.PI / 2 } }, null, 1);
    const [x, y] = apply(placed!.matrix, [1, 0]);
    expect(x).toBeCloseTo(100);
    expect(y).toBeCloseTo(201);
  });

  it('scales by the unit scale', () => {
    const placed = placementMatrix({ kind: 'system', ucs: { name: null, origin: [0, 0], angle: 0 } }, null, 0.001);
    expect(apply(placed!.matrix, [1000, 0])[0]).toBeCloseTo(1);
  });

  it('places by CRS: identical systems leave the shapes where they are', () => {
    const placed = placementMatrix({ kind: 'crs', from: 'EPSG:31370', to: 'EPSG:31370' }, [100000, 100000, 100100, 100100], 1);
    expect(placed).not.toBeNull();
    expect(placed!.error).toBeLessThan(0.01);
    const [x, y] = apply(placed!.matrix, [100050, 100050]);
    expect(x).toBeCloseTo(100050, 2);
    expect(y).toBeCloseTo(100050, 2);
  });

  it('refuses a CRS proj4 does not know', () => {
    expect(placementMatrix({ kind: 'crs', from: 'EPSG:999999', to: 'EPSG:31370' }, [0, 0, 10, 10], 1)).toBeNull();
  });
});

describe('buildImportPayload', () => {
  it('keeps the height of a block that becomes a point', () => {
    const document = new CadDocument();
    document.header.handleSeed = 0x1000;
    const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
    tables.forEach((table, i) => (table.handle = 1 + i));
    document.rootDictionary = Object.assign(new CadDictionary(), { handle: 0x51 });
    const layer = new Layer('0');
    layer.handle = 0x10;
    document.layers.add(layer);
    const model = new BlockRecord(blockModelSpaceName);
    model.handle = 0x1f;
    document.blockRecords.add(model);
    const block = new BlockRecord('mast');
    block.handle = 0xa0;
    document.blockRecords.add(block);
    const insert = new Insert();
    insert.block = block;
    insert.insertPoint = new XYZ(3, 4, 7.25);
    insert.layer = layer;
    insert.handle = 0x50;
    insert.owner = model;
    model.entities.push(insert);
    const { payload } = buildImportPayload(document, { ...DEFAULT_IMPORT_OPTIONS, blocks: 'points' }, 'id', 'file.dxf');
    const point = payload.shapes.flatMap((shape) => shape.map(([, record]) => record)).find((record) => record.$t === 'Point');
    expect(JSON.stringify(point)).toContain('7.25');
  });
});
