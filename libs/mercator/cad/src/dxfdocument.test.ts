import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDwg, readDxf } from './index';

// The whole document, DXF against its DWG twin (plan step 4): what dxftables, dxfentities and dxfobjects leave.
// - The header, every member.
// - Every object the document reaches through any member: each is one a twin test compares (a table entry, a block
//   record's entity and what it owns, an object of the root dictionary's or an extension dictionary's tree), or one an
//   owner embeds (a table's content, a multileader's context data, an image's reactor, a block record's BLOCK and
//   ENDBLK, an R2018 attribute's multiline text), which is compared here.

const samples = process.env['MERCATOR_S4_SAMPLES'];
const twins = ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'];

function read(twin: string) {
  return {
    dxf: readDxf(readFileSync(join(samples!, `sample_${twin}_ascii.dxf`))).document as any,
    dwg: readDwg(readFileSync(join(samples!, `sample_${twin}.dwg`))).document as any,
  };
}

const isCadObject = (v: any) => v && typeof v === 'object' && typeof v.handle === 'number' && typeof v.objectName === 'function';

// A value as compared: a number to 1e-9, a referenced object (handle not 0) by its name.
function shown(v: any): unknown {
  if (typeof v === 'number') return Math.round(v * 1e9) / 1e9;
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Uint8Array) return `bytes(${Buffer.from(v).toString('hex')})`;
  if (isCadObject(v) && v.handle !== 0) return `@${v.name ?? v.constructor.name}`;
  if (v && typeof v === 'object') return `{${v.constructor.name}}`;
  return v;
}

// Each leaf where two values differ, as [path, dxf, dwg]; an embedded object (handle 0) is descended into.
function leafDifferences(a: any, b: any, path: string, out: [string, unknown, unknown][]) {
  const leaf = (v: any) =>
    v === null || v === undefined || typeof v !== 'object' || v instanceof Uint8Array || (isCadObject(v) && v.handle !== 0);
  if (leaf(a) || leaf(b) || a.constructor.name !== b.constructor.name) {
    const x = shown(a);
    const y = shown(b);
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push([path, x, y]);
    return;
  }
  if (a instanceof Map) {
    for (const k of new Set([...a.keys(), ...b.keys()])) leafDifferences(a.get(k), b.get(k), `${path}[${String(k)}]`, out);
    return;
  }
  if (Array.isArray(a) || typeof a[Symbol.iterator] === 'function') {
    const xa = [...a];
    const xb = [...b];
    if (xa.length !== xb.length) out.push([`${path}.length`, xa.length, xb.length]);
    for (let i = 0; i < Math.min(xa.length, xb.length); i++) leafDifferences(xa[i], xb[i], `${path}[]`, out);
    return;
  }
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (['owner', 'document', 'reactors', 'xDictionary', 'extendedData', 'handle'].includes(key)) continue;
    leafDifferences(a[key], b[key], `${path}.${key}`, out);
  }
}

// The handles the twin tests compare: dxftables' entries, dxfentities' entities with their attributes, vertices,
// faces and SEQEND, and dxfobjects' dictionary trees (the root's, and every table's, entry's, entity's and
// attribute's extension dictionary).
function compared(document: any): Set<number> {
  const result = new Set<number>();
  const dictionaryTree = (o: any) => {
    if (!o || result.has(o.handle)) return;
    result.add(o.handle);
    dictionaryTree(o.xDictionary);
    if (typeof o.entries === 'function' && typeof o.entryNames === 'function') for (const e of o.entries()) dictionaryTree(e);
  };
  const tables = ['appIds', 'blockRecords', 'dimensionStyles', 'layers', 'lineTypes', 'textStyles', 'ucss', 'views', 'vports'];
  for (const table of tables) {
    result.add(document[table].handle);
    dictionaryTree(document[table].xDictionary);
    for (const entry of document[table].entries()) {
      result.add(entry.handle);
      dictionaryTree(entry.xDictionary);
    }
  }
  for (const record of document.blockRecords.entries()) {
    for (const entity of record.entities) {
      result.add(entity.handle);
      dictionaryTree(entity.xDictionary);
      for (const key of ['attributes', 'vertices', 'faces']) {
        for (const v of Array.isArray(entity[key]) ? entity[key] : []) {
          if (!isCadObject(v)) continue;
          result.add(v.handle);
          dictionaryTree(v.xDictionary);
        }
      }
      if (entity.seqend) result.add(entity.seqend.handle);
    }
  }
  dictionaryTree(document.rootDictionary);
  return result;
}

