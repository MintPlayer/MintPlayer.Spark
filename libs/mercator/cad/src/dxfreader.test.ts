import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACadVersion,
  ByteSource,
  BytesSource,
  CadDocument,
  CadHeader,
  DwgFileReader,
  DxfClassCollection,
  DxfValue,
  Notification,
  NotificationType,
  encodeRecords,
  headerVariable,
  headerVariableNames,
  readDxf,
  readDxfFrom,
} from './index';

const text = (lines: string[]) => new TextEncoder().encode(lines.join('\r\n') + '\r\n');
const acadHeader = ['  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', 'AC1015', '  0', 'ENDSEC'];

// The HEADER section of an ASCII DXF: each $VARIABLE's group values, numbers parsed (handles from hex).
function readDxfHeader(source: string): Map<string, (number | string)[]> {
  const lines = source.split(/\r?\n/);
  const variables = new Map<string, (number | string)[]>();
  let current: (number | string)[] | null = null;
  let inHeader = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = lines[i + 1].trim();
    if (code === 2 && value === 'HEADER') {
      inHeader = true;
      continue;
    }
    if (!inHeader) continue;
    if (code === 0 && value === 'ENDSEC') break;
    if (code === 9) {
      current = [];
      variables.set(value, current);
    } else if (current) {
      const isText = code <= 9 && code !== 5;
      current.push(isText ? value : code === 5 ? parseInt(value, 16) : Number(value));
    }
  }
  return variables;
}

// A header member's value as the DXF writes it: booleans as 0/1, colors as their index, points per coordinate, dates
// and durations in (Julian) days; null for a true color, which the DXF header writes only as an approximate index.
function dxfValues(value: DxfValue): (number | string)[] | null {
  switch (value.tag) {
    case 'DxfBool':
      return [value.value ? 1 : 0];
    case 'DxfText':
      return [value.value];
    case 'DxfLong':
      return [Number(value.value)];
    case 'DxfXY':
      return [value.value.x, value.value.y];
    case 'DxfXYZ':
      return [value.value.x, value.value.y, value.value.z];
    case 'DxfColor':
      return value.value.isTrueColor ? null : [value.value.index];
    case 'DxfDate':
      return [value.value.day + value.value.milliseconds / 86_400_000];
    case 'DxfSpan':
      return [value.value.days + value.value.milliseconds / 86_400_000];
    case 'DxfReal':
    case 'DxfShort':
    case 'DxfUShort':
    case 'DxfInt':
    case 'DxfHandle':
    case 'DxfByte':
      return [value.value];
    default:
      throw new Error(`No header member is a ${value.tag}.`);
  }
}

function valuesOf(header: CadHeader, name: string): (number | string)[] | null {
  const member = headerVariable(name);
  return member === null ? null : dxfValues(member.get(header));
}

// Dates and durations to the millisecond the reader truncates to, other numbers to the DXF's 16 significant digits.
function same(actual: number | string, expected: number | string, name: string): boolean {
  if (typeof actual === 'string' || typeof expected === 'string') return actual === expected;
  const tolerance = name.startsWith('$TD') ? 1.2e-8 : 1e-12 * Math.max(1, Math.abs(expected));
  return Math.abs(actual - expected) <= tolerance;
}

// What the build reports for a file without a TABLES or an OBJECTS section, after what reading it reported: each table
// it did not find, in BuildTables' order, then the root dictionary. ACadSharp's DxfDocumentBuilder reports the same.
const builtWithoutTables = [
  ...['APPID', 'STYLE', 'LTYPE', 'LAYER', 'UCS', 'VIEW', 'BLOCK_RECORD', 'DIMSTYLE', 'VPORT'].map(name => [
    NotificationType.Warning,
    `Table ${name} not found in the document`,
  ]),
  [NotificationType.Warning, 'The root dictionary could not be found.'],
];

const messages = (notifications: Notification[]) => notifications.map(n => [n.type, n.message]);

