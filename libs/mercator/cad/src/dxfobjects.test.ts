import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDwg, readDxf } from './index';

// Bytes by their length and an FNV-1a hash of their content.
function bytes(value: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const b of value) hash = Math.imul(hash ^ b, 0x01000193) >>> 0;
  return `bytes(${value.length}, ${hash.toString(16)})`;
}

// Every own field of an object but its handle and owner, numbers rounded to the DXF's precision. Another object is
// compared by its name, or its class when it has none; a dictionary's entries by their names.
function fields(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number') return Math.round(value * 1e9) / 1e9;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return bytes(value);
  if (Array.isArray(value)) return value.map(v => fields(v, depth + 1));
  const object = value as Record<string, any>;
  if (depth > 0 && 'handle' in object) {
    const name = object['name'];
    return typeof name === 'string' && name !== '' ? `@${name}` : `#${object.constructor.name}`;
  }
  if (depth > 4) return '…';
  const result: Record<string, unknown> = {};
  if (typeof object['entryNames'] === 'function') result['entries'] = object['entryNames']();
  for (const key of Object.keys(object).sort()) {
    if (['owner', 'document', 'reactors', 'xDictionary', 'extendedData', 'handle', 'byName'].includes(key)) continue;
    result[key] = fields(object[key], depth + 1);
  }
  return result;
}

