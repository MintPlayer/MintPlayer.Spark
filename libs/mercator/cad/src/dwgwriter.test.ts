import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  BytesSource,
  CadDocument,
  DwgFileReader,
  DwgWriterConfiguration,
  ModelerGeometry,
  Shape,
  XRecord,
  readDwg,
  writeDwg,
} from './index';

const samples = process.env['MERCATOR_S4_SAMPLES'];
// The twins the writer writes: R2007 is not offered (D9).
const twins = ['AC1015', 'AC1018', 'AC1024', 'AC1027', 'AC1032'];

const isCadObject = (v: any) => v && typeof v === 'object' && typeof v.handle === 'number'
  && typeof v.objectName === 'function';

// The leaves documentDifferences has compared, so a test can tell it compared something.
let leavesCompared = 0;

// Every difference between two documents read from two files, each object compared with its counterpart, a reference
// by its handle; numbers to 1e-12 relative. The first 40.
function documentDifferences(a: any, b: any): string[] {
  const out: string[] = [];
  const seen = new Map<any, any>();
  const leaf = (v: any) => {
    if (typeof v === 'bigint') return v.toString();
    if (v instanceof Uint8Array) return Buffer.from(v).toString('hex');
    if (v && typeof v === 'object') return `${v.constructor.name}${isCadObject(v) ? `#${v.handle}` : ''}`;
    return v;
  };
  const walk = (x: any, y: any, path: string) => {
    if (out.length >= 40) return;
    if (x === y) {
      leavesCompared++;
      return;
    }
    if (x === null || y === null || x === undefined || y === undefined || typeof x !== 'object' || typeof y !== 'object'
      || x instanceof Uint8Array || y instanceof Uint8Array) {
      leavesCompared++;
      const p = leaf(x);
      const q = leaf(y);
      const same = typeof p === 'number' && typeof q === 'number'
        ? Math.abs(p - q) <= 1e-12 * Math.max(1, Math.abs(p))
        : JSON.stringify(p) === JSON.stringify(q);
      if (!same) out.push(`${path}: ${JSON.stringify(p)} → ${JSON.stringify(q)}`);
      return;
    }
    if (x.constructor.name !== y.constructor.name) {
      out.push(`${path}: ${x.constructor.name} → ${y.constructor.name}`);
      return;
    }
    if (isCadObject(x) && x.handle !== y.handle) {
      out.push(`${path}.handle: ${x.handle} → ${y.handle}`);
      return;
    }
    if (seen.get(x) === y) return;
    seen.set(x, y);
    if (x instanceof Map) {
      for (const k of new Set([...x.keys(), ...y.keys()])) walk(x.get(k), y.get(k), `${path}[${String(k)}]`);
      return;
    }
    if (Array.isArray(x)) {
      if (x.length !== y.length) out.push(`${path}.length: ${x.length} → ${y.length}`);
      for (let i = 0; i < Math.min(x.length, y.length); i++) walk(x[i], y[i], `${path}[${i}]`);
      return;
    }
    for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (key === 'document') continue;
      walk(x[key], y[key], `${path}.${key}`);
    }
  };
  walk(a, b, 'document');
  return out;
}

const shownNotifications = (notifications: any[]) => notifications.map(n => `${n.type} ${n.message}`);

// Every CAD object the document reaches.
function cadObjects(document: any): any[] {
  const found: any[] = [];
  const seen = new Set<any>();
  const queue: any[] = [document];
  while (queue.length) {
    const v = queue.shift();
    if (!v || typeof v !== 'object' || seen.has(v) || v instanceof Uint8Array) continue;
    seen.add(v);
    if (isCadObject(v)) found.push(v);
    if (v instanceof Map) queue.push(...v.values());
    else if (Array.isArray(v)) queue.push(...v);
    else for (const k of Object.keys(v)) queue.push(v[k]);
  }
  return found;
}

const twinFile = (twin: string) => new Uint8Array(readFileSync(join(samples!, `sample_${twin}.dwg`)));