// The object types the model has (dxfobjectsreader.pg); the reader passes any other over as an unknown object.
const modelObjectTypes = new Set([
  'ACDBDICTIONARYWDFLT', 'ACDBPLACEHOLDER', 'DBCOLOR', 'DICTIONARY', 'DICTIONARYVAR', 'GROUP', 'IMAGEDEF',
  'IMAGEDEF_REACTOR', 'LAYOUT', 'MLEADERSTYLE', 'MLINESTYLE', 'PDFDEFINITION', 'PLOTSETTINGS', 'RASTERVARIABLES',
  'SCALE', 'SORTENTSTABLE', 'TABLESTYLE', 'XRECORD',
]);
// The tables' and table styles' round-trip objects, which the reader reads from R2010 (dxfobjectsreader.pg).
const roundTripObjectTypes = new Set(['CELLSTYLEMAP', 'TABLECONTENT', 'TABLEGEOMETRY']);
const readsObjectType = (type: string, twin: string) =>
  modelObjectTypes.has(type) || (twin >= 'AC1024' && roundTripObjectTypes.has(type));

// An ASCII DXF's objects: the type of each handle (5, or 105 for a DIMSTYLE), and the count of each type of the OBJECTS
// section.
function fileObjects(source: string): { types: Map<number, string>; objects: Map<string, number> } {
  const lines = source.split(/\r?\n/);
  const types = new Map<number, string>();
  const objects = new Map<string, number>();
  let section = '';
  let type = '';
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = lines[i + 1].trim();
    if (code === 0) {
      type = value;
      if (section === 'OBJECTS' && !['ENDSEC', 'SECTION', 'EOF'].includes(value)) {
        objects.set(value, (objects.get(value) ?? 0) + 1);
      }
    } else if (code === 2 && type === 'SECTION') {
      section = value;
    } else if (code === 5 || code === 105) {
      types.set(parseInt(value, 16), type);
    }
  }
  return { types, objects };
}

// The notifications that the objects the model does not have give, by family, with the handle each one names:
// - the object itself, read as an unknown object (dxfobjectsreader.pg), which ACadSharp reads for some of them
//   (VISUALSTYLE, MATERIAL, DIMASSOC, the evaluation graph and the dynamic block's parameters) and runs over for others
//   (TABLECONTENT's reader reads on through the TABLEGEOMETRY and DATATABLE after it). Before R2010 the round-trip
//   TABLECONTENT, TABLEGEOMETRY and CELLSTYLEMAP are such objects too;
// - a dictionary's entry, an object's reactor and an XRecord's reference that name one;
// - #1426's warning for the shape files' text styles, which have no name.
// Null for any other notification.
function objectFamily(n: Notification): { family: string; handle?: number; type?: string } | null {
  let match = /^NonGraphicalObject not supported read as an UnknownNonGraphicalObject: (\w+)$/.exec(n.message);
  if (match) return { family: 'unknown object', type: match[1] };
  match = /^Entry not found .*\|(\d+) for dictionary .*\|\d+$/.exec(n.message);
  if (match) return { family: 'dictionary entry', handle: Number(match[1]) };
  match = /^Reactor with handle (\d+) not found$/.exec(n.message);
  if (match) return { family: 'reactor', handle: Number(match[1]) };
  match = /^XRecord with handle \d+ reference with handle (\d+) not found\.$/.exec(n.message);
  if (match) return { family: 'xrecord reference', handle: Number(match[1]) };
  if (/^Entry without a name found in STYLE at line \d+$/.test(n.message)) return { family: 'nameless style' };
  return null;
}

// Checks the object families against the file: each unknown object type once per object of the OBJECTS section, and
// each handle named an object of a type the model does not have, or none in the file. The count of each family.
function objectFamilies(notifications: Notification[], source: string, twin: string): Record<string, number> {
  const { types, objects } = fileObjects(source);
  const counts: Record<string, number> = {};
  const unknown = new Map<string, number>();
  for (const n of notifications) {
    const found = objectFamily(n);
    if (!found) continue;
    counts[found.family] = (counts[found.family] ?? 0) + 1;
    if (found.type) unknown.set(found.type, (unknown.get(found.type) ?? 0) + 1);
    if (found.handle !== undefined) {
      const type = types.get(found.handle);
      expect(type === undefined || !readsObjectType(type, twin), `${found.family} ${found.handle} is a ${type}`).toBe(true);
    }
  }
  const expected = [...objects].filter(([type]) => !readsObjectType(type, twin)).sort();
  expect([...unknown].sort()).toEqual(expected);
  return counts;
}