// Every object the document reaches, by its path: the root dictionary's entries by name, recursively, and the
// extension dictionaries ({x}) of those objects, of the tables and their entries, and of the entities and their
// attributes (dxfdocument.test.ts checks that nothing else is reached). The two saves numbered some
// objects differently, so the path pairs them, not the handle.
// - The AcDsSchemas records are named by an id each save makes anew, in an order of its own: they pair by the schema's
//   name, their first string.
// - Before R2010 the DXF names the dynamic block's record *U17 (dxftables.test.ts).
function objects(document: any): Map<string, any> {
  const map = new Map<string, any>();
  const seen = new Set<any>();
  const add = (path: string, object: any) => {
    if (!object || seen.has(object)) return;
    seen.add(object);
    map.set(path, object);
    if (typeof object.entries === 'function' && typeof object.entryNames === 'function') {
      const names: string[] = object.entryNames();
      object.entries().forEach((entry: any, i: number) =>
        add(`${path}/${/^\d{10,}$/.test(names[i]) ? `#${entry.entries[0].value.value}` : names[i]}`, entry),
      );
    }
    add(`${path}/{x}`, object.xDictionary);
  };
  add('', document.rootDictionary);
  const tables = ['appIds', 'blockRecords', 'dimensionStyles', 'layers', 'lineTypes', 'textStyles', 'ucss', 'views', 'vports'];
  for (const table of tables) {
    add(`${table}/{x}`, document[table].xDictionary);
    for (const entry of document[table].entries()) {
      const name = entry.name === '*U17' ? 'my-dynamic-block' : entry.name;
      add(`${table}:${name}/{x}`, entry.xDictionary);
      for (const entity of entry.entities ?? []) {
        add(`${name}:${entity.handle.toString(16)}/{x}`, entity.xDictionary);
        for (const attribute of entity.attributes ?? []) {
          add(`${name}:${entity.handle.toString(16)}:${attribute.tagName}/{x}`, attribute.xDictionary);
        }
      }
    }
  }
  return map;
}

// What one save writes and the other does not: AutoCAD's round-trip records (ACAD_XREC_ROUNDTRIP), which the DXF and
// the DWG keep for different objects, and the DWG's layout and view thumbnails, which no DXF holds; with the extension
// dictionary that holds nothing else.
function savedByOne(path: string, object: any): boolean {
  const own = (name: string) => name === 'ACAD_XREC_ROUNDTRIP' || /^ADSK_XREC_\w+THUMBNAIL$/.test(name);
  if (own(path.split('/').pop()!)) return true;
  return path.endsWith('/{x}') && object.entryNames().every(own);
}

const savedName = (name: string) => name === 'ACAD_XREC_ROUNDTRIP' || /^ADSK_XREC_\w+THUMBNAIL$/.test(name);

// An XRecord's entries as compared: a reference to a schema by its per-save id.
function xRecordEntries(entries: any): string {
  return JSON.stringify(
    (entries as any[]).map(e => ({
      ...e,
      reference: typeof e.reference === 'string' ? e.reference.replace(/^@\d{10,}$/, '@schema') : e.reference,
    })),
  );
}

// What an older-format row of a table style holds (DXF 7, 140, 170, 62, 63, 283, 90, 91, 1 and the borders' 274–279,
// 284–289 and 64–69). From R2010 the DWG holds the cell style's own format, where the row's alignment is the content
// format's.
function legacyRow(style: any, r2010Format: boolean): string {
  const border = (b: any) => [b.lineWeight, b.isInvisible, b.color.value];
  return JSON.stringify([
    style.name, style.textStyle?.name, Math.round(style.textHeight * 1e9),
    r2010Format ? style.alignment : style.cellAlignment, style.textColor.value, style.isFillColorOn,
    style.valueDataType, style.valueUnitType, style.valueFormatString,
    ...['topBorder', 'horizontalInsideBorder', 'bottomBorder', 'leftBorder', 'verticalInsideBorder', 'rightBorder']
      .map(key => border(style[key])),
  ]);
}

// Why an object's member differs between the DXF and the DWG twin; null when it should not.
function knownDifference(path: string, member: string, dxf: any, dwg: any, dxfObject: any, dwgObject: any): string | null {
  // A table style from R2010: the DWG holds the cell styles in their own format (the content format's alignment,
  // the margins, the borders' spacing, no background color, the table cell style), the DXF the older format's rows
  // only. What the rows hold is the DWG's.
  const rows = ['dataCellStyle', 'titleCellStyle', 'headerCellStyle'];
  if (dxfObject.constructor.name === 'TableStyle' && [...rows, 'tableCellStyle'].includes(member.split('.')[1])) {
    const read = rows.map(key => legacyRow(dxfObject[key], false));
    const twin = rows.map(key => legacyRow(dwgObject[key], true));
    if (dwgObject.tableCellStyle.name === 'Table' && JSON.stringify(read) === JSON.stringify(twin)) {
      return 'format: r2010 cell styles';
    }
  }
  // What one save writes and the other does not.
  if (member === 'CadDictionary.entries') {
    const own = (names: string[]) => JSON.stringify(names.filter(n => !savedName(n)));
    if (own(dxf) === own(dwg)) return 'save: round trip and thumbnails';
  }
  if (path.startsWith('/AcDsDecomposeData/AcDsSchemas') && (member === 'CadDictionary.entries' || member === 'XRecord.name')) {
    return 'save: schema ids';
  }
  if (member === 'XRecord.entries' && path.startsWith('/AcDsDecomposeData/AcDsSchemas')
    && xRecordEntries(dxf) === xRecordEntries(dwg)) {
    return 'save: schema ids';
  }
  // - The last saved version's GUIDs and file name, and the drawing's editing time and update date (DWGPROPS 40–42).
  if (path === '/ACAD_LAST_SAVED_VERSION_INFO' || path === '/DWGPROPS') return 'save: version and times';
  // - The round-trip data AutoCAD writes for an R2000 save, which the DWG keeps more of.
  if (path.endsWith('/ACAD_XREC_ROUNDTRIP')) return 'save: round trip and thumbnails';
  // What the files hold otherwise.
  // - The DXF's recompose data (from R2010) names the table style first.
  if (path === '/ACDB_RECOMPOSE_DATA') return 'format: recompose data';
  // - An R2000 DXF's DBCOLOR has no color (62, 420) or name (430); the DWG has the color's index.
  if (member === 'BookColor.color' && dxfObject.colorName === '') return 'format: r2000 book color';
  return null;
}

const text = (lines: string[]) => new TextEncoder().encode(lines.join('\r\n') + '\r\n');
const header = ['  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', 'AC1015', '  0', 'ENDSEC'];
const entry = (dictionary: any, name: string) => dictionary.entries()[dictionary.entryNames().indexOf(name)];

describe('DXF objects (dxfobjectsreader.pg, TypeScript build)', () => {
  it("gives a multiline style's elements their colors, and the style its fill color", () => {
    // The samples' colors are all ByLayer, so their twins cannot show it: ACadSharp's sets each 62 as the fill color.
    const { document } = readDxf(
      text([
        ...header,
        '  0', 'SECTION', '  2', 'OBJECTS',
        '  0', 'DICTIONARY', '  5', 'C', '330', '0', '100', 'AcDbDictionary', '281', '1', '  3', 'ACAD_MLINESTYLE',
        '350', '17',
        '  0', 'DICTIONARY', '  5', '17', '330', 'C', '100', 'AcDbDictionary', '281', '1', '  3', 'Rails', '350', '18',
        '  0', 'MLINESTYLE', '  5', '18', '330', '17', '100', 'AcDbMlineStyle', '  2', 'Rails', ' 70', '1', '  3', '',
        ' 62', '5', ' 51', '90.0', ' 52', '90.0', ' 71', '2',
        ' 49', '0.5', ' 62', '1', '  6', 'BYLAYER',
        ' 49', '-0.5', ' 62', '3', '  6', 'BYLAYER',
        '  0', 'ENDSEC',
        '  0', 'EOF',
      ]),
    );
    const style = entry(entry((document as any).rootDictionary, 'ACAD_MLINESTYLE'), 'Rails');
    expect(style.fillColor.value).toBe(5);
    expect(style.elements.map((e: any) => [e.offset, e.color.value])).toEqual([[0.5, 1], [-0.5, 3]]);
  });

  // The samples' twins: AutoCAD saved each drawing as DWG and as ASCII DXF of the same version.
  const samples = process.env['MERCATOR_S4_SAMPLES'];
  const twins = ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'];

  it.skipIf(!samples)('reads every object as the DWG twin holds it', () => {
    const mismatches: string[] = [];
    const unpaired: string[] = [];
    const known = new Map<string, number>();
    let compared = 0;
    for (const twin of twins) {
      const dxf = objects(readDxf(readFileSync(join(samples!, `sample_${twin}_ascii.dxf`))).document);
      const dwg = objects(readDwg(readFileSync(join(samples!, `sample_${twin}.dwg`))).document);
      for (const [path, object] of dxf) {
        const other = dwg.get(path);
        if (!other) {
          if (!savedByOne(path, object)) unpaired.push(`${twin} dxf ${path} ${object.constructor.name}`);
          continue;
        }
        compared++;
        const a = fields(object) as Record<string, unknown>;
        const b = fields(other) as Record<string, unknown>;
        const type = object.constructor.name;
        if (type !== other.constructor.name) {
          mismatches.push(`${twin} ${path} ${type} against ${other.constructor.name}`);
          continue;
        }
        for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
          const x = JSON.stringify(a[key]);
          const y = JSON.stringify(b[key]);
          if (x === y) continue;
          const reason = knownDifference(path, `${type}.${key}`, a[key], b[key], object, other);
          if (reason) {
            known.set(reason, (known.get(reason) ?? 0) + 1);
          } else {
            mismatches.push(`${twin} ${path} ${type}.${key}: dxf ${x?.slice(0, 600)} dwg ${y?.slice(0, 600)}`);
          }
        }
      }
      for (const [path, object] of dwg) {
        if (!dxf.has(path) && !savedByOne(path, object)) unpaired.push(`${twin} dwg ${path} ${object.constructor.name}`);
      }
    }
    expect(unpaired).toEqual([]);
    expect(mismatches).toEqual([]);
    expect(compared).toBe(1102);
    // The known differences, member by member over the six twins; a change here is a change in the reader.
    expect(Object.fromEntries([...known].sort())).toEqual({
      'format: r2000 book color': 1,
      'format: r2010 cell styles': 12,
      'format: recompose data': 3,
      'save: round trip and thumbnails': 18,
      'save: schema ids': 45,
      'save: version and times': 7,
    });
  });
});