describe('DWG writer (dwgwriter.pg, TypeScript build)', () => {
  // W5: each twin written whole reads back to the same document. One thing differs by design and is put back before
  // comparing: R2000's HANDSEED, which moves past the viewport entity header control object the writer adds there
  // (the document does not keep it) at the seed's handle.
  it.skipIf(!samples)('writes each twin whole so that it reads back the same', () => {
    const found: Record<string, string[]> = {};
    for (const twin of twins) {
      const file = twinFile(twin);
      const original = readDwg(file);
      const known = shownNotifications(original.notifications);
      const written = writeDwg(original.document);
      expect(shownNotifications(written.notifications), twin).toEqual([]);
      // The file header: the version, AutoCAD's maintenance version of it and the code page, as the twin's.
      const theirs: any = new DwgFileReader(new BytesSource(file)).fileHeader();
      const ours: any = new DwgFileReader(new BytesSource(written.data)).fileHeader();
      expect([ours.version, ours.maintenanceVersion, ours.drawingCodePage], twin)
        .toEqual([theirs.version, theirs.maintenanceVersion, theirs.drawingCodePage]);
      const back = readDwg(written.data);
      expect(shownNotifications(back.notifications).filter(n => !known.includes(n)), twin).toEqual([]);
      if (twin === 'AC1015') {
        expect(back.document.header.handleSeed, twin).toBe(original.document.header.handleSeed + 1);
        back.document.header.handleSeed = original.document.header.handleSeed;
      }
      expect(back.document.classes.count, twin).toBe(original.document.classes.count);
      for (let i = 0; i < back.document.classes.count; i++) {
        back.document.classes.at(i).instanceCount = original.document.classes.at(i).instanceCount;
      }
      const before = leavesCompared;
      found[twin] = documentDifferences(original.document, back.document);
      expect(leavesCompared - before, twin).toBeGreaterThan(20_000);
      // The control: a changed line's thickness is found.
      const line: any = back.document.modelSpace()!.entities.find((e: any) => e.constructor.name === 'Line');
      line.thickness += 1;
      expect(documentDifferences(original.document, back.document).some(d => d.endsWith('.thickness: 0 → 1')), twin)
        .toBe(true);
      line.thickness -= 1;
    }
    expect(found).toEqual(Object.fromEntries(twins.map(twin => [twin, []])));
  });

  // The configuration (CadWriterConfiguration): with each of writeShapes, writeXData, writeXRecords and writeAcisData
  // false, the file has none of them and reads back without them, and without a notification.
  it.skipIf(!samples)('leaves out the shapes, extended data, XRecords and ACIS data the configuration does', () => {
    for (const twin of ['AC1015', 'AC1032']) {
      const original = readDwg(twinFile(twin));
      const objects = cadObjects(original.document);
      const shapes = objects.filter(o => o instanceof Shape).length;
      expect(shapes, twin).toBeGreaterThan(0);
      expect(objects.filter(o => o.extendedData?.length).length, twin).toBeGreaterThan(0);
      expect(objects.filter(o => o instanceof XRecord).length, twin).toBeGreaterThan(0);
      const solids = objects.filter(o => o instanceof ModelerGeometry && o.acisData);
      expect(solids.length, twin).toBeGreaterThan(0);
      const configuration = new DwgWriterConfiguration();
      configuration.writeShapes = false;
      configuration.writeXData = false;
      configuration.writeXRecords = false;
      configuration.writeAcisData = false;
      const written = writeDwg(original.document, configuration);
      expect(shownNotifications(written.notifications), twin).toEqual([]);
      const back = readDwg(written.data);
      const known = shownNotifications(original.notifications);
      expect(shownNotifications(back.notifications).filter(n => !known.includes(n)), twin).toEqual([]);
      const after = cadObjects(back.document);
      expect(after.filter(o => o instanceof Shape).length, twin).toBe(0);
      expect(after.filter(o => o.extendedData?.length).length, twin).toBe(0);
      expect(after.filter(o => o instanceof XRecord).length, twin).toBe(0);
      const entities = (document: any) => [...document.blockRecords.entries()]
        .reduce((n: number, record: any) => n + record.entities.length, 0);
      expect(entities(back.document), twin).toBe(entities(original.document) - shapes);
      // From R2013 the ACIS data are in the data storage, which is not written; before, in the objects.
      const r2013 = twin === 'AC1032';
      expect(new DwgFileReader(new BytesSource(written.data)).sectionReader('AcDb:AcDsPrototype_1b') !== null, twin)
        .toBe(false);
      const kept = after.filter(o => o instanceof ModelerGeometry && o.acisData).length;
      expect(kept, twin).toBe(r2013 ? 0 : solids.length);
    }
  });

  it('refuses the versions it does not write: R14 and older, and R2007', () => {
    for (const version of [ACadVersion.AC1009, ACadVersion.AC1014, ACadVersion.AC1021]) {
      const document = new CadDocument();
      document.header.version = version;
      expect(() => writeDwg(document), String(version)).toThrow(/File version not supported for writing/);
    }
  });
});
