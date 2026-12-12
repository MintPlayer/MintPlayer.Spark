import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion, DwgWriterConfiguration, DxfWriterConfiguration, readDwg, readDxf, writeDwg, writeDxf,
} from './index';

// A known object's links to objects the model reads as unknown ones (links.pg): an entity's and a layer's material,
// the visual style (and background and sun) of a VPORT, VIEW and viewport, a 3D solid's history. ACadSharp keeps the
// materials and visual styles and drops the rest; before these were kept, a written drawing named none of them and
// lost the solids' history objects (PRD §5.7).
const samples = process.env['MERCATOR_S4_SAMPLES'];
const sample = (name: string) => new Uint8Array(readFileSync(join(samples!, name)));
// The twins from R2007, where the links start, and the ones the DWG writer writes (R2007 is not offered, D9).
const dxfTwins = ['AC1021', 'AC1024', 'AC1027', 'AC1032'];
const dwgTwins: [string, ACadVersion][] = [
  ['AC1024', ACadVersion.AC1024], ['AC1027', ACadVersion.AC1027], ['AC1032', ACadVersion.AC1032],
];

// Each link, counted: the holder, the member and the target's type, with its name in ACAD_MATERIAL or
// ACAD_VISUALSTYLE and whether the holder owns it.
function links(document: any): string[] {
  const names = new Map<any, string>();
  for (const key of ['ACAD_MATERIAL', 'ACAD_VISUALSTYLE']) {
    const dictionary = document.rootDictionary?.get(key);
    if (dictionary == null) continue;
    const entryNames: string[] = dictionary.entryNames();
    dictionary.entries().forEach((item: any, i: number) => names.set(item, entryNames[i]));
  }
  const counts = new Map<string, number>();
  const visit = (item: any, label: string) => {
    for (const key of ['material', 'background', 'visualStyle', 'shadePlot', 'sun', 'history']) {
      const target = item[key];
      if (target == null) continue;
      const shown = `${label}.${key}: ${target.objectName()}${names.has(target) ? ` "${names.get(target)}"` : ''}`
        + (target.owner === item ? ' owned' : '');
      counts.set(shown, (counts.get(shown) ?? 0) + 1);
    }
  };
  for (const table of ['layers', 'vports', 'views']) {
    for (let i = 0; i < document[table].count; i++) visit(document[table].at(i), table);
  }
  for (let i = 0; i < document.blockRecords.count; i++) {
    for (const entity of document.blockRecords.at(i).entities) visit(entity, entity.objectName());
  }
  return [...counts].map(([shown, count]) => `${count} ${shown}`).sort();
}

// What every twin from R2007 links to, but for the layers' count (21 in AC1021, 19 in the others).
const expected = (layers: number) => [
  '1 CIRCLE.material: MATERIAL "Aluminum Cast"',
  '1 CIRCLE.material: MATERIAL "Asphalt - Wet"',
  '1 CIRCLE.material: MATERIAL "Bamboo"',
  '1 CIRCLE.material: MATERIAL "Beech"',
  // DXF 347 to the ByBlock material; the DWG's flags 01, which ACadSharp drops.
  '1 POINT.material: MATERIAL "ByBlock"',
  '1 views.visualStyle: VISUALSTYLE "2dWireframe"',
  '1 vports.visualStyle: VISUALSTYLE "2dWireframe"',
  // The history objects, which only the solids lead to: their owner.
  '2 3DSOLID.history: ACSH_HISTORY_CLASS owned',
  `${layers} layers.material: MATERIAL "Global"`,
  '6 VIEWPORT.visualStyle: VISUALSTYLE "2dWireframe"',
].sort();
// The reports of a link whose object is missing.
const shown = (messages: { message: string }[]) =>
  messages.map(n => n.message).filter(m => /refers to|ByBlock/.test(m));

describe.skipIf(!samples)('links to unknown objects (links.pg, TypeScript build)', () => {
  it.each(dxfTwins)('reads the links of %s.dxf and writes them back', name => {
    const read = readDxf(sample(`sample_${name}_ascii.dxf`));
    expect(links(read.document)).toEqual(expected(name === 'AC1021' ? 21 : 19));
    expect(shown(read.notifications)).toEqual([]);
    const written = writeDxf(read.document, false, new DxfWriterConfiguration());
    const back = readDxf(written.data);
    expect(links(back.document)).toEqual(links(read.document));
    expect(shown(back.notifications)).toEqual([]);
  });

  it.each(dwgTwins)('reads the links of %s.dwg as its DXF twin has them, and writes them back', (name, version) => {
    const read = readDwg(sample(`sample_${name}.dwg`));
    expect(links(read.document)).toEqual(expected(19));
    expect(shown(read.notifications)).toEqual([]);
    const written = writeDwg(read.document, new DwgWriterConfiguration());
    const back = readDwg(written.data);
    expect(back.document.header.version).toBe(version);
    expect(links(back.document)).toEqual(links(read.document));
    expect(shown(back.notifications)).toEqual([]);
  });

  it('leaves out a link whose object the other format or version does not hold, and names no missing object', () => {
    // A DWG's unknown objects are written only into a DWG of its version (opaque.pg): its DXF holds none of them, so
    // no link names one.
    const read = readDwg(sample('sample_AC1032.dwg'));
    const written = writeDxf(read.document, false, new DxfWriterConfiguration());
    const back = readDxf(written.data);
    expect(links(back.document)).toEqual([]);
    expect(shown(back.notifications)).toEqual([]);
    // Nor does a DWG of another version, where the point's ByBlock material is ByLayer: flags 01 would name the
    // drawing's ByBlock material, which that file does not hold.
    read.document.header.version = ACadVersion.AC1027;
    const other = readDwg(writeDwg(read.document, new DwgWriterConfiguration()).data);
    expect(links(other.document)).toEqual([]);
    expect(shown(other.notifications)).toEqual([]);
  });
});
