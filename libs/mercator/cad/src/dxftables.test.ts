import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Color, DimensionStyle, NotificationType, readDwg, readDxf } from './index';

const text = (lines: string[]) => new TextEncoder().encode(lines.join('\r\n') + '\r\n');
const header = ['  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', 'AC1015', '  0', 'ENDSEC'];

// Bytes by their length and an FNV-1a hash of their content.
function bytes(value: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const b of value) hash = Math.imul(hash ^ b, 0x01000193) >>> 0;
  return `bytes(${value.length}, ${hash.toString(16)})`;
}

// Every own field of a table entry, references by name, numbers rounded to the DXF's precision.
function fields(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number') return Math.round(value * 1e9) / 1e9;
  if (typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return bytes(value);
  if (Array.isArray(value)) return value.map(v => fields(v, depth + 1));
  const object = value as Record<string, unknown>;
  if (depth > 0 && typeof object['name'] === 'string' && 'handle' in object) return `@${object['name']}`;
  if (depth > 2) return '…';
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(object).sort()) {
    if (['owner', 'document', 'reactors', 'xDictionary', 'extendedData', 'byName', 'items', 'entities'].includes(key)) {
      continue;
    }
    result[key] = fields(object[key], depth + 1);
  }
  return result;
}

// Two line types' segments alike, a DXF segment's flags allowed to lack the 8 its DWG twin sets.
function sameSegments(dxf: any[], dwg: any[]): boolean {
  const rest = (s: any) => JSON.stringify(fields({ ...s, flags: 0 }, 1));
  return (
    dxf.length === dwg.length &&
    dxf.every((s, i) => (s.flags === dwg[i].flags || (s.flags | 8) === dwg[i].flags) && rest(s) === rest(dwg[i]))
  );
}