// The count of each object family, unchecked.
function familyCounts(notifications: Notification[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const n of notifications) {
    const found = objectFamily(n);
    if (found) counts[found.family] = (counts[found.family] ?? 0) + 1;
  }
  return counts;
}

// What ACadSharp reports for each sample and this reader does not (outside the objects' families):
// - the first table's vertical cell margin (DXF 41), which its readTableEntity does not take; this reader keeps it in
//   the table's style override, with the horizontal one and the rows' text heights (tableentity.pg);
// - the polyface mesh's vertex count (DXF 71), which it has no member for; this reader passes it over, as its face
//   count (72), which the vertices and faces give;
// - from R2007, a date cell value's bytes (DXF 92 and 310), which its readCadValue does not take and this reader does
//   (the date, as the DWG holds it);
// - a warning that the shape's text style MY-SHAPE is not found: it looks the shape's name (DXF 2) up as its shape
//   file's text style (CadShapeTemplate). Here the shape keeps its name (Shape.shapeName) and nothing is looked up.

function classRows(classes: DxfClassCollection): string[] {
  const rows: string[] = [];
  for (let i = 0; i < classes.count; i++) {
    const c = classes.at(i);
    rows.push(
      [c.classNumber, c.dxfName, c.cppClassName, c.applicationName, c.proxyFlags, c.wasZombie, c.isAnEntity].join('|'),
    );
  }
  return rows;
}

