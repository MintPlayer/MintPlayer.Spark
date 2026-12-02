import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion, DwgWriterConfiguration, DxfWriterConfiguration, readDwg, readDxf, UnknownNonGraphicalObject, writeDwg,
  writeDxf,
} from './index';

// D9's opaque round-tripping: what the model does not hold (unknown objects and entities, proxies) is kept as its
// file held it and written back into the same format and version. AutoCAD's twins have the objects every real
// drawing has (MATERIAL, VISUALSTYLE), which 378 of the owner's 382 DWGs lost on reading (PRD §5.7).
const samples = process.env['MERCATOR_S4_SAMPLES'];
// The versions the DWG writer writes (R2007 is not offered, D9).
const twins: [string, ACadVersion][] = [
  ['AC1015', ACadVersion.AC1015], ['AC1018', ACadVersion.AC1018], ['AC1024', ACadVersion.AC1024],
  ['AC1027', ACadVersion.AC1027], ['AC1032', ACadVersion.AC1032],
];
const sample = (name: string) => new Uint8Array(readFileSync(join(samples!, name)));

// A named-object dictionary's entries: each name with its object's name, and the object itself.
const entries = (document: any, key: string) => {
  const dictionary = document.rootDictionary?.get(key);
  if (dictionary == null) return [];
  const names: string[] = dictionary.entryNames();
  const objects: any[] = dictionary.entries();
  return names.map((name, i) => ({ name, type: objects[i].objectName(), item: objects[i] }));
};
const shape = (list: { name: string; type: string }[]) => list.map(e => `${e.name}: ${e.type}`).sort();
// Every drawing's three materials, among the twins' others (11 in all: "Aluminum Cast", "Bamboo", …).
const expectMaterials = (list: { name: string; type: string }[]) => {
  expect(shape(list)).toEqual(expect.arrayContaining(['ByBlock: MATERIAL', 'ByLayer: MATERIAL', 'Global: MATERIAL']));
  expect(list.every(e => e.type === 'MATERIAL')).toBe(true);
};

describe.skipIf(!samples)('opaque round-tripping (TypeScript build)', () => {
  it.each(twins)('keeps the materials of %s.dwg and writes them back, byte for byte', (name, version) => {
    const read = readDwg(sample(`sample_${name}.dwg`));
    const materials = entries(read.document, 'ACAD_MATERIAL');
    expectMaterials(materials);
    expect(materials.every(e => e.item instanceof UnknownNonGraphicalObject && e.item.dwg != null)).toBe(true);
    const written = writeDwg(read.document, new DwgWriterConfiguration());
    expect(written.notifications.filter(n => n.message.includes('MATERIAL')).map(n => n.message)).toEqual([]);
    const back = readDwg(written.data);
    expect(back.document.header.version).toBe(version);
    const again = entries(back.document, 'ACAD_MATERIAL');
    expect(shape(again)).toEqual(shape(materials));
    for (const entry of materials) {
      const twin = again.find(e => e.name === entry.name)!.item;
      expect([entry.name, twin.handle, [...twin.dwg.data]]).toEqual([entry.name, entry.item.handle, [...entry.item.dwg.data]]);
    }
    // VISUALSTYLE too, which every real drawing has.
    expect(shape(entries(back.document, 'ACAD_VISUALSTYLE'))).toEqual(shape(entries(read.document, 'ACAD_VISUALSTYLE')));
    expect(entries(read.document, 'ACAD_VISUALSTYLE').length).toBeGreaterThan(0);
  });

  it.each(twins)('keeps the materials of %s_ascii.dxf and writes their groups back', name => {
    const read = readDxf(sample(`sample_${name}_ascii.dxf`));
    const materials = entries(read.document, 'ACAD_MATERIAL');
    expectMaterials(materials);
    expect(materials.every(e => e.item instanceof UnknownNonGraphicalObject && e.item.dxf != null)).toBe(true);
    const back = readDxf(writeDxf(read.document, false, new DxfWriterConfiguration()).data);
    const again = entries(back.document, 'ACAD_MATERIAL');
    expect(shape(again)).toEqual(shape(materials));
    const groups = (item: any) => item.dxf.groups.map((g: any) =>
      `${g.code}=${JSON.stringify(g.value, (_, v) => (typeof v === 'bigint' ? `${v}n` : v))}`);
    for (const entry of materials) {
      const twin = again.find(e => e.name === entry.name)!.item;
      expect([entry.name, ...groups(twin)]).toEqual([entry.name, ...groups(entry.item)]);
    }
  });

  it('leaves them out of another version, or the other format, with a notification per type', () => {
    const read = readDwg(sample('sample_AC1032.dwg'));
    read.document.header.version = ACadVersion.AC1027;
    const older = writeDwg(read.document, new DwgWriterConfiguration());
    expect(older.notifications.map(n => n.message)).toContain(
      'MATERIAL was read from a DWG AC1032 and is written only to that format and version; left out');
    expect(entries(readDwg(older.data).document, 'ACAD_MATERIAL')).toEqual([]);
    const dxf = writeDxf(readDwg(sample('sample_AC1032.dwg')).document, false, new DxfWriterConfiguration());
    expect(dxf.notifications.map(n => n.message)).toContain(
      'MATERIAL was read from a DWG AC1032 and is written only to that format and version; left out');
    expect(entries(readDxf(dxf.data).document, 'ACAD_MATERIAL')).toEqual([]);
  });
});