// Every object the document reaches that the twin tests do not compare, by the member of the compared object it is
// first reached through (breadth first, from the document's members in order).
function embedded(document: any): Map<string, number> {
  const known = compared(document);
  const roots = new Map<string, number>();
  const seen = new Set<any>();
  const queue: [any, string][] = [[document, 'CadDocument']];
  for (let at = 0; at < queue.length; at++) {
    const [value, root] = queue[at];
    if (value === null || typeof value !== 'object' || seen.has(value) || value instanceof Uint8Array) continue;
    seen.add(value);
    const isKnown = isCadObject(value) && known.has(value.handle) && value.handle !== 0;
    if (isCadObject(value) && !isKnown) roots.set(root, (roots.get(root) ?? 0) + 1);
    const next = (key: string) => (isKnown || value === document ? `${value.constructor.name}.${key}` : root);
    if (value instanceof Map) {
      for (const v of value.values()) queue.push([v, root]);
      continue;
    }
    if (Array.isArray(value)) {
      for (const v of value) queue.push([v, root]);
      continue;
    }
    if (typeof value[Symbol.iterator] === 'function') for (const v of value) queue.push([v, root]);
    for (const key of Object.keys(value)) queue.push([value[key], next(key)]);
  }
  return roots;
}

// The DXF's and the DWG's entities in pairs: by handle, and the MTEXT and two INSERTs AutoCAD's separate saves
// renumbered in order (as dxfentities.test.ts pairs them).
function entityPairs(dxf: any, dwg: any): [any, any][] {
  const all = (document: any) => {
    const map = new Map<number, any>();
    for (const record of document.blockRecords.entries()) for (const e of record.entities) map.set(e.handle, e);
    return map;
  };
  const a = all(dxf);
  const b = all(dwg);
  const onlyDxf = [...a.keys()].filter(h => !b.has(h)).sort((x, y) => x - y);
  const renumbered = [...b.keys()].filter(h => !a.has(h)).sort((x, y) => x - y);
  const pairs: [any, any][] = [...a].filter(([h]) => b.has(h)).map(([h, e]) => [e, b.get(h)]);
  onlyDxf.forEach((h, i) => pairs.push([a.get(h), b.get(renumbered[i])]));
  return pairs;
}

// Why a header member differs between the DXF and the DWG; null when it should not.
function headerDifference(twin: string, key: string, dxf: any, dwg: any): string | null {
  const a = dxf[key];
  const b = dwg[key];
  const ms = (v: any) => (v.day ?? v.days) * 86400000 + v.milliseconds;
  // Each save's own: the handle seed, the version's GUID, and the update time and editing time (the DXF saved a
  // second after the DWG).
  if (key === 'handleSeed') return 'save: handle seed';
  if (key === 'versionGuid') return 'save: version guid';
  if (key === 'universalUpdateDateTime' && ms(a) > ms(b) && ms(a) - ms(b) <= 60000) return 'save: update time';
  if ((key === 'totalEditingTime' || key === 'userElapsedTimeSpan') && ms(a) > ms(b) && ms(a) - ms(b) <= 60000) {
    return 'save: editing time';
  }
  // The DWG keeps the dates in universal time only: its creation date is the DXF's universal one, and the DXF's local
  // update date is as far from its universal one as its creation dates are from each other (the zone it was saved in).
  if (key === 'createDateTime' && ms(b) === ms(dxf.universalCreateDateTime)) return 'dwg: universal time only';
  if (key === 'updateDateTime' && ms(b) === ms(dwg.universalUpdateDateTime)
    && ms(a) - ms(dxf.universalUpdateDateTime) === ms(dxf.createDateTime) - ms(dxf.universalCreateDateTime)) {
    return 'dwg: universal time only';
  }
  // What the files hold otherwise.
  // - The DXF header holds CECOLOR as an index only (62), the R2004+ DWG its true color.
  if (key === 'currentEntityColor' && !a.isTrueColor && b.isTrueColor) return 'format: header true color';
  // - $DIMBLK names the arrow; the DWG points at its block record, whose name has the underscore.
  if (key === 'dimensionBlockName' && b === `_${a}`) return 'format: arrow name';
  // - Before R2010 the DXF's XCLIPFRAME is a 290 bool; the drawing's 2 (displayed, not plotted) reads as 0.
  if (key === 'externalReferenceClippingBoundaryType' && twin < 'AC1024' && a === 0 && b === 2) return 'format: xclipframe';
  // - The DWG has no $ACADMAINTVER: its file header's maintenance byte (15, 104, 0) is not the DXF's (20, 104, 329).
  if (key === 'maintenanceVersion' && b === 0) return 'dwg: no acadmaintver';
  return null;
}

