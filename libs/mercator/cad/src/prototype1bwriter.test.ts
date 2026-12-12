import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACadVersion, CadDocument, DwgBitReader, DwgPrototype1bWriter, readDwg } from './index';
import { CadDocumentBuilder } from './generated/io/documentbuilder';
import { DwgPrototype1bReader } from './generated/io/dwg/prototype1breader';
import { acdsGeometries } from './generated/io/dxf/dxfacdsdatawriter';
import { Region } from './generated/entities/modelergeometry';

const samples = process.env['MERCATOR_S4_SAMPLES'];

function readBack(bytes: Uint8Array) {
  const builder = new CadDocumentBuilder(new CadDocument(), []);
  new DwgPrototype1bReader(builder, DwgBitReader.create(ACadVersion.AC1032, bytes)).read();
  return builder;
}

// The records' handles and data, by handle.
function recordsOf(builder: CadDocumentBuilder): Map<number, Uint8Array | null> {
  const found = new Map<number, Uint8Array | null>();
  for (const record of builder.dataStorage!.records) {
    found.set(record.columns.get('AcDbDs::ID')!.handle, record.columns.get('ASM_Data')?.data ?? null);
  }
  return found;
}

describe('DWG data storage writer (prototype1bwriter.pg, TypeScript build)', () => {
  it('writes each R2013+ twin\'s ACIS data so that the reader finds every solid\'s and region\'s bytes', () => {
    if (!samples) return;
    for (const twin of ['AC1027', 'AC1032']) {
      const document = readDwg(new Uint8Array(readFileSync(join(samples, `sample_${twin}.dwg`)))).document;
      const geometries = acdsGeometries(document);
      expect(geometries.length, twin).toBeGreaterThan(0);
      const builder = readBack(new DwgPrototype1bWriter(geometries).write());
      expect(builder.notifications, twin).toEqual([]);
      const schemas = builder.dataStorage!.schemes.map(s => `${s.index} ${s.name}: ${s.embeddedRecords.map(r => `${r.name}/${r.type}`).join(', ')}`);
      expect(schemas, twin).toEqual([
        '0 AcDb_Thumbnail_Schema: AcDbDs::ID/10, Thumbnail_Data/15',
        '1 AcDbDs::TreatedAsObjectDataSchema: AcDbDs::TreatedAsObjectData/3',
        '2 AcDbDs::LegacySchema: AcDbDs::Legacy/3',
        '3 AcDbDs::IndexedPropertySchema: AcDs:Indexable/3',
        '4 AcDbDs::HandleAttributeSchema: AcDbDs::HandleAttribute/7',
        '5 AcDb3DSolid_ASM_Data: AcDbDs::ID/10, ASM_Data/15',
      ]);
      const records = recordsOf(builder);
      expect(records.size, twin).toBe(geometries.length);
      for (const geometry of geometries) {
        expect([...records.get(geometry.handle)!], `${twin} ${geometry.handle}`).toEqual([...geometry.acisData!]);
      }
    }
  });

  it('keeps data past 256 KiB in a blob segment, and the reader joins it', () => {
    const big = new Uint8Array(0x40000 + 77).map((_, i) => (i * 31) & 0xff);
    const small = new Uint8Array([1, 2, 3, 4, 5]);
    const a = new Region();
    a.handle = 0x40;
    a.acisData = big;
    const b = new Region();
    b.handle = 0x30;
    b.acisData = small;
    const bytes = new DwgPrototype1bWriter([a, b]).write();
    const records = recordsOf(readBack(bytes));
    expect([...records.keys()]).toEqual([0x30, 0x40]);
    expect([...records.get(0x30)!]).toEqual([...small]);
    expect(records.get(0x40)!.length).toBe(big.length);
    expect(records.get(0x40)!.every((x, i) => x === big[i])).toBe(true);
    // Every segment is a multiple of 0x80, and the file header states the section's size.
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    expect(view.getUint32(0, true)).toBe(0x6472616a);
    expect(view.getInt32(13 * 4, true)).toBe(bytes.length);
    expect(bytes.length % 0x80).toBe(0);
  });

  it('writes an empty store, whose reader finds the schemas and no records', () => {
    const builder = readBack(new DwgPrototype1bWriter([]).write());
    expect(builder.notifications).toEqual([]);
    expect(builder.dataStorage!.schemes.length).toBe(6);
    expect(builder.dataStorage!.records.length).toBe(0);
  });
});
