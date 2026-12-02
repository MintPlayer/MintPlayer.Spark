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
// object is compared by its name, through `named`, another entity by its class.
function fields(value: unknown, depth = 0, named: (name: string) => string = name => name): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number') return Math.round(value * 1e9) / 1e9;
  if (typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return bytes(value);
  if (Array.isArray(value)) return value.map(v => fields(v, depth + 1, named));
  const object = value as Record<string, unknown>;
  if (depth > 0 && 'handle' in object) {
    const name = object['name'];
    return typeof name === 'string' ? `@${named(name)}` : `#${object.constructor.name}`;
  }
  if (depth > 4) return '…';
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(object).sort()) {
    if (['owner', 'document', 'reactors', 'xDictionary', 'extendedData', 'handle'].includes(key)) continue;
    result[key] = fields(object[key], depth + 1, named);
  }
  return result;
}

// A name as an R12 DXF writes it: upper case, and a character R12 does not allow (a space, an @) an underscore.
function r12Name(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9_$-]/g, '_');
}

// Why an R12 entity's member differs from the R2000 DWG's; null when it should not. R12 has no group for any of these,
// and the member keeps its default.
function r12Difference(type: string, key: string, dxf: any, dwg: any): string | null {
  if (key === 'lineWeight') return 'r12: no 370';
  if (key === 'isInvisible') return 'r12: no 60';
  if (key === 'lineTypeScale') return 'r12: no 48';
  if (type.startsWith('Dimension')) {
    if (key === 'attachmentPoint') return 'r12: dimension, no 71';
    if (key === 'lineSpacingStyle') return 'r12: dimension, no 72';
    if (key === 'measurement') return 'r12: dimension, no 42';
    // The style is named in no group: sample_AC1009's header names CUSTOM_STYLE_LTYPES, the DWG ISO-25.
    if (key === 'style') return 'r12: dimension, no 3';
    // R13's flag 32: the block is this dimension's only.
    if (key === 'flags' && dxf.flags === (dwg.flags & ~32)) return 'r12: dimension, no flag 32';
  }
  if (type === 'Shape') return 'format: shape';
  if (type === 'Viewport') {
    // The MVIEW data has the bits R12 knows; R13 dropped fast zoom (128) and added the others.
    const r12Bits = 31 | 32 | 64 | 256 | 512 | 1024 | 2048 | 4096 | 8192;
    if (key === 'status' && (dxf.status & r12Bits) === (dwg.status & r12Bits)) return 'r12: viewport status';
    if (key === 'ucsPerViewport') return 'r12: viewport, no 71';
  }
  return null;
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

// SAB data from its asmheader record on, as hex; null for no data or SAT text.
function sabFromAsmHeader(data: Uint8Array | null): string | null {
  if (!data) return null;
  const bytes = Buffer.from(data);
  if (!bytes.subarray(0, 20).toString('latin1').includes('BinaryFile')) return null;
  const at = bytes.indexOf('asmheader');
  return at < 0 ? null : bytes.subarray(at).toString('hex');
}

// Why an entity's member differs between the DXF and the DWG twin; null when it should not.
function knownDifference(type: string, key: string, dxf: any, dwg: any): string | null {
  const member = `${type}.${key}`;
  // ACadSharp's own DXF and DWG defects are fixed in the readers (owner, 2026-12-01), each where its twin shows it.
  // What AutoCAD's DXF leaves out where it is the default, which reads as ACadSharp's own default.
  if (key === 'lineSpacingStyle' && type.startsWith('Dimension')) return 'dxf: no 72';
  if (member === 'Leader.arrowHeadEnabled') return 'dxf: no 71';
  if (member === 'Tolerance.direction') return 'dxf: no 11';
  // What the DXF and the DWG hold otherwise.
  // - A shape: the DXF names it (2), the DWG numbers it in its shape file and names the file. Which file holds the
  //   name, and its number there, only the shape files tell.
  if (member === 'Shape.shapeName' || member === 'Shape.shapeStyle' || member === 'Shape.shapeIndex') return 'format: shape';
  // - A disabled gradient's colors and name: the DXF keeps them in the extended data only.
  if (member === 'Hatch.gradientColor') return 'format: gradient';
  // - A leader's hook line end is a vertex in the DXF; from R2010 the DWG has no text size.
  if (member === 'Leader.vertices' || member === 'Leader.textHeight' || member === 'Leader.textWidth') return 'format: leader';
  // - The height of an MTEXT's column.
  if (member === 'MText.columnData') return 'format: column height';
  // - The ACIS data from R2013, which both keep in their data storage (ACDSDATA, AcDsPrototype_1b) as SAB: the header
  //   is each save's (its date; R2018's DXF keeps the region in R2013's ACIS format, its DWG in ASM's), and from the
  //   asmheader record on the bytes are the same.
  if (key === 'acisData' && sabFromAsmHeader(dxf.acisData) !== null
    && sabFromAsmHeader(dxf.acisData) === sabFromAsmHeader(dwg.acisData)) {
    return 'save: sab header';
  }
  // - The ACIS data before R2013: the DXF's SAT text has LF line ends and no save date; the DWG's has CRLF and the date,
  //   from R2010 in SAB. The DWG's point and isolines have no DXF group.
  const acisFormat = ['acisData', 'point', 'isolines'];
  if ((type === 'Region' || type === 'Solid3D') && acisFormat.includes(key)) return 'format: acis';
  // - A spline defined by fit points: the DWG keeps the fit data only, the DXF the control points and knots too; the
  //   DWG has no planar flag (8) and its own parametrization.
  const splineFormat = ['controlPoints', 'controlPointTolerance', 'endTangent', 'fitPoints', 'flags', 'flags1',
    'knotParametrization', 'knots', 'knotTolerance', 'startTangent'];
  if (type === 'Spline' && splineFormat.includes(key)) return 'format: spline';
  // - A table's break data, which a DWG from R2010 keeps otherwise; its value flag, which a DWG from R2010 does not
  //   hold; and that DWG's unknown BS after the content, which the DXF does not (22 in 528, 6 in A35).
  const tableFormat = ['TableEntity.breakRowRanges', 'TableEntity.valueFlag', 'TableEntity.unknownFlags'];
  if (tableFormat.includes(member)) return 'format: table';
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
      // AutoCAD's separate saves renumbered an MTEXT and two INSERTs: they pair in order.
      const onlyDxf = [...dxf.keys()].filter(h => !dwg.has(h)).sort((x, y) => x - y);
      const renumbered = [...dwg.keys()].filter(h => !dxf.has(h)).sort((x, y) => x - y);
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
    expect(compared).toBe(6 * 361);
    // The known differences, member by member over the six twins; a change here is a change in the reader.
    expect(Object.fromEntries([...known].sort())).toEqual({
      'dxf: no 11': 18,
      'dxf: no 71': 6,
      'dxf: no 72': 66,
      'format: acis': 48,
      'format: column height': 4,
      'format: gradient': 30,
      'format: leader': 12,
      'format: shape': 18,
      'format: spline': 40,
      'format: table': 18,
      'format: wipeout': 6,
      'save: sab header': 6,
    });
  });

  // R12 has no DWG twin (no DWG before R13 is read), but AutoCAD saved sample_AC1009 from the drawing of
  // sample_AC1015, and an entity R12 has keeps its handle: it is compared with the R2000 DWG's of the same handle.
  it.skipIf(!samples)('reads the R12 entities as the R2000 DWG holds them', () => {
    const { document, notifications } = readDxf(readFileSync(join(samples!, 'sample_AC1009_ascii.dxf')));
    const counts: Record<string, number> = {};
    for (const record of (document as any).blockRecords.entries()) {
      for (const entity of record.entities) {
        const key = `${record.name === '*Model_Space' ? 'model' : 'blocks'} ${entity.constructor.name}`;
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    expect(counts).toEqual({
      'blocks Arc': 2,
      'blocks AttributeDefinition': 5,
      'blocks Circle': 5,
      'blocks Insert': 38,
      'blocks Line': 1296,
      'blocks Point': 34,
      'blocks Polyline2D': 26,
      'blocks Polyline3D': 260,
      'blocks Solid': 344,
      'blocks TextEntity': 227,
      'model Arc': 1,
      'model Circle': 8,
      // The 11 DIMENSIONs, the diameter with its text moved (131) too.
      'model DimensionAligned': 2,
      'model DimensionAngular2Line': 1,
      'model DimensionAngular3Pt': 1,
      'model DimensionDiameter': 1,
      'model DimensionLinear': 3,
      'model DimensionOrdinate': 2,
      'model DimensionRadius': 1,
      'model Face3D': 1,
      // An insert's ATTRIBs and SEQEND are its own, not model space's.
      'model Insert': 45,
      'model Line': 28,
      'model Point': 6,
      'model PolyfaceMesh': 1,
      'model Polyline2D': 21,
      'model Polyline3D': 4,
      'model Shape': 1,
      'model Solid': 1,
      'model TextEntity': 29,
      'model Viewport': 2,
    });
    const dxf = entities(document);
    const dwg = entities(readDwg(readFileSync(join(samples!, 'sample_AC1015.dwg'))).document);
    // Every POLYLINE in the class its flags name, with its VERTEXs in theirs: the 490 of the ENTITIES section and 600 of
    // the BLOCKS (173 + 910 + 5 + 2). A SEQEND for each of the 312 polylines and the two inserts with attributes.
    const classes: Record<string, number> = {};
    for (const entity of dxf.values()) classes[entity.constructor.name] = (classes[entity.constructor.name] ?? 0) + 1;
    expect(classes).toEqual({
      Arc: 3,
      AttributeDefinition: 5,
      AttributeEntity: 4,
      Circle: 13,
      DimensionAligned: 2,
      DimensionAngular2Line: 1,
      DimensionAngular3Pt: 1,
      DimensionDiameter: 1,
      DimensionLinear: 3,
      DimensionOrdinate: 2,
      DimensionRadius: 1,
      Face3D: 1,
      Insert: 83,
      Line: 1324,
      Point: 40,
      PolyfaceMesh: 1,
      Polyline2D: 47,
      Polyline3D: 264,
      Seqend: 314,
      Shape: 1,
      Solid: 345,
      TextEntity: 256,
      Vertex2D: 173,
      Vertex3D: 910,
      VertexFaceMesh: 5,
      VertexFaceRecord: 2,
      Viewport: 2,
    });

    const mismatches: string[] = [];
    const known = new Map<string, number>();
    const tally = (reason: string) => known.set(reason, (known.get(reason) ?? 0) + 1);
    let compared = 0;
    for (const [handle, ea] of dxf) {
      const eb = dwg.get(handle);
      if (!eb) continue;
      const type = ea.constructor.name;
      if (type === 'Polyline2D' && eb.constructor.name === 'LwPolyline') {
        // R12 has no LWPOLYLINE: it is a 2D POLYLINE, vertex for vertex, whose default widths are the constant width.
        const vertex = (v: any, width = 0) => fields([v.location.x, v.location.y, v.bulge,
          v.startWidth || width, v.endWidth || width]);
        const va = JSON.stringify(ea.vertices.map((v: any) => vertex(v)));
        const vb = JSON.stringify(eb.vertices.map((v: any) => vertex(v, eb.constantWidth)));
        if (va !== vb) mismatches.push(`Polyline2D ${handle}.vertices: dxf ${va.slice(0, 200)} dwg ${vb.slice(0, 200)}`);
        tally('r12: LwPolyline as Polyline2D');
        continue;
      }
      if (type !== eb.constructor.name) {
        // What R12 has no entity for, which AutoCAD writes as another: an INSERT of an anonymous block, a LINE.
        tally(`r12: ${eb.constructor.name} as ${type}`);
        continue;
      }
      compared++;
      const fa = fields(ea, 0, r12Name) as Record<string, unknown>;
      const fb = fields(eb, 0, r12Name) as Record<string, unknown>;
      for (const key of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
        const va = JSON.stringify(fa[key]);
        const vb = JSON.stringify(fb[key]);
        if (va === vb) continue;
        const reason = r12Difference(type, key, ea, eb);
        if (reason !== null) {
          tally(reason);
          continue;
        }
        mismatches.push(`${type} ${handle}.${key}: dxf ${va?.slice(0, 200)} dwg ${vb?.slice(0, 200)}`);
      }
    }
    expect(mismatches).toEqual([]);
    expect(compared).toBe(224);
    expect(Object.fromEntries([...known].sort())).toEqual({
      'format: shape': 3,
      'r12: Ellipse as Polyline3D': 1,
      'r12: Hatch as Insert': 8,
      'r12: Leader as Insert': 1,
      'r12: LwPolyline as Polyline2D': 23,
      'r12: MLine as Insert': 3,
      'r12: MText as Insert': 32,
      'r12: Mesh as Insert': 2,
      'r12: MultiLeader as Insert': 15,
      'r12: Ray as Line': 1,
      'r12: Region as Insert': 1,
      'r12: Solid3D as Insert': 2,
      'r12: TableEntity as Insert': 2,
      'r12: XLine as Line': 1,
      'r12: dimension, no 3': 11,
      'r12: dimension, no 42': 11,
      'r12: dimension, no 71': 11,
      'r12: dimension, no 72': 11,
      'r12: dimension, no flag 32': 11,
      'r12: no 370': 75,
      'r12: no 48': 1,
      'r12: no 60': 2,
      'r12: viewport status': 2,
      'r12: viewport, no 71': 2,
    });
    // Nothing the reader does not place or find (no line type BYBLOCK, no arrow BOXBLANK, no dimension or arc group), but
    // what the file does not have and its own defects: R12 has no block record table and no root dictionary, the file no
    // UCS table; the shape files' text styles have no name; AutoCAD's R14 hatch data has a Y and Z (1021, 1031) after
    // a whole point.
    expect(notifications.filter(n => n.type !== 0).map(n => n.message.replace(/\d+/g, 'N'))
      .filter((m, i, all) => all.indexOf(m) === i)).toEqual([
      'Entry without a name found in STYLE at line N',
      'Block record [*Model_Space] not found at line N',
      'Block record [*Paper_Space] not found at line N',
      'Block record [_ARCHTICK] not found at line N',
      'Block record [*DN] not found at line N',
      'Block record [*TN] not found at line N',
      'Block record [MYBLOCK] not found at line N',
      'Block record [MY_BLOCK_VN] not found at line N',
      'Block record [MY_BLOCK] not found at line N',
      'Block record [*UN] not found at line N',
      'Block record [_CLOSEDBLANK] not found at line N',
      'Block record [_BOXBLANK] not found at line N',
      'Block record [*XN] not found at line N',
      'Unknown code for extended data: N',
      'Table UCS not found in the document',
      'Table BLOCK_RECORD not found in the document',
      'The root dictionary could not be found.',
    ]);
  });
});
