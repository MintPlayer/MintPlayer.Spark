import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACadVersion,
  BlockRecord,
  CadDocument,
  CadHeader,
  Color,
  DxfAsciiWriter,
  DxfBinaryWriter,
  DxfReferenceType,
  DxfWriterConfiguration,
  JulianDate,
  LeaderLinePropertyOverrideFlags,
  LineWeightType,
  MultiLeaderBlockAttribute,
  MultiLeaderBreakInfo,
  MultiLeaderObjectContextData,
  NotificationType,
  StartEndPointPair,
  XYZ,
  dxfDefaultHeaderVariables,
  headerVariable,
  headerVariableNames,
  readDxf,
  writeDxf,
} from './index';
import { Encoding } from './generated/__polyglot_std_encoding';

const decode = (data: Uint8Array) => new TextDecoder('windows-1252').decode(data);

// Every header variable's value, as the model holds it (64-bit numbers as text). The ignored ones are left out: the
// reader reads them, and the writer, as ACadSharp's, does not write them ($ACADMAINTVER, $LASTSAVEDBY, …).
function headerValues(header: CadHeader): Map<string, string> {
  const values = new Map<string, string>();
  for (const name of headerVariableNames()) {
    const member = headerVariable(name)!;
    if ((member.attr.referenceType & DxfReferenceType.Ignored) !== 0) continue;
    const value = member.get(header);
    values.set(name, JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
  }
  return values;
}

function differences(actual: Map<string, string>, expected: Map<string, string>): string[] {
  const found: string[] = [];
  for (const [name, value] of expected) {
    if (actual.get(name) !== value) {
      found.push(`${name}: wrote ${value} read back ${actual.get(name)}`);
    }
  }
  return found;
}

// The ASCII DXF's HEADER variable names, in order.
function writtenVariables(source: string): string[] {
  const lines = source.split('\r\n');
  const names: string[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (lines[i] === '  9') names.push(lines[i + 1]);
  }
  return names;
}

// The bytes of an ASCII DXF section, from its 0 SECTION to its 0 ENDSEC included.
function sectionRange(data: Uint8Array, name: string): [number, number] {
  const buffer = Buffer.from(data);
  const start = buffer.indexOf(`  0\r\nSECTION\r\n  2\r\n${name}\r\n`);
  const endMarker = '  0\r\nENDSEC\r\n';
  const end = buffer.indexOf(endMarker, start) + endMarker.length;
  if (start < 0 || end < start) throw new Error(`No ${name} section.`);
  return [start, end];
}

// AutoCAD's file with the written file's section in place of its own.
function spliceSection(original: Uint8Array, written: Uint8Array, name: string): Uint8Array {
  const [start, end] = sectionRange(original, name);
  const [from, to] = sectionRange(written, name);
  return Buffer.concat([original.subarray(0, start), written.subarray(from, to), original.subarray(end)]);
}

// The notifications, the line numbers taken out, in order of their text.
const shownNotifications = (notifications: { type: number; message: string }[]) =>
  notifications.map(n => `${n.type} ${n.message.replace(/(line|positon|position) \d+/g, '$1 #')}`).sort();

const isCadObject = (v: any) => v && typeof v === 'object' && typeof v.handle === 'number' && typeof v.objectName === 'function';

// The leaves documentDifferences has compared, so a test can tell it compared something.
let leavesCompared = 0;

// Every difference between two documents read from two files, each object compared with its counterpart, a reference
// by its handle; numbers to 1e-12 relative (an angle goes through degrees). The first 40.
function documentDifferences(a: any, b: any): string[] {
  const out: string[] = [];
  const seen = new Map<any, any>();
  const leaf = (v: any) => {
    if (typeof v === 'bigint') return v.toString();
    if (v instanceof Uint8Array) return Buffer.from(v).toString('hex');
    // An object against a null: its class and handle.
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

// What reading a file without an OBJECTS section reports: the root dictionary (dxfreader.test.ts).
const withoutObjects = [[NotificationType.Warning, 'The root dictionary could not be found.']];

describe('DXF writer (dxfwriter.pg, TypeScript build)', () => {
  it('writes each ASCII group as two CR LF lines, the code right-aligned and the value by its code\'s type', () => {
    const writer = new DxfAsciiWriter(Encoding.utf8());
    writer.writeString(1, 'a^b\nc\rd\te');
    writer.writeDouble(10, 0.1 + 0.2);
    writer.writeDouble(40, 1e-7);
    writer.writeShort(70, -3);
    writer.writeBool(290, true);
    writer.writeByte(280, 7);
    writer.writeInt(90, 66175);
    writer.writeLong(160, 1234567890123n);
    writer.writeHandle(5, 0x2a1f);
    writer.writeHandle(330, 0);
    writer.writeCmColor(62, Color.fromRgb(255, 0, 0));
    writer.writeCmColor(420, Color.fromIndex(5));
    writer.writeCmColor(421, Color.fromRgb(1, 2, 3));
    writer.writeTrueColor(420, Color.fromRgb(1, 2, 3));
    writer.writeChunk(310, new Uint8Array(130).map((_, i) => i));
    const lines = decode(writer.toBytes()).split('\r\n');
    expect(lines.slice(0, 31)).toEqual([
      '  1', 'a^ b^Jc^Md^Ie',
      ' 10', '0.30000000000000004',
      ' 40', '1e-7',
      ' 70', '-3',
      '290', '1',
      '280', '7',
      ' 90', '66175',
      '160', '1234567890123',
      '  5', '2A1F',
      '330', '0',
      // A true color under an Int16 code is its nearest index; under an Int32 code a CmColor value, an index under
      // AutoCAD's 0xC3 (the samples' MLEADERSTYLE and TABLESTYLE hold 0xC3000007, and 0xC1 only for ByBlock).
      ' 62', '1',
      '420', String(0xc3000005 | 0),
      '421', String(0xc2010203 | 0),
      '420', String(0x010203),
      // 130 bytes: 127 on the first line, the other 3 on a second under the code again.
      '310', [...Array(127).keys()].map(i => i.toString(16).toUpperCase().padStart(2, '0')).join(''),
      '310',
    ]);
    expect(lines.slice(31)).toEqual(['7F8081', '']);
    const rounded = new DxfAsciiWriter(Encoding.utf8());
    rounded.decimalPrecision = 3;
    rounded.writeDouble(40, 2.0006);
    rounded.writeDouble(41, -2.0006);
    rounded.writeDouble(42, 12.0004);
    expect(decode(rounded.toBytes())).toBe(' 40\r\n2.001\r\n 41\r\n-2.001\r\n 42\r\n12\r\n');
  });

  it('writes the binary sentinel, then each code as 16 bits and its value in its type\'s binary form', () => {
    const writer = new DxfBinaryWriter(Encoding.utf8());
    writer.writeString(0, 'SECTION');
    writer.writeDouble(10, 1.5);
    writer.writeShort(70, -2);
    writer.writeBool(290, true);
    writer.writeByte(280, 7);
    writer.writeInt(90, 66175);
    writer.writeHandle(5, 0x2a1f);
    writer.writeChunk(310, new Uint8Array([1, 2, 3]));
    const bytes = writer.toBytes();
    expect(decode(bytes.subarray(0, 22))).toBe('AutoCAD Binary DXF\r\n\x1a\0');
    const view = new DataView(bytes.buffer, bytes.byteOffset + 22);
    const expected = new Uint8Array(new ArrayBuffer(64));
    const e = new DataView(expected.buffer);
    let p = 0;
    e.setInt16(p, 0, true); p += 2;
    for (const c of 'SECTION\0') expected[p++] = c.charCodeAt(0);
    e.setInt16(p, 10, true); p += 2;
    e.setFloat64(p, 1.5, true); p += 8;
    e.setInt16(p, 70, true); p += 2;
    e.setInt16(p, -2, true); p += 2;
    e.setInt16(p, 290, true); p += 2;
    expected[p++] = 1;
    e.setInt16(p, 280, true); p += 2;
    e.setInt16(p, 7, true); p += 2;
    e.setInt16(p, 90, true); p += 2;
    e.setInt32(p, 66175, true); p += 4;
    e.setInt16(p, 5, true); p += 2;
    for (const c of '2A1F\0') expected[p++] = c.charCodeAt(0);
    e.setInt16(p, 310, true); p += 2;
    expected[p++] = 3;
    expected.set([1, 2, 3], p); p += 3;
    expect(view.byteLength).toBe(p);
    expect([...bytes.subarray(22)]).toEqual([...expected.subarray(0, p)]);
  });

  it('writes the ASCII groups by their codes\' types', () => {
    const document = new CadDocument();
    const out = writeDxf(document);
    const source = decode(out.data);
    expect(source.startsWith('  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\nAC1032\r\n')).toBe(true);
    const sections = [...source.matchAll(/ {2}0\r\nSECTION\r\n {2}2\r\n([A-Z]+)\r\n/g)].map(m => m[1]);
    expect(sections).toEqual(['HEADER', 'CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS']);
    // A new document has no entities.
    expect(source.includes('  0\r\nSECTION\r\n  2\r\nENTITIES\r\n  0\r\nENDSEC\r\n')).toBe(true);
    // Nor a root dictionary, so no objects.
    expect(source.slice(source.lastIndexOf('  0\r\nSECTION\r\n'))).toBe(
      '  0\r\nSECTION\r\n  2\r\nOBJECTS\r\n  0\r\nENDSEC\r\n  0\r\nEOF\r\n',
    );
    expect(out.notifications).toEqual([]);
  });

  it('writes the default variables unless told to write all, in the header\'s order', () => {
    const document = new CadDocument();
    document.header.version = ACadVersion.AC1018;
    const defaults = new Set(dxfDefaultHeaderVariables);
    // $LASTSAVEDBY is one of the defaults, but its member is ignored (DxfReferenceType.Ignored), as ACadSharp's is.
    const expected = headerVariableNames().filter(name => defaults.has(name) && name !== '$LASTSAVEDBY');
    // A date the header has not set is left out.
    const dates = ['$TDCREATE', '$TDUPDATE', '$TDUCREATE', '$TDUUPDATE'];
    expect(writtenVariables(decode(writeDxf(document).data))).toEqual(expected.filter(name => !dates.includes(name)));
    document.header.createDateTime = new JulianDate(2_460_000, 1);
    document.header.updateDateTime = new JulianDate(2_460_001, 2);
    document.header.universalCreateDateTime = new JulianDate(2_460_000, 3);
    document.header.universalUpdateDateTime = new JulianDate(2_460_001, 4);
    expect(writtenVariables(decode(writeDxf(document).data))).toEqual(expected);
    const all = new DxfWriterConfiguration();
    all.writeAllHeaderVariables = true;
    const written = writtenVariables(decode(writeDxf(document, false, all).data));
    expect(written.length).toBeGreaterThan(expected.length);
    expect(written[0]).toBe('$ACADVER');
  });

  it('refuses a version before R13, and keeps the variables a DXF always gets', () => {
    const document = new CadDocument();
    document.header.version = ACadVersion.AC1009;
    expect(() => writeDxf(document)).toThrow('File version not supported for writing: AC1009');
    const configuration = new DxfWriterConfiguration();
    expect(() => configuration.removeHeaderVariable('$acadver')).toThrow(
      'The variable $acadver cannot be removed from the set',
    );
    expect(() => configuration.addHeaderVariable('$NOSUCHVARIABLE')).toThrow(
      'The variable $NOSUCHVARIABLE does not exist in the header',
    );
  });

  it('reads back what it writes, ASCII and binary', () => {
    const document = new CadDocument();
    document.header.version = ACadVersion.AC1018;
    document.header.angleBase = 0.1 + 0.2;
    // Free text: a layer name the drawing lacks would be repaired on reading (headerrepair.test.ts).
    document.header.projectName = 'Muur^1\tA';
    document.header.handleSeed = 0x2a1f;
    const all = new DxfWriterConfiguration();
    all.writeAllHeaderVariables = true;
    for (const binary of [false, true]) {
      const back = readDxf(writeDxf(document, binary, all).data);
      expect(back.notifications.map(n => [n.type, n.message]), `binary ${binary}`).toEqual(withoutObjects);
      expect(differences(headerValues(back.document.header), headerValues(document.header)), `binary ${binary}`).toEqual(
        [],
      );
    }
  });

  it('writes the groups AutoCAD writes for a table entry, the newer ones from R2007', () => {
    const document = new CadDocument();
    document.header.version = ACadVersion.AC1015;
    const record = new BlockRecord();
    record.name = 'Door';
    record.units = 4;
    document.blockRecords.add(record);
    const codes = (source: string, type: string) => {
      const lines = source.split('\r\n');
      const start = lines.findIndex((line, i) => line === type && lines[i - 1] === '  0' && lines[i - 3] !== '  2');
      const found: number[] = [];
      for (let i = start + 1; lines[i] !== '  0'; i += 2) found.push(Number(lines[i]));
      return found;
    };
    // R2000: the layout only; R2007: the units and the two flags too.
    expect(codes(decode(writeDxf(document).data), 'BLOCK_RECORD')).toEqual([5, 330, 100, 100, 2, 340]);
    document.header.version = ACadVersion.AC1021;
    expect(codes(decode(writeDxf(document).data), 'BLOCK_RECORD')).toEqual([5, 330, 100, 100, 2, 340, 70, 280, 281]);
  });

  // The samples' DXF twins: read each, write it, read that back.
  const samples = process.env['MERCATOR_S4_SAMPLES'];

  it.skipIf(!samples)('writes the samples\' tables so that the drawing reads back the same', () => {
    const found: Record<string, string[]> = {};
    for (const twin of twins) {
      const file = readFileSync(join(samples!, `sample_${twin}_ascii.dxf`));
      const original = readDxf(file);
      const written = writeDxf(original.document);
      expect(written.notifications, twin).toEqual([]);
      // AutoCAD's file with our TABLES section in place of its own.
      const back = readDxf(spliceSection(file, written.data, 'TABLES'));
      expect(shownNotifications(back.notifications), twin).toEqual(shownNotifications(original.notifications));
      const before = leavesCompared;
      found[twin] = documentDifferences(original.document, back.document);
      expect(leavesCompared - before, twin).toBeGreaterThan(20_000);
      // The control: a changed layer color is found.
      const layer = back.document.layers.at(1);
      const color = layer.color;
      layer.color = Color.fromIndex(color.index === 3 ? 4 : 3);
      expect(documentDifferences(original.document, back.document).some(d => d.includes('.color')), twin).toBe(true);
      layer.color = color;
    }
    expect(found).toEqual(Object.fromEntries(twins.map(twin => [twin, []])));
  });
  const twins = ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'];

  it.skipIf(!samples)('writes the samples\' blocks and entities so that the drawing reads back the same', () => {
    // What reading AutoCAD's file reports and ours does not: the reactors to its DIMASSOC objects (0x521, 0x524,
    // 0x9D0), which the model does not keep, so they are not written.
    const dropped = [
      '2 Reactor with handle 1313 not found',
      '2 Reactor with handle 1316 not found',
      '2 Reactor with handle 2512 not found',
    ];
    const found: Record<string, string[]> = {};
    for (const twin of twins) {
      const file = readFileSync(join(samples!, `sample_${twin}_ascii.dxf`));
      const original = readDxf(file);
      const written = writeDxf(original.document);
      expect(written.notifications, twin).toEqual([]);
      // AutoCAD's file with our TABLES, BLOCKS and ENTITIES in place of its own.
      let spliced: Uint8Array = file;
      for (const name of ['TABLES', 'BLOCKS', 'ENTITIES']) spliced = spliceSection(spliced, written.data, name);
      const back = readDxf(spliced);
      expect(shownNotifications(back.notifications), twin).toEqual(
        shownNotifications(original.notifications).filter(n => !dropped.includes(n)),
      );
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

  it.skipIf(!samples)('writes the samples\' objects so that the drawing reads back the same', () => {
    const found: Record<string, string[]> = {};
    for (const twin of twins) {
      const file = readFileSync(join(samples!, `sample_${twin}_ascii.dxf`));
      const original = readDxf(file);
      const written = writeDxf(original.document);
      expect(written.notifications, twin).toEqual([]);
      // AutoCAD's file with our TABLES, BLOCKS, ENTITIES, OBJECTS and, from R2013, ACDSDATA in place of its own.
      let spliced: Uint8Array = file;
      const sections = ['TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS'];
      if (twin === 'AC1027' || twin === 'AC1032') sections.push('ACDSDATA');
      for (const name of sections) spliced = spliceSection(spliced, written.data, name);
      const back = readDxf(spliced);
      const ours = shownNotifications(back.notifications);
      const theirs = shownNotifications(original.notifications);
      // The same reports both ways: since the unknown objects are written with their groups (opaque.pg), the
      // reading of ours reports each as AutoCAD's does, and no dictionary entry or reactor names one left out. But for
      // the 3D solid history objects (from R2007), which only a solid's history (350) leads to, a reference the model
      // does not keep yet (Mercator plan, "references to unknown objects").
      expect(ours.filter(n => !theirs.includes(n)), twin).toEqual([]);
      expect(theirs.filter(n => !ours.includes(n)), twin).toEqual(twin < 'AC1021' ? [] : [
        '-1 NonGraphicalObject not supported read as an UnknownNonGraphicalObject: ACSH_BOX_CLASS',
        '-1 NonGraphicalObject not supported read as an UnknownNonGraphicalObject: ACSH_EXTRUSION_CLASS',
        '-1 NonGraphicalObject not supported read as an UnknownNonGraphicalObject: ACSH_HISTORY_CLASS',
        '-1 NonGraphicalObject not supported read as an UnknownNonGraphicalObject: ACSH_HISTORY_CLASS',
      ]);
      const before = leavesCompared;
      found[twin] = documentDifferences(original.document, back.document);
      expect(leavesCompared - before, twin).toBeGreaterThan(20_000);
      // The control: a changed scale of the scale list is found.
      const scales: any = back.document.rootDictionary!.get('ACAD_SCALELIST');
      const scale: any = scales.entries()[0];
      scale.paperUnits += 1;
      expect(documentDifferences(original.document, back.document).some(d => d.includes('.paperUnits')), twin)
        .toBe(true);
      scale.paperUnits -= 1;
    }
    expect(found).toEqual(Object.fromEntries(twins.map(twin => [twin, []])));
  });

  // The R2010 twins' tables: the round-trip content AutoCAD writes for a table (TABLECONTENT, TABLEGEOMETRY) and its
  // style's cell style map (CELLSTYLEMAP), group for group but the one the model does not keep (issue #733 item 5:
  // the DWG's block of a cell of several contents, 1318 in sample_AC1024).
  it.skipIf(!samples)('writes a table\'s round-trip content and cell style map as AutoCAD does', () => {
    const groups = (data: Uint8Array, type: string): string[][] => {
      const lines = decode(data).split('\r\n');
      const objects: string[][] = [];
      let current: string[] | null = null;
      for (let i = 0; i + 1 < lines.length; i += 2) {
        const code = lines[i].trim();
        if (code === '0') current = lines[i + 1] === type ? [] : null;
        if (current && code === '0') objects.push(current);
        if (current && code !== '0') {
          const value = lines[i + 1].trim();
          const number = Number(value);
          current.push(`${code} ${value !== '' && !Number.isNaN(number) ? number : value}`);
        }
      }
      return objects;
    };
    for (const twin of ['AC1024', 'AC1027', 'AC1032']) {
      const file = readFileSync(join(samples!, `sample_${twin}_ascii.dxf`));
      const written = writeDxf(readDxf(file).document).data;
      for (const type of ['TABLEGEOMETRY', 'CELLSTYLEMAP']) {
        expect(groups(written, type), `${twin} ${type}`).toEqual(groups(file, type));
      }
      const theirs = groups(file, 'TABLECONTENT');
      const ours = groups(written, 'TABLECONTENT');
      expect(ours.length, twin).toBe(2);
      expect(ours[0], twin).toEqual(theirs[0]);
      // The cell's TABLECELL: its flag set and the DWG's values, a handle and a count, where ours has the flag clear.
      const flagged = theirs[1].findIndex((g, i) => g === '91 1' && theirs[1][i - 2] === '1 TABLECELL_BEGIN');
      expect(theirs[1].slice(flagged, flagged + 6), twin).toEqual(['91 1', '91 0', '40 0', '41 0', expect.any(String),
        '92 0']);
      expect(ours[1], twin).toEqual([...theirs[1].slice(0, flagged), '91 0', ...theirs[1].slice(flagged + 6)]);
    }
  });

  // Step 5: each twin written whole, ASCII and binary, every header variable included, reads back to the same document.
  // Three things differ by design, and are put back before comparing:
  // - $ACADMAINTVER and $LASTSAVEDBY, the saving program's own, which are not written (ignored members, as ACadSharp's);
  // - the classes' counts, which count what is written (the header and classes test checks them).
  it.skipIf(!samples)('writes each twin whole so that it reads back the same', () => {
    const all = new DxfWriterConfiguration();
    all.writeAllHeaderVariables = true;
    const found: Record<string, string[]> = {};
    for (const twin of twins) {
      const original = readDxf(readFileSync(join(samples!, `sample_${twin}_ascii.dxf`)));
      const known = shownNotifications(original.notifications);
      for (const binary of [false, true]) {
        const label = `${twin} ${binary ? 'binary' : 'ASCII'}`;
        const written = writeDxf(original.document, binary, all);
        expect(written.notifications, label).toEqual([]);
        const back = readDxf(written.data);
        expect(shownNotifications(back.notifications).filter(n => !known.includes(n)), label).toEqual([]);
        expect(back.document.header.lastSavedBy, label).toBe('Mercator');
        back.document.header.maintenanceVersion = original.document.header.maintenanceVersion;
        back.document.header.lastSavedBy = original.document.header.lastSavedBy;
        expect(back.document.classes.count, label).toBe(original.document.classes.count);
        for (let i = 0; i < back.document.classes.count; i++) {
          back.document.classes.at(i).instanceCount = original.document.classes.at(i).instanceCount;
        }
        const before = leavesCompared;
        found[label] = documentDifferences(original.document, back.document);
        expect(leavesCompared - before, label).toBeGreaterThan(20_000);
      }
    }
    expect(found).toEqual(
      Object.fromEntries(twins.flatMap(twin => [[`${twin} ASCII`, []], [`${twin} binary`, []]])),
    );
  });

  // The R2013 and R2018 twins' data storage: AutoCAD's schemas group for group, and each solid's or region's record as
  // AutoCAD's of its handle. AutoCAD's also has a thumbnail's record (handle 22), which the model does not keep.
  it.skipIf(!samples)('writes the ACIS data storage as AutoCAD does', () => {
    const acdsData = (data: Uint8Array) => {
      const lines = decode(data).split('\r\n');
      const groups: string[] = [];
      let inside = false;
      for (let i = 0; i + 1 < lines.length; i += 2) {
        const code = lines[i].trim();
        const value = lines[i + 1].trim();
        if (code === '2' && value === 'ACDSDATA') inside = true;
        else if (inside && code === '0' && value === 'ENDSEC') break;
        else if (inside) groups.push(`${code} ${/^-?\d+$/.test(value) && code !== '320' ? Number(value) : value}`);
      }
      const first = groups.indexOf('0 ACDSRECORD');
      const records = new Map<string, string[]>();
      for (const record of groups.slice(first + 1).join('\n').split('\n0 ACDSRECORD\n')) {
        const lines = record.split('\n');
        records.set(lines.find(g => g.startsWith('320 '))!, lines);
      }
      return { schemas: groups.slice(0, first), records };
    };
    for (const twin of ['AC1027', 'AC1032']) {
      const file = readFileSync(join(samples!, `sample_${twin}_ascii.dxf`));
      const theirs = acdsData(file);
      const ours = acdsData(writeDxf(readDxf(file).document).data);
      expect(ours.schemas, twin).toEqual(theirs.schemas);
      expect(ours.schemas.length, twin).toBe(93);
      expect([...ours.records.keys()], twin).toEqual(['320 D65', '320 D69', '320 D6A']);
      expect([...theirs.records.keys()], twin).toEqual(['320 22', '320 D65', '320 D6A', '320 D69']);
      for (const [handle, record] of ours.records) expect(record, `${twin} ${handle}`).toEqual(theirs.records.get(handle));
    }
    // No ACIS data, no section; before R2013 the entity holds it.
    for (const version of [ACadVersion.AC1024, ACadVersion.AC1032]) {
      const document = new CadDocument();
      document.header.version = version;
      expect(decode(writeDxf(document).data).includes('ACDSDATA'), String(version)).toBe(false);
    }
    const document = readDxf(readFileSync(join(samples!, 'sample_AC1024_ascii.dxf'))).document;
    expect(decode(writeDxf(document).data).includes('ACDSDATA')).toBe(false);
  });

  // What the twins' multileaders do not have: AutoCAD's layout from the DXF reference, the readers' as the DWG's.
  it.skipIf(!samples)('writes a multileader\'s block, attributes, breaks, column sizes and line properties', () => {
    for (const twin of ['AC1015', 'AC1032']) {
      const file = readFileSync(join(samples!, `sample_${twin}_ascii.dxf`));
      const original = readDxf(file);
      const document = original.document;
      const block = document.blockRecord('MyBlock')!;
      const definition: any = block.entities.find((e: any) => e.constructor.name === 'AttributeDefinition');
      const arrowhead = document.blockRecord('_ClosedBlank')!;
      const [text, withBlock]: any[] = document.modelSpace()!.entities.filter(
        (e: any) => e.constructor.name === 'MultiLeader',
      );
      // A text multileader's column sizes, a leader's break, a line's breaks and its own properties.
      text.contextData.columnSizes.push(1.5, 2.5);
      const root = text.contextData.leaderRoots[0];
      root.breakStartEndPointsPairs.push(new StartEndPointPair(new XYZ(1, 2, 3), new XYZ(4, 5, 6)));
      const line = root.lines[0];
      for (const segment of [0, 2]) {
        const info = new MultiLeaderBreakInfo();
        info.segmentIndex = segment;
        info.startEndPoints.push(new StartEndPointPair(new XYZ(segment, 7, 0), new XYZ(segment, 8, 0)));
        info.startEndPoints.push(new StartEndPointPair(new XYZ(segment, 9, 0), new XYZ(segment, 10, 0)));
        line.breakInfoEntries.push(info);
      }
      line.overrideFlags = LeaderLinePropertyOverrideFlags.LineColor | LeaderLinePropertyOverrideFlags.ArrowheadSize;
      line.lineColor = Color.fromIndex(1);
      line.lineWeight = LineWeightType.W50;
      line.arrowheadSize = 0.25;
      line.arrowhead = arrowhead;
      line.lineType = document.lineTypes.get('Continuous');
      // A block multileader with an attribute. Its context holds no text, as both formats give a block's.
      const context = withBlock.contextData;
      const fresh: any = new MultiLeaderObjectContextData();
      for (const key of ['textLabel', 'textNormal', 'textStyle', 'textLocation', 'direction', 'textRotation',
        'boundaryWidth', 'boundaryHeight', 'lineSpacingFactor', 'lineSpacing', 'textColor', 'textAttachmentPoint',
        'flowDirection', 'backgroundFillColor', 'backgroundScaleFactor', 'backgroundTransparency',
        'backgroundFillEnabled', 'backgroundMaskFillOn', 'columnType', 'textHeightAutomatic', 'columnWidth',
        'columnGutter', 'columnFlowReversed', 'wordBreak']) {
        expect(key in context, key).toBe(true);
        context[key] = fresh[key];
      }
      context.hasTextContents = false;
      context.hasContentsBlock = true;
      context.blockContent = block;
      context.blockContentNormal = new XYZ(0, 0, 1);
      context.blockContentLocation = new XYZ(10, 20, 0);
      context.blockContentScale = new XYZ(2, 2, 1);
      context.blockContentRotation = 0.5;
      context.blockContentColor = Color.fromIndex(3);
      for (let i = 0; i < 16; i++) context.transformationMatrix.push(i % 5 === 0 ? 1 : i / 10);
      withBlock.blockContent = block;
      withBlock.arrowhead = arrowhead;
      const attribute = new MultiLeaderBlockAttribute();
      attribute.attributeDefinition = definition;
      attribute.index = 1;
      attribute.width = 2.5;
      attribute.text = '42';
      withBlock.blockAttributes.push(attribute);

      const written = writeDxf(document);
      expect(written.notifications, twin).toEqual([]);
      let spliced: Uint8Array = file;
      for (const name of ['TABLES', 'BLOCKS', 'ENTITIES']) spliced = spliceSection(spliced, written.data, name);
      const back = readDxf(spliced);
      expect(back.notifications.filter(n => /MLeader|LeaderRoot|LeaderLine/.test(n.message)), twin).toEqual([]);
      expect(documentDifferences(document, back.document), twin).toEqual([]);
      // The control: the block attribute's text is compared.
      const [, backBlock]: any[] = back.document.modelSpace()!.entities.filter(
        (e: any) => e.constructor.name === 'MultiLeader',
      );
      expect(backBlock.blockAttributes[0].text, twin).toBe('42');
      expect(backBlock.blockAttributes[0].attributeDefinition.handle, twin).toBe(definition.handle);
    }
  });

  it.skipIf(!samples)('writes the samples\' header and classes so that they read back the same', () => {
    const all = new DxfWriterConfiguration();
    all.writeAllHeaderVariables = true;
    const added: Record<string, string[]> = {};
    for (const twin of twins) {
      const read = readDxf(readFileSync(join(samples!, `sample_${twin}_ascii.dxf`)));
      const original = read.document;
      const expected = headerValues(original.header);
      const kept = (c: any) => [c.dxfName, c.cppClassName, c.applicationName, c.proxyFlags, c.wasZombie, c.isAnEntity];
      for (const binary of [false, true]) {
        const label = `${twin} ${binary ? 'binary' : 'ASCII'}`;
        const written = writeDxf(original, binary, all);
        const back = readDxf(written.data);
        // Nothing that reading AutoCAD's own file does not report as well.
        const known = shownNotifications(read.notifications);
        expect(shownNotifications(back.notifications).filter(n => !known.includes(n)), label).toEqual([]);
        expect(differences(headerValues(back.document.header), expected), label).toEqual([]);
        // The classes (writerupdates.pg, updatedDxfClasses): AutoCAD's in its order, numbered from 500, each
        // counting the objects written under its name; then a class for each name written that has none.
        const classes = back.document.classes;
        const source = binary ? '' : decode(written.data);
        const names: string[] = [];
        for (let i = 0; i < classes.count; i++) {
          const c = classes.at(i);
          names.push(c.dxfName);
          expect(c.classNumber, `${label} ${c.dxfName}`).toBe(500 + i);
          if (i < original.classes.count) expect(kept(c), label).toEqual(kept(original.classes.at(i)));
          // R2000's CLASS has no count (91), as AutoCAD's sample_AC1015 has none.
          if (!binary) {
            const count = twin === 'AC1015' ? 0 : source.split(`  0\r\n${c.dxfName}\r\n`).length - 1;
            expect(c.instanceCount, `${label} ${c.dxfName}`).toBe(count);
          }
        }
        if (!binary) added[twin] = names.slice(original.classes.count);
      }
    }
    expect(added).toEqual({
      AC1015: [],
      AC1018: [],
      AC1021: [],
      AC1024: [],
      AC1027: [],
      AC1032: [],
    });
  });
});
