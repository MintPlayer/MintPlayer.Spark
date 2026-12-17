import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BlockRecord,
  BlockTypeFlags,
  Circle,
  cloneEntity,
  DocumentLink,
  drawingReferenceEntities,
  Insert,
  Layer,
  Line,
  readCadFile,
  readDxf,
  type RecordObject,
  toRecords,
  fromRecords,
  UnitsType,
  unitFactor,
  writeDocumentDwg,
  writeDocumentDxf,
  XYZ,
  type CadDocument,
  type Entity,
} from './index';

// A generic reference to another document (docs/mercator_pcb_PRD.md D22, §5.8 J4).

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;

function put(document: CadDocument, block: BlockRecord, entity: Entity, layer: string): Entity {
  entity.handle = document.header.handleSeed++;
  entity.owner = block;
  entity.layer = document.layers.get(layer);
  block.entities.push(entity);
  return entity;
}

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const made = new Line();
  made.startPoint = new XYZ(x0, y0, 0);
  made.endPoint = new XYZ(x1, y1, 0);
  return made;
}

function withLayers(document: CadDocument, ...names: string[]): CadDocument {
  for (const name of names) {
    const layer = new Layer(name);
    layer.handle = document.header.handleSeed++;
    document.layers.add(layer);
  }
  return document;
}

function link(): DocumentLink {
  return Object.assign(new DocumentLink(), { sourceId: 'drawings/7', sourceName: 'Enclosure', sourceModified: '2026-12-17T10:00:00Z', frozen: true, layers: ['Walls', 'Holes'] });
}

const roundTrip = (document: CadDocument): CadDocument => {
  const records = toRecords(document);
  const parsed = JSON.parse(JSON.stringify({ schema: records.schema, document: records.document, records: [...records.records] })) as { schema: number; document: RecordObject; records: [string, RecordObject][] };
  return fromRecords({ schema: parsed.schema, document: parsed.document, records: new Map(parsed.records) });
};

/** A document with a block that is a reference, holding a line, inserted in the model space. */
function referencing(): CadDocument {
  const document = withLayers(template(), 'Walls');
  const block = new BlockRecord('XREF_Enclosure');
  block.handle = document.header.handleSeed++;
  block.link = link();
  document.blockRecords.add(block);
  put(document, block, line(0, 0, 10, 0), 'Walls');
  const insert = new Insert();
  insert.block = block;
  put(document, document.modelSpace()!, insert, '0');
  return document;
}

describe('a block that is a reference to a document', () => {
  it('keeps its link in the records', () => {
    const read = roundTrip(referencing());
    const block = read.blockRecords.get('XREF_Enclosure')!;
    expect(block.link).toBeInstanceOf(DocumentLink);
    expect(block.link).toMatchObject({ sourceId: 'drawings/7', sourceName: 'Enclosure', sourceModified: '2026-12-17T10:00:00Z', frozen: true });
    expect([...block.link!.layers]).toEqual(['Walls', 'Holes']);
    expect(block.entities).toHaveLength(1);
  });

  it('leaves an ordinary block without a link', () => {
    const read = roundTrip(referencing());
    expect(read.modelSpace()!.link).toBeNull();
  });

  const plain = (read: CadDocument): void => {
    const block = read.blockRecords.get('XREF_Enclosure')!;
    expect(block.link).toBeNull();
    // An exported reference is a plain block with its entities: no XRef flags, no path.
    expect(block.blockFlags & (BlockTypeFlags.XRef | BlockTypeFlags.XRefOverlay | BlockTypeFlags.XRefResolved)).toBe(0);
    expect(block.blockEntity.xRefPath).toBe('');
    expect(block.entities).toHaveLength(1);
    expect(block.entities[0]).toBeInstanceOf(Line);
    expect((block.entities[0] as Line).endPoint.x).toBe(10);
  };

  it('is dropped by a DXF export, which leaves a plain block with its entities', () => {
    plain(readCadFile(writeDocumentDxf(referencing()).data).document);
  });

  it('is dropped by a DWG export, which leaves a plain block with its entities', () => {
    plain(readCadFile(writeDocumentDwg(referencing()).data).document);
  });
});