// Why an embedded object's member differs; null when it should not.
function embeddedDifference(twin: string, path: string, dxf: any, dwg: any): string | null {
  // - Before R2010 the DXF names the dynamic block's record *U17 (dxftables.test.ts).
  if (twin < 'AC1024' && path === 'BlockRecord.begin.name' && dxf === '*U17' && dwg === 'my-dynamic-block') {
    return 'format: dynamic block name';
  }
  // - An R2000 DWG has no true colors: a multileader's background fill keeps the nearest index (200,200,200 as 9).
  if (twin === 'AC1015' && path === 'MultiLeader.contextData.backgroundFillColor.value' && typeof dwg === 'number'
    && dwg < 257 && dxf >= 0x40000000) {
    return 'format: r2000 true color';
  }
  // - Before R2007 a cell's override flags are a DXF 177 of their low 16 bits.
  if (twin < 'AC1021' && path.endsWith('.styleOverride.overrideFlags') && (dwg & 0xffff) === dxf) return 'format: r2004 cell flags';
  // - From R2018 the DWG gives a multiline attribute's MTEXT the ByLayer material by handle (flags 3), where the DXF
  //   leaves ByLayer out (links.pg keeps each as read, so the DWG writes back bit for bit).
  if (twin >= 'AC1032' && path.endsWith('.mText.material') && dxf === null && dwg === '@ByLayer') {
    return 'format: r2018 mtext ByLayer material';
  }
  return null;
}

// A table's round-trip TABLEGEOMETRY (from R2010; documentbuilder.pg, applyRoundTripTables), as a plain object.
function roundTripGeometry(table: any): any {
  const entries = table.xDictionary?.get('ACAD_XREC_ROUNDTRIP')?.entries ?? [];
  const geometry = entries.find((e: any) => e.code === 361)?.reference;
  return geometry ? { ...geometry } : undefined;
}