describe('DXF tables (dxftablesreader.pg, TypeScript build)', () => {
  it('recovers a TABLE outside the TABLES section', () => {
    const { document, notifications } = readDxf(
      text([
        ...header,
        '  0', 'TABLE', '  2', 'LAYER', '  5', '2', '330', '0', '100', 'AcDbSymbolTable', ' 70', '1',
        '  0', 'LAYER', '  5', '10', '330', '2', '100', 'AcDbSymbolTableRecord', '100', 'AcDbLayerTableRecord',
        '  2', 'Walls', ' 70', '0', ' 62', '-5',
        '  0', 'ENDTAB',
        '  0', 'EOF',
      ]),
    );
    expect(notifications[0].type).toBe(NotificationType.Warning);
    expect(notifications[0].message).toBe(
      'Non-standard DXF: TABLE entry found outside of a TABLES section. Attempting recovery.',
    );
    expect(notifications.map(n => n.message)).not.toContain('Table LAYER not found in the document');
    const walls = document.layers.get('Walls')!;
    expect(walls.handle).toBe(0x10);
    // A negative color is the layer's color, switched off.
    expect([walls.color.index, walls.isOn]).toEqual([5, false]);
  });

  // ACadSharp #1426, after the pin: at 4ef6c6a its name setter throws on a blank name.
  it('names an entry whose name is blank, with a warning', () => {
    const layer = (handle: string, name: string, color: string) => [
      '  0', 'LAYER', '  5', handle, '330', '2', '100', 'AcDbSymbolTableRecord', '100', 'AcDbLayerTableRecord',
      '  2', name, ' 70', '0', ' 62', color,
    ];
    const { document, notifications } = readDxf(
      text([
        // UTF-8 from R2007, so the ideographic space (U+3000, which .NET counts as white space) reads as itself.
        '  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', 'AC1021', '  0', 'ENDSEC',
        '  0', 'SECTION', '  2', 'TABLES',
        '  0', 'TABLE', '  2', 'LAYER', '  5', '2', '330', '0', '100', 'AcDbSymbolTable', ' 70', '3',
        ...layer('10', '　 ', '1'),
        ...layer('11', '', '2'),
        ...layer('12', 'Walls', '3'),
        '  0', 'ENDTAB',
        '  0', 'ENDSEC',
        '  0', 'EOF',
      ]),
    );
    expect(notifications.filter(n => n.message.startsWith('Entry without')).map(n => [n.type, n.message])).toEqual([
      [NotificationType.Warning, 'Entry without a name found in LAYER at line 38'],
      [NotificationType.Warning, 'Entry without a name found in LAYER at line 54'],
    ]);
    const names = (document.layers.entries() as any[]).map(l => [l.name, l.handle, l.color.index]);
    expect(names).toContainEqual(['unnamed0', 0x10, 1]);
    expect(names).toContainEqual(['unnamed1', 0x11, 2]);
    expect(names).toContainEqual(['Walls', 0x12, 3]);
  });

  it('gives a DIMSTYLE the AutoCAD defaults its DXF leaves out', () => {
    // AutoCAD writes a DIMSTYLE group only when it differs from AutoCAD's own (imperial) default; the six twins hold 36
    // records whose omitted groups each have one DWG value. Group 42 is written here, so it is not a default.
    const { document } = readDxf(
      text([
        ...header,
        '  0', 'SECTION', '  2', 'TABLES',
        '  0', 'TABLE', '  2', 'DIMSTYLE', '  5', 'A', '330', '0', '100', 'AcDbSymbolTable', ' 70', '1',
        '100', 'AcDbDimStyleTable', ' 71', '1', '340', '27',
        '  0', 'DIMSTYLE', '105', '27', '330', 'A', '100', 'AcDbSymbolTableRecord', '100', 'AcDbDimStyleTableRecord',
        '  2', 'Standard', ' 70', '0', ' 42', '0.5',
        '  0', 'ENDTAB',
        '  0', 'ENDSEC',
        '  0', 'EOF',
      ]),
    );
    const style = document.dimensionStyles.get('Standard')!;
    const model = new DimensionStyle();
    expect(style.handle).toBe(0x27);
    expect(style.extensionLineOffset).toBe(0.5);
    const omitted = {
      dimensionLineIncrement: 0.38,
      extensionLineExtension: 0.18,
      dimensionLineGap: 0.09,
      textInsideHorizontal: true,
      textOutsideHorizontal: true,
      alternateUnitDecimalPlaces: 2,
      decimalPlaces: 4,
      toleranceDecimalPlaces: 4,
      alternateUnitToleranceDecimalPlaces: 2,
      dimensionFit: 3,
    };
    for (const [member, value] of Object.entries(omitted)) {
      expect((style as any)[member], member).toBe(value);
    }
    // The model's own defaults are not AutoCAD's, which is why the reader sets them.
    expect(Object.keys(omitted).filter(member => (model as any)[member] !== (style as any)[member])).not.toEqual([]);
  });

  // The samples' twins: AutoCAD saved each drawing as DWG and as ASCII DXF of the same version.
  const samples = process.env['MERCATOR_S4_SAMPLES'];
  const twins = ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'];
  const tables = ['appIds', 'blockRecords', 'layers', 'lineTypes', 'textStyles', 'dimensionStyles', 'ucss', 'views', 'vports'];

  it.skipIf(!samples)('reads every table as the DWG twin holds it', () => {
    const mismatches: string[] = [];
    let renumbered = 0;
    let compared = 0;
    for (const twin of twins) {
      const dxf = readDxf(readFileSync(join(samples!, `sample_${twin}_ascii.dxf`))).document as any;
      const dwg = readDwg(readFileSync(join(samples!, `sample_${twin}.dwg`))).document as any;
      for (const table of tables) {
        const a: any[] = dxf[table].entries();
        const b: any[] = dwg[table].entries();
        // The DWG reader adds *Model_Space, *Paper_Space, ByBlock and ByLayer last: the order is not compared.
        let namesA = a.map(e => e.name).sort();
        let namesB = b.map(e => e.name).sort();
        // Only the DWGs before AC1027 register ACAD_SPLINE_DATA.
        if (table === 'appIds') namesB = namesB.filter(n => n !== 'ACAD_SPLINE_DATA');
        // Before AC1024 the DXF names the dynamic block's record by its anonymous name, the true one only in its
        // extended data (AcDbDynamicBlockTrueName), which neither ACadSharp nor this reader takes as the name.
        if (table === 'blockRecords' && twin < 'AC1024') {
          namesA = namesA.filter(n => n !== '*U17');
          namesB = namesB.filter(n => n !== 'my-dynamic-block');
        }
        if (JSON.stringify(namesA) !== JSON.stringify(namesB)) {
          mismatches.push(`${twin} ${table} names: dxf ${namesA.join(',')} dwg ${namesB.join(',')}`);
        }
        for (const ea of a) {
          const eb = b.find(e => e.name === ea.name);
          if (!eb) continue;
          compared++;
          const fa = fields(ea) as Record<string, unknown>;
          const fb = fields(eb) as Record<string, unknown>;
          for (const key of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
            const va = JSON.stringify(fa[key]);
            const vb = JSON.stringify(fb[key]);
            if (va === vb) continue;
            // The separate saves renumbered a few entries; counted below.
            if (key === 'handle') {
              renumbered++;
              continue;
            }
            // R2000 and R2004 DWGs set flag 64 (referenced) on every entry; their DXFs do not.
            if (key === 'flags' && (twin === 'AC1015' || twin === 'AC1018') && (ea.flags | 64) === eb.flags) continue;
            // DIMMZF and DIMALTMZF have no DXF group.
            if (table === 'dimensionStyles' && (key === 'mzf' || key === 'altMzf')) continue;
            // A DIMSTYLE's DXF holds only an index for a true color.
            if (eb[key] instanceof Color && eb[key].isTrueColor) continue;
            // A text segment's flags as each file holds them: 2 in the DXF before AC1027 where the DWG has 10.
            if (key === 'segments' && sameSegments(ea.segments, eb.segments)) continue;
            // An absent preview: null from the DXF, no bytes from the DWG.
            if (key === 'preview' && ea.preview === null && eb.preview?.length === 0) continue;
            // A renumbered block's ENDBLK is renumbered with it.
            const unnumbered = (end: unknown) => JSON.stringify({ ...(end as object), handle: 0 });
            if (key === 'end' && ea.handle !== eb.handle && unnumbered(fa.end) === unnumbered(fb.end)) continue;
            mismatches.push(`${twin} ${table} ${ea.name}.${key}: dxf ${va?.slice(0, 160)} dwg ${vb?.slice(0, 160)}`);
          }
        }
      }
    }
    expect(compared).toBe(632);
    expect(mismatches).toEqual([]);
    // 29 of the 632 entries, which AutoCAD's separate DXF and DWG saves numbered differently.
    expect(renumbered).toBe(29);
  });
});