describe('unitFactor', () => {
  it('converts between units, and keeps the numbers when one is unitless', () => {
    expect(unitFactor(UnitsType.Meters, UnitsType.Millimeters)).toBe(1000);
    expect(unitFactor(UnitsType.Inches, UnitsType.Millimeters)).toBeCloseTo(25.4);
    expect(unitFactor(UnitsType.Millimeters, UnitsType.Millimeters)).toBe(1);
    expect(unitFactor(UnitsType.Unitless, UnitsType.Meters)).toBe(1);
  });
});

describe('cloneEntity', () => {
  it('makes a fresh entity with handle 0 and no owner, sharing only what it refers to', () => {
    const document = withLayers(template(), 'Walls');
    const original = put(document, document.modelSpace()!, line(1, 2, 3, 4), 'Walls') as Line;
    const copy = cloneEntity(original) as Line;
    expect(copy).not.toBe(original);
    expect(copy.handle).toBe(0);
    expect(copy.owner).toBeNull();
    expect(copy.layer).toBe(original.layer);
    expect(copy.startPoint).not.toBe(original.startPoint);
    copy.endPoint = new XYZ(9, 9, 0);
    expect(original.endPoint.x).toBe(3);
    expect(original.handle).not.toBe(0);
  });
});

describe('drawingReferenceEntities', () => {
  it('copies the entities on the chosen layers, scaled to the target unit, onto its layers by name', () => {
    const source = withLayers(template(), 'Walls', 'Dims');
    source.header.insUnits = UnitsType.Meters;
    const model = source.modelSpace()!;
    put(source, model, line(1, 2, 3, 4), 'Walls');
    put(source, model, line(5, 5, 6, 6), 'Dims');
    const circle = new Circle();
    circle.center = new XYZ(2, 0, 0);
    circle.radius = 0.5;
    put(source, model, circle, 'walls');
    const target = withLayers(template(), 'Walls');
    target.header.insUnits = UnitsType.Millimeters;

    const { entities, skipped } = drawingReferenceEntities(source, ['Walls'], target);

    expect(skipped).toEqual([]);
    expect(entities).toHaveLength(2);
    const [first, second] = entities as [Line, Circle];
    expect(first.startPoint.x).toBe(1000);
    expect(first.endPoint.y).toBe(4000);
    expect(second.center.x).toBe(2000);
    expect(second.radius).toBe(500);
    expect(entities.every((entity) => entity.handle === 0 && entity.owner === null && entity.layer === target.layers.get('Walls'))).toBe(true);
    // The source is untouched.
    expect((model.entities[0] as Line).startPoint.x).toBe(1);
  });

  it('never copies another reference, nor an insert of a block the target lacks', () => {
    const source = withLayers(template(), 'Walls');
    const model = source.modelSpace()!;
    const other = new BlockRecord('XREF_Other');
    other.handle = source.header.handleSeed++;
    other.link = link();
    source.blockRecords.add(other);
    const shared = new BlockRecord('Shared');
    shared.handle = source.header.handleSeed++;
    source.blockRecords.add(shared);
    const lost = new BlockRecord('Lost');
    lost.handle = source.header.handleSeed++;
    source.blockRecords.add(lost);
    for (const block of [other, shared, lost]) {
      const insert = new Insert();
      insert.block = block;
      put(source, model, insert, 'Walls');
    }
    const target = withLayers(template(), 'Walls');
    const own = new BlockRecord('Shared');
    own.handle = target.header.handleSeed++;
    target.blockRecords.add(own);

    const { entities, skipped } = drawingReferenceEntities(source, ['Walls'], target);

    expect(entities).toHaveLength(1);
    expect((entities[0] as Insert).block).toBe(own);
    expect(skipped).toEqual([
      { kind: 'reference', name: 'XREF_Other' },
      { kind: 'block', name: 'Lost' },
    ]);
  });
});
