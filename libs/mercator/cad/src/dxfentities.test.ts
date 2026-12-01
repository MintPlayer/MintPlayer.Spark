import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDwg, readDxf } from './index';

// Bytes by their length and an FNV-1a hash of their content.
function bytes(value: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const b of value) hash = Math.imul(hash ^ b, 0x01000193) >>> 0;
  return `bytes(${value.length}, ${hash.toString(16)})`;
}

// Every own field of an entity but its handle and owner, numbers rounded to the DXF's precision. A table entry or an
// object is compared by its name, another entity by its class.
function fields(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number') return Math.round(value * 1e9) / 1e9;
  if (typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return bytes(value);
  if (Array.isArray(value)) return value.map(v => fields(v, depth + 1));
  const object = value as Record<string, unknown>;
  if (depth > 0 && 'handle' in object) {
    const name = object['name'];
    return typeof name === 'string' ? `@${name}` : `#${object.constructor.name}`;
  }
  if (depth > 4) return '…';
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(object).sort()) {
    if (['owner', 'document', 'reactors', 'xDictionary', 'extendedData', 'handle'].includes(key)) continue;
    result[key] = fields(object[key], depth + 1);
  }
  return result;
}

// Every entity of every block record by its handle, with the attributes, vertices and SEQENDs the entities own.
function entities(document: any): Map<number, any> {
  const map = new Map<number, any>();
  const add = (entity: any) => {
    if (!entity || map.has(entity.handle)) return;
    map.set(entity.handle, entity);
    for (const key of ['attributes', 'vertices', 'faces']) {
      const list = entity[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) if (item && typeof item === 'object' && 'handle' in item && 'layer' in item) add(item);
    }
    add(entity.seqend);
  };
  for (const record of document.blockRecords.entries()) for (const entity of record.entities) add(entity);
  return map;
}

// Why an entity's member differs between the DXF and the DWG twin; null when it should not.
function knownDifference(type: string, key: string, dxf: any, dwg: any): string | null {
  const member = `${type}.${key}`;
  // The OBJECTS section is not read yet.
  if (['MLine.style', 'MultiLeader.style', 'PdfUnderlay.definition', 'RasterImage.definition', 'RasterImage.reactor'].includes(member)) {
    return 'objects unread';
  }
  // What ACadSharp's DXF reader does: the reader is faithful to it.
  // - An attribute's second 280 (the lock flag) is read as its version, and the lock flag is not read.
  if ((type === 'AttributeDefinition' || type === 'AttributeEntity') && (key === 'version' || key === 'isLocked')) {
    return 'acadsharp: attribute 280';
  }
  // - readHatch starts a seed point at every 10, the elevation point's too; passes the style (75) over; and
  //   readPattern reads the group after the last pattern line, the pixel size (47) when it follows.
  if (member === 'Hatch.seedPoints' || member === 'Hatch.style' || member === 'Hatch.pixelSize') return `acadsharp: ${member}`;
  // - The SEQEND after an insert's attributes is not the insert's.
  if (member === 'Insert.seqend') return 'acadsharp: insert seqend';
  // - DxfProperty converts no color of DXF 91 (a multileader's line color), which keeps its default, ByLayer.
  if (member === 'MultiLeader.lineColor') return 'acadsharp: multileader line color';
  // - The shape's name (DXF 2) is looked up as its style, and the shape number is not in the DXF.
  if (member === 'Shape.shapeStyle' || member === 'Shape.shapeIndex') return 'acadsharp: shape name';
  // - A tolerance's text keeps its caret escapes: the mapper sets the value as read.
  if (member === 'Tolerance.text') return 'acadsharp: caret escapes';
  // - DXF 441 is read as an alpha value (0 is ByBlock), where the DWG reader takes the DWG's as the transparency.
  if (member === 'MText.backgroundTransparency') return 'acadsharp: background transparency';
  // What ACadSharp's DWG reader does: an entity whose color is ByBlock is opaque (ReadEnColor, size 0), and a color
  // book's color is ByBlock, the book color being an object of its own.
  if (key === 'transparency' && dwg.color.value === 0) return 'acadsharp dwg: ByBlock is opaque';
  if (key === 'color' && dwg.color.value === 0 && dxf.color.isTrueColor) return 'acadsharp dwg: book color';
  // What AutoCAD's DXF leaves out where it is the default, which reads as ACadSharp's own default.
  if (key === 'lineSpacingStyle' && type.startsWith('Dimension')) return 'dxf: no 72';
  if (member === 'Leader.arrowHeadEnabled') return 'dxf: no 71';
  if (member === 'Tolerance.direction') return 'dxf: no 11';
  // What the DXF and the DWG hold otherwise.
  // - A disabled gradient's colors and name: the DXF keeps them in the extended data only.
  if (member === 'Hatch.gradientColor') return 'format: gradient';
  // - A leader's hook line end is a vertex in the DXF; from R2010 the DWG has no text size.
  if (member === 'Leader.vertices' || member === 'Leader.textHeight' || member === 'Leader.textWidth') return 'format: leader';
  // - The height of an MTEXT's column.
  if (member === 'MText.columnData') return 'format: column height';
  // - The ACIS data: the DXF's SAT text has LF line ends and no save date, and from R2013 none (ACDSDATA); the DWG's has
  //   CRLF and the date, from R2010 in SAB. The DWG's point has no DXF group.
  if ((type === 'Region' || type === 'Solid3D') && (key === 'acisData' || key === 'point')) return 'format: acis';
  // - A spline defined by fit points: the DWG keeps the fit data only, the DXF the control points and knots too; the
  //   DWG has no planar flag (8) and its own parametrization.
  const splineFormat = ['controlPoints', 'controlPointTolerance', 'endTangent', 'fitPoints', 'flags', 'flags1',
    'knotParametrization', 'knots', 'knotTolerance', 'startTangent'];
  if (type === 'Spline' && splineFormat.includes(key)) return 'format: spline';
  // - A table's break data and value flags, which a DWG from R2010 keeps otherwise.
  if (member === 'TableEntity.breakRowRanges' || member === 'TableEntity.valueFlag' || member === 'TableEntity.overrideFlag') {
    return 'format: table';
  }
  // - A wipeout's clip boundary: the DXF repeats the first vertex at the end.
  if (member === 'Wipeout.clipBoundaryVertices') return 'format: wipeout';
  return null;
}