describe('DXF reader (dxfreader.pg, TypeScript build)', () => {
  it('reads the header variables it holds, by their attributes, and skips the others', () => {
    const { document, notifications } = readDxf(
      text([
        '  0', 'SECTION', '  2', 'HEADER',
        '  9', '$ACADVER', '  1', 'AC1015',
        '  9', '$ANGBASE', ' 50', '0.5',
        '  9', '$NOSUCHVARIABLE', ' 70', '5',
        '  9', '$EXTMIN', ' 10', '1.0', ' 20', '2.5', ' 30', '-3',
        '  9', '$LIMMAX', ' 10', '420.0', ' 20', '297.0',
        // Free text: a layer name the drawing lacks would be repaired (headerrepair.test.ts).
        '  9', '$PROJECTNAME', '  1', 'Walls',
        '  9', '$CELTYPE', '  6', '',
        '  9', '$CECOLOR', ' 62', '5',
        '  9', '$HANDSEED', '  5', '2A1',
        '  9', '$LWDISPLAY', '290', '1',
        '  9', '$INSUNITS', ' 70', '6',
        '  9', '$TDINDWG', ' 40', '1.75',
        '  9', '$TDUCREATE', ' 40', '2460000.25',
        '  0', 'ENDSEC',
        '  0', 'EOF',
      ]),
    );
    expect(messages(notifications)).toEqual(builtWithoutTables);
    const header = document.header;
    expect(header.version).toBe(ACadVersion.AC1015);
    expect(header.versionString).toBe('AC1015');
    expect(header.angleBase).toBe(0.5);
    expect([header.modelSpaceExtMin.x, header.modelSpaceExtMin.y, header.modelSpaceExtMin.z]).toEqual([1, 2.5, -3]);
    expect([header.modelSpaceLimitsMax.x, header.modelSpaceLimitsMax.y]).toEqual([420, 297]);
    expect(header.projectName).toBe('Walls');
    // A name variable left empty keeps its value.
    expect(header.currentLineTypeName).toBe('ByLayer');
    expect(header.currentEntityColor.index).toBe(5);
    // $HANDSEED reads 0x2A1. The file has no TABLES section, so the reader numbers what it creates after it: the nine
    // tables (handleMissingTables, D32) and two objects. The seed moves past them, as ACadSharp's does.
    expect(header.handleSeed).toBe(0x2ac);
    expect(header.displayLineWeight).toBe(true);
    expect(header.insUnits).toBe(6);
    // A day and 18 hours; the Julian date's quarter day is 6 hours.
    expect([header.totalEditingTime.days, header.totalEditingTime.milliseconds]).toEqual([1, 64_800_000]);
    expect([header.universalCreateDateTime.day, header.universalCreateDateTime.milliseconds]).toEqual([
      2_460_000, 21_600_000,
    ]);
  });

  it('warns about a value that does not fit, and keeps reading', () => {
    const { document, notifications } = readDxf(
      text([
        '  0', 'SECTION', '  2', 'HEADER',
        '  9', '$ACADVER', '  1', 'AC1015',
        '  9', '$CECOLOR', ' 62', '300',
        '  9', '$EXTMAX', ' 10', '1.0', ' 20', '2.0',
        '  9', '$ANGBASE', ' 50', '0.25',
        '  0', 'ENDSEC',
        '  0', 'EOF',
      ]),
    );
    expect(messages(notifications)).toEqual([
      [NotificationType.Warning, 'Invalid value for header variable $CECOLOR | 300'],
      [NotificationType.Warning, 'Invalid value for header variable $EXTMAX | 1'],
      ...builtWithoutTables,
    ]);
    expect(document.header.currentEntityColor.isByLayer).toBe(true);
    expect(document.header.angleBase).toBe(0.25);
  });

  it('numbers the classes past 500 in the order read', () => {
    const { document, notifications } = readDxf(
      text([
        '  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', 'AC1018', '  0', 'ENDSEC',
        '  0', 'SECTION', '  2', 'CLASSES',
        '  0', 'CLASS', '  1', 'ACDBDICTIONARYWDFLT', '  2', 'AcDbDictionaryWithDefault', '  3', 'ObjectDBX Classes',
        ' 90', '0', ' 91', '1', '280', '0', '281', '0',
        '  0', 'CLASS', '  1', 'WIPEOUT', '  2', 'AcDbWipeout', '  3', 'WipeOut', ' 90', '66175', ' 91', '0',
        '280', '0', '281', '1',
        '  0', 'ENDSEC',
        '  0', 'EOF',
      ]),
    );
    expect(messages(notifications)).toEqual(builtWithoutTables);
    // 66175 is 0x1027F; the flags are its low 16 bits.
    expect(classRows(document.classes)).toEqual([
      '500|ACDBDICTIONARYWDFLT|AcDbDictionaryWithDefault|ObjectDBX Classes|0|false|false',
      '501|WIPEOUT|AcDbWipeout|WipeOut|639|false|true',
    ]);
  });

  it('refuses a version before AC1002, and a version it does not know', () => {
    const header = (version: string) =>
      text(['  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', version, '  0', 'ENDSEC', '  0', 'EOF']);
    expect(() => readDxf(header('MC0.0'))).toThrow('File version not supported: MC0_0');
    expect(() => readDxf(header('AC9999'))).toThrow('File version not recognized');
  });

  // The samples' DXF twins: AutoCAD wrote each drawing as DWG and as ASCII and binary DXF of the same version.
  const samples = process.env['MERCATOR_S4_SAMPLES'];
  const twins = ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'];

  it.skipIf(!samples)('reads every header variable it holds as the ASCII DXF writes it', () => {
    const mismatches: string[] = [];
    const families: Record<string, Record<string, number>> = {};
    let compared = 0;
    for (const twin of twins) {
      const file = readFileSync(join(samples!, `sample_${twin}_ascii.dxf`));
      const source = new TextDecoder(twin >= 'AC1021' ? 'utf-8' : 'windows-1252').decode(file);
      const { document, notifications } = readDxf(file);
      expect(messages(notifications.filter(n => !objectFamily(n))), twin).toEqual([]);
      families[twin] = objectFamilies(notifications, source, twin);
      expect(document.header.versionString, twin).toBe(twin);
      const expected = readDxfHeader(source);
      for (const name of headerVariableNames()) {
        const values = expected.get(name);
        const actual = valuesOf(document.header, name);
        if (values === undefined || actual === null) {
          continue;
        }
        compared++;
        if (actual.length !== values.length || actual.some((a, i) => !same(a, values[i], name))) {
          mismatches.push(`${twin} ${name}: read ${actual.join(',')} file ${values.join(',')}`);
        }
      }
    }
    expect(compared).toBeGreaterThan(1200);
    expect(mismatches).toEqual([]);
    // The object families' counts. Since the unknown objects are kept (opaque.pg), no dictionary entry, reactor or
    // XRecord reference names one that is missing: before, 51 or 52 entries, the three DIMASSOC objects' 6 reactors and
    // before R2010 the XRecord references to each table's TABLECONTENT, TABLEGEOMETRY and DATATABLE did.
    const families2000 = { 'nameless style': 2, 'unknown object': 69 };
    const families2010 = { 'nameless style': 2, 'unknown object': 70 };
    expect(families).toEqual({
      AC1015: families2000,
      AC1018: families2000,
      AC1021: { 'nameless style': 2, 'unknown object': 73 },
      AC1024: families2010,
      AC1027: families2010,
      AC1032: families2010,
    });
  });

  it.skipIf(!samples)('reads the binary DXF as the ASCII one, and the classes as the DWG', () => {
    const mismatches: string[] = [];
    for (const twin of twins) {
      const ascii = readDxf(readFileSync(join(samples!, `sample_${twin}_ascii.dxf`)));
      const binary = readDxf(readFileSync(join(samples!, `sample_${twin}_binary.dxf`)));
      expect(messages(binary.notifications.filter(n => !objectFamily(n))), twin).toEqual([]);
      expect(familyCounts(binary.notifications), twin).toEqual(familyCounts(ascii.notifications));
      // Each twin was saved on its own, the binary a second or two after the ASCII (2.001 s for R2007): the update
      // dates and the editing times differ by that, and each save has its own $VERSIONGUID and $HANDSEED.
      for (const name of headerVariableNames()) {
        if (name === '$VERSIONGUID' || name === '$HANDSEED') {
          continue;
        }
        const saved = ['$TDUPDATE', '$TDUUPDATE', '$TDINDWG', '$TDUSRTIMER'].includes(name);
        const a = valuesOf(ascii.document.header, name);
        const b = valuesOf(binary.document.header, name);
        const close = (x: number | string, y: number | string) =>
          saved ? Math.abs(Number(x) - Number(y)) <= 3 / 86_400 : same(x, y, name);
        if (JSON.stringify(a) !== JSON.stringify(b) && !(a && b && a.every((v, i) => close(v, b[i])))) {
          mismatches.push(`${twin} ${name}: ascii ${a} binary ${b}`);
        }
      }
      const dwg = new DwgFileReader(new BytesSource(readFileSync(join(samples!, `sample_${twin}.dwg`))));
      dwg.readHeader(new CadHeader());
      expect(classRows(binary.document.classes), twin).toEqual(classRows(ascii.document.classes));
      // What AutoCAD's DXF writes otherwise than its DWG, the other classes in the same order:
      // - R2000 names the data table class ACDBDATATABLE, as its OBJECTS section does, where the DWG has DATATABLE;
      // - from R2004 it leaves out the ACDBPLACEHOLDER and LAYOUT classes;
      // - from R2007 it adds a DATATABLE class last, which the DWG does not have.
      // A DXF has no class numbers, so the reader numbers the classes in order; they are not compared.
      const unnumbered = (rows: string[]) => rows.map(row => row.slice(row.indexOf('|') + 1));
      const fromDwg = unnumbered(classRows(dwg.readClasses()))
        .filter(row => twin === 'AC1015' || !/^(ACDBPLACEHOLDER|LAYOUT)\|/.test(row))
        .map(row => (twin === 'AC1015' ? row.replace(/^DATATABLE\|/, 'ACDBDATATABLE|') : row));
      const fromDxf = unnumbered(classRows(ascii.document.classes)).filter(
        row => twin < 'AC1021' || !row.startsWith('DATATABLE|'),
      );
      expect(fromDxf, twin).toEqual(fromDwg);
    }
    expect(mismatches).toEqual([]);
  });

  // D33: the import reads a file a window at a time (bytesource.pg). A window as small as a byte cuts every line, CRLF
  // and binary value somewhere, and the reader must read them again whole.
  describe('through a window', () => {
    // A source that counts its reads, giving copies, as a Blob's slices are.
    class Slices implements ByteSource {
      reads = 0;
      constructor(private readonly bytes: Uint8Array) {}
      size(): number {
        return this.bytes.length;
      }
      read(offset: number, count: number): Uint8Array {
        this.reads++;
        return this.bytes.slice(offset, offset + count);
      }
    }
    const read = (bytes: Uint8Array, window: number) => {
      const source = new Slices(bytes);
      return { ...readDxfFrom(source, window), reads: source.reads };
    };
    const recordsOf = (document: CadDocument): string => {
      const encoded = encodeRecords(document);
      return JSON.stringify([encoded.document, [...encoded.records]]);
    };
    const same = (bytes: Uint8Array, windows: number[]) => {
      const whole = readDxf(bytes);
      for (const window of windows) {
        const cut = read(bytes, window);
        expect(recordsOf(cut.document), `window ${window}`).toBe(recordsOf(whole.document));
        expect(messages(cut.notifications), `window ${window}`).toEqual(messages(whole.notifications));
      }
    };

    it('reads every line whole, whatever the window cuts', () => {
      const long = 'x'.repeat(300);
      const bytes = new Uint8Array([
        // A byte order mark, then CRLF lines, one of them longer than every window below, and a lone LF and CR.
        0xef, 0xbb, 0xbf,
        ...text([
          ...acadHeader,
          '  0', 'SECTION', '  2', 'TABLES',
          '  0', 'TABLE', '  2', 'LAYER', '  5', '2', '330', '0', '100', 'AcDbSymbolTable', ' 70', '1',
          '  0', 'LAYER', '  5', '10', '330', '2', '100', 'AcDbSymbolTableRecord', '100', 'AcDbLayerTableRecord',
          '  2', `Walls${long}`, ' 70', '0', ' 62', '3',
          '  0', 'ENDTAB',
          '  0', 'ENDSEC',
        ]),
        ...new TextEncoder().encode('  0\nSECTION\r  2\r\nENTITIES\r\n'),
        ...text([
          '  0', 'LINE', '  5', '20', '330', '1F', '100', 'AcDbEntity', '  8', `Walls${long}`,
          '100', 'AcDbLine', ' 10', '1.5', ' 20', '2.5', ' 30', '0', ' 11', '3', ' 21', '4', ' 31', '0',
          '  0', 'ENDSEC',
          '  0', 'EOF',
        ]),
      ]);
      same(bytes, [1, 2, 3, 5, 7, 64, 4096]);
      expect(readDxf(bytes).document.layers.get(`Walls${long}`)?.color.index).toBe(3);
    });

    it('reads a window at a time, not the file at once', () => {
      const lines: string[] = [...acadHeader, '  0', 'SECTION', '  2', 'ENTITIES'];
      for (let i = 0; i < 2000; i++) {
        lines.push('  0', 'POINT', '  5', (0x100 + i).toString(16), '100', 'AcDbEntity', '  8', '0');
        lines.push('100', 'AcDbPoint', ' 10', `${i}`, ' 20', `${-i}`, ' 30', '0');
      }
      lines.push('  0', 'ENDSEC', '  0', 'EOF');
      const bytes = text(lines);
      const { document, reads } = read(bytes, 4096);
      expect(document.modelSpace()!.entities.length).toBe(2000);
      // The header is looked for from the start twice (the encoding, then the section), then the file is read once.
      expect(reads).toBeLessThan((3 * bytes.length) / 4096 + 10);
    });

    it.skipIf(!samples)('reads the samples, ASCII and binary, as from the whole file', () => {
      for (const twin of twins) {
        for (const kind of ['ascii', 'binary']) {
          // A plain Uint8Array: a Buffer's slices are Buffers, which the records do not store.
          same(new Uint8Array(readFileSync(join(samples!, `sample_${twin}_${kind}.dxf`))), [7, 1000]);
        }
      }
    });
  });
});