describe('DXF document (dxfreader.pg, TypeScript build)', () => {
  it.skipIf(!samples)('reads the header as the DWG twin holds it', () => {
    const mismatches: string[] = [];
    const known = new Map<string, number>();
    let compared = 0;
    for (const twin of twins) {
      const { dxf, dwg } = read(twin);
      const a = dxf.header;
      const b = dwg.header;
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        compared++;
        const out: [string, unknown, unknown][] = [];
        leafDifferences(a[key], b[key], key, out);
        if (out.length === 0) continue;
        const reason = headerDifference(twin, key, a, b);
        if (reason) known.set(reason, (known.get(reason) ?? 0) + 1);
        else mismatches.push(`${twin} ${key}: ${out.map(([p, x, y]) => `${p} dxf ${JSON.stringify(x)} dwg ${JSON.stringify(y)}`).join('; ')}`);
      }
    }
    expect(mismatches).toEqual([]);
    expect(compared).toBe(6 * 258);
    // The known differences over the six twins; a change here is a change in a reader.
    expect(Object.fromEntries([...known].sort())).toEqual({
      'dwg: no acadmaintver': 6,
      'dwg: universal time only': 12,
      'format: arrow name': 6,
      'format: header true color': 5,
      'format: xclipframe': 2,
      'save: editing time': 10,
      'save: handle seed': 6,
      'save: update time': 5,
      'save: version guid': 6,
    });
  });

  it.skipIf(!samples)('reaches no object the twin tests leave, but those embedded, and reads them as the DWG', () => {
    const mismatches: string[] = [];
    const known = new Map<string, number>();
    let comparedRoots = 0;
    for (const twin of twins) {
      const { dxf, dwg } = read(twin);
      // What each read reaches outside the twin tests: the same owners' members, and only these.
      const roots = (document: any) => [...embedded(document).keys()].sort();
      // An R2018 attribute's and attribute definition's multiline text too, and from R2010 a table's round-trip
      // TABLEGEOMETRY, which its round-trip record names (its TABLECONTENT is the table's content).
      // Since the unknown objects are kept (opaque.pg): the objects an unknown one names, and before R2010 the table's
      // TABLECONTENT, TABLEGEOMETRY and DATATABLE its round-trip record names, which read as unknown objects then.
      // From R2007, a 3D solid's history (links.pg), which only the solid leads to.
      const expected = [
        ...(twin === 'AC1032' ? ['AttributeDefinition.mText', 'AttributeEntity.mText'] : []),
        'BlockRecord.begin', 'BlockRecord.end', 'MultiLeader.contextData', 'RasterImage.reactor',
        ...(twin >= 'AC1021' ? ['Solid3D.history'] : []), 'TableEntity.content',
        'UnknownNonGraphicalObject.references', 'XRecord.entries',
      ];
      expect(roots(dxf), `${twin} dxf`).toEqual(expected);
      expect(roots(dwg), `${twin} dwg`).toEqual(expected);
      const differences = (owner: string, a: any, b: any) => {
        comparedRoots++;
        const out: [string, unknown, unknown][] = [];
        leafDifferences(a, b, owner, out);
        for (const [path, x, y] of out) {
          const reason = embeddedDifference(twin, path, x, y);
          if (reason) known.set(reason, (known.get(reason) ?? 0) + 1);
          else mismatches.push(`${twin} ${path}: dxf ${JSON.stringify(x)} dwg ${JSON.stringify(y)}`);
        }
      };
      for (const [ea, eb] of entityPairs(dxf, dwg)) {
        const type = ea.constructor.name;
        if (type === 'TableEntity') differences(`${type}.content`, ea.content, eb.content);
        if (type === 'TableEntity' && twin >= 'AC1024') {
          differences('XRecord.entries', roundTripGeometry(ea), roundTripGeometry(eb));
        }
        if (type === 'MultiLeader') differences(`${type}.contextData`, ea.contextData, eb.contextData);
        if (type === 'RasterImage') differences(`${type}.reactor`, { ...ea.reactor }, { ...eb.reactor });
        if (type === 'AttributeDefinition') differences(`${type}.mText`, ea.mText, eb.mText);
        if (type === 'Insert') {
          const tags = new Map<string, any>((eb.attributes ?? []).map((x: any) => [x.tagName, x]));
          for (const attribute of ea.attributes ?? []) {
            differences('AttributeEntity.mText', attribute.mText, tags.get(attribute.tagName)?.mText);
          }
        }
      }
      const records = new Map<string, any>(dwg.blockRecords.entries().map((r: any) => [r.name, r]));
      for (const record of dxf.blockRecords.entries()) {
        // Before R2010 the DXF names the dynamic block's record *U17 (dxftables.test.ts).
        const other = records.get(record.name) ?? records.get(record.name === '*U17' ? 'my-dynamic-block' : '');
        if (!other) continue;
        // A block's name is its record's (a getter); detachedName is only where it keeps one without a record.
        const block = (b: any) => ({ ...b, detachedName: undefined, name: b.name });
        differences('BlockRecord.begin', block(record.begin), block(other.begin));
        differences('BlockRecord.end', { ...record.end }, { ...other.end });
      }
    }
    expect(mismatches).toEqual([]);
    expect(comparedRoots).toBe(492);
    // The known differences, leaf by leaf over the six twins; a change here is a change in a reader.
    expect(Object.fromEntries([...known].sort())).toEqual({
      'format: dynamic block name': 3,
      'format: r2000 true color': 3,
      'format: r2004 cell flags': 54,
      'format: r2018 mtext ByLayer material': 2,
    });
  });
});