describe('DXF entities (dxfentityreader.pg, TypeScript build)', () => {
  // The samples' twins: AutoCAD saved each drawing as DWG and as ASCII DXF of the same version.
  const samples = process.env['MERCATOR_S4_SAMPLES'];
  const twins = ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'];

  it.skipIf(!samples)('reads every entity as the DWG twin holds it', () => {
    const mismatches: string[] = [];
    const known = new Map<string, number>();
    let compared = 0;
    for (const twin of twins) {
      const dxf = entities(readDxf(readFileSync(join(samples!, `sample_${twin}_ascii.dxf`))).document);
      const dwg = entities(readDwg(readFileSync(join(samples!, `sample_${twin}.dwg`))).document);
      // AutoCAD's separate saves renumbered an MTEXT and two INSERTs: they pair in order. The DWG's two SEQENDs of the
      // inserts with attributes are not the inserts' in the DXF (see Insert.seqend).
      const onlyDxf = [...dxf.keys()].filter(h => !dwg.has(h)).sort((x, y) => x - y);
      const onlyDwg = [...dwg.keys()].filter(h => !dxf.has(h)).sort((x, y) => x - y);
      const seqends = onlyDwg.filter(h => dwg.get(h).constructor.name === 'Seqend');
      const renumbered = onlyDwg.filter(h => !seqends.includes(h));
      expect(seqends.length, twin).toBe(2);
      expect(onlyDxf.map(h => dxf.get(h).constructor.name), twin).toEqual(['MText', 'Insert', 'Insert']);
      expect(renumbered.map(h => dwg.get(h).constructor.name), twin).toEqual(['MText', 'Insert', 'Insert']);
      const pairs: [any, any][] = [...dxf].filter(([h]) => dwg.has(h)).map(([h, e]) => [e, dwg.get(h)]);
      onlyDxf.forEach((h, i) => pairs.push([dxf.get(h), dwg.get(renumbered[i])]));
      for (const [ea, eb] of pairs) {
        const type = ea.constructor.name;
        if (type !== eb.constructor.name) {
          mismatches.push(`${twin} ${ea.handle}: dxf ${type} dwg ${eb.constructor.name}`);
          continue;
        }
        compared++;
        const fa = fields(ea) as Record<string, unknown>;
        const fb = fields(eb) as Record<string, unknown>;
        for (const key of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
          const va = JSON.stringify(fa[key]);
          const vb = JSON.stringify(fb[key]);
          if (va === vb) continue;
          const reason = knownDifference(type, key, ea, eb);
          if (reason !== null) {
            known.set(reason, (known.get(reason) ?? 0) + 1);
            continue;
          }
          mismatches.push(`${twin} ${type} ${ea.handle}.${key}: dxf ${va?.slice(0, 200)} dwg ${vb?.slice(0, 200)}`);
        }
      }
    }
    expect(mismatches).toEqual([]);
    expect(compared).toBe(6 * 359);
    // The known differences, member by member over the six twins; a change here is a change in the reader.
    expect(Object.fromEntries([...known].sort())).toEqual({
      'acadsharp dwg: ByBlock is opaque': 50,
      'acadsharp dwg: book color': 5,
      'acadsharp: Hatch.pixelSize': 18,
      'acadsharp: Hatch.seedPoints': 48,
      'acadsharp: Hatch.style': 48,
      'acadsharp: attribute 280': 72,
      'acadsharp: background transparency': 10,
      'acadsharp: caret escapes': 12,
      'acadsharp: insert seqend': 12,
      'acadsharp: multileader line color': 90,
      'acadsharp: shape name': 12,
      'dxf: no 11': 18,
      'dxf: no 71': 6,
      'dxf: no 72': 66,
      'format: acis': 30,
      'format: column height': 4,
      'format: gradient': 40,
      'format: leader': 12,
      'format: spline': 40,
      'format: table': 18,
      'format: wipeout': 6,
      'objects unread': 126,
    });
  });

  // R12 has no DWG twin here (ACadSharp reads no DWG before R13): every entity of the file is counted where ACadSharp
  // puts it.
  it.skipIf(!samples)('reads the R12 entities where ACadSharp does', () => {
    const { document, notifications } = readDxf(readFileSync(join(samples!, 'sample_AC1009_ascii.dxf')));
    const counts: Record<string, number> = {};
    let vertices = 0;
    for (const record of (document as any).blockRecords.entries()) {
      for (const entity of record.entities) {
        const key = `${record.name === '*Model_Space' ? 'model' : 'blocks'} ${entity.constructor.name}`;
        counts[key] = (counts[key] ?? 0) + 1;
        if (entity.constructor.name === 'Polyline2D') vertices += entity.vertices.length;
      }
    }
    expect(counts).toEqual({
      'blocks Arc': 2,
      'blocks AttributeDefinition': 5,
      'blocks Circle': 5,
      'blocks Insert': 38,
      'blocks Line': 1296,
      'blocks Point': 34,
      // Every POLYLINE is 2D before R13: the legacy reader takes no subclass.
      'blocks Polyline2D': 286,
      'blocks Solid': 344,
      'blocks TextEntity': 227,
      'model Arc': 1,
      // An R12 entity names no owner (330), so an insert's ATTRIBs and SEQEND are model space's.
      'model AttributeEntity': 4,
      'model Circle': 8,
      // 11 DIMENSIONs: before R13 the class is the whole flags value's, and 131 (a diameter with its text moved)
      // names none, so that one is dropped.
      'model DimensionAligned': 2,
      'model DimensionAngular2Line': 1,
      'model DimensionAngular3Pt': 1,
      'model DimensionLinear': 3,
      'model DimensionOrdinate': 2,
      'model DimensionRadius': 1,
      'model Face3D': 1,
      'model Insert': 45,
      'model Line': 28,
      'model Point': 6,
      'model Polyline2D': 26,
      'model Seqend': 2,
      'model Shape': 1,
      'model Solid': 1,
      'model TextEntity': 29,
      'model Viewport': 2,
    });
    // The 490 VERTEXs of the ENTITIES section and the 600 of the BLOCKS section.
    expect(vertices).toBe(1090);
    expect(notifications.filter(n => n.message === '[DIMENSION] No subtype found, object discarded.').length).toBe(1);
    // Before R13 a group goes to the object's own subclass: an arc's center (AcDbCircle's) is not read, as in
    // ACadSharp.
    expect(notifications.filter(n => /^\[AcDbArc\] Unhandled dxf code [123]0 /.test(n.message)).length).toBe(9);
  });
});
