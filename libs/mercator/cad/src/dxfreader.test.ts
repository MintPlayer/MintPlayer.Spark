import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACadVersion,
  CadHeader,
  DwgFileReader,
  DxfClassCollection,
  DxfValue,
  Notification,
  NotificationType,
  headerVariable,
  headerVariableNames,
  readDxf,
} from './index';

const text = (lines: string[]) => new TextEncoder().encode(lines.join('\r\n') + '\r\n');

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

// The OBJECTS section is not read yet: the table entries' reactors, the underlay's definition, the tables' style and
// the root dictionary are not found.
const objectsUnread = (n: Notification) =>
  /^Reactor with handle \d+ not found$/.test(n.message) ||
  /^UnderlayDefinition not found for \d+$/.test(n.message) ||
  /^\[TableStyle\] \d+ not found for table with handle \d+$/.test(n.message) ||
  n.message === 'The root dictionary could not be found.';

// What ACadSharp reports for each sample too, in reading order:
// - the polyface mesh's vertex count (DXF 71), which it has no member for;
// - the first table's vertical cell margin (DXF 41), which its readTableEntity does not take; the binary DXF's value
//   as .NET prints the double;
// - from R2007, a cell value's buffer (DXF 92 and 310), which its readCadValue does not take;
// - the shape, whose name (DXF 2) it looks up as the shape file's text style (CadShapeTemplate).
function reportedByACadSharp(twin: string, binary: boolean) {
  return [
    [NotificationType.None, '[AcDbPolyFaceMesh] Unhandled dxf code 71 with value 5'],
    [
      NotificationType.None,
      `[AcDbTable] Unhandled dxf code 41 with value ${binary ? '0.03419820493727295' : '0.034198204937273'}`,
    ],
    ...(twin >= 'AC1021'
      ? [
          [NotificationType.None, 'Unhandled dxf code 92 value 16 at readCadValue method.'],
          [NotificationType.None, 'Unhandled dxf code 310 value System.Byte[] at readCadValue method.'],
        ]
      : []),
    [NotificationType.Warning, 'TextStyle table reference with handle:  | name: MY-SHAPE not found for SHAPE with handle 2185'],
  ];
}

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
        '  9', '$CLAYER', '  8', 'Walls',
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
    expect(header.currentLayerName).toBe('Walls');
    // A name variable left empty keeps its value.
    expect(header.currentLineTypeName).toBe('ByLayer');
    expect(header.currentEntityColor.index).toBe(5);
    expect(header.handleSeed).toBe(0x2a1);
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

  it('refuses R12 and earlier, and a version it does not know', () => {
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
    let compared = 0;
    for (const twin of twins) {
      const file = readFileSync(join(samples!, `sample_${twin}_ascii.dxf`));
      const { document, notifications } = readDxf(file);
      expect(messages(notifications.filter(n => !objectsUnread(n))), twin).toEqual(reportedByACadSharp(twin, false));
      expect(document.header.versionString, twin).toBe(twin);
      const expected = readDxfHeader(new TextDecoder(twin >= 'AC1021' ? 'utf-8' : 'windows-1252').decode(file));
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
  });

  it.skipIf(!samples)('reads the binary DXF as the ASCII one, and the classes as the DWG', () => {
    const mismatches: string[] = [];
    for (const twin of twins) {
      const ascii = readDxf(readFileSync(join(samples!, `sample_${twin}_ascii.dxf`)));
      const binary = readDxf(readFileSync(join(samples!, `sample_${twin}_binary.dxf`)));
      expect(messages(binary.notifications.filter(n => !objectsUnread(n))), twin).toEqual(
        reportedByACadSharp(twin, true),
      );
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
      const dwg = new DwgFileReader(readFileSync(join(samples!, `sample_${twin}.dwg`)));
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
});
