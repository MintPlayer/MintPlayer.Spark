import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  CadDocument,
  Crc8,
  DwgBitReader,
  DwgDocumentBuilder,
  DwgFileReader,
  DwgObjectReader,
  DwgObjectWriter,
  DwgWriterConfiguration,
  MText,
  MultiLeader,
  UnknownEntity,
  UscIconType,
  Viewport,
  readDwg,
  vportActiveName,
} from './index';

const samples = process.env['MERCATOR_S4_SAMPLES'];
const twins = ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'];

// An unknown entity, which the object writer never writes.
const unwritten = (v: unknown) => v instanceof UnknownEntity;
// What goes with one: an object it owns and a sort table's entry for it.
const missed = (v: any) => unwritten(v) || unwritten(v?.owner) || unwritten(v?.entity);
const isCadObject = (v: any) => v && typeof v === 'object' && typeof v.handle === 'number'
  && typeof v.objectName === 'function';

// Where two documents differ, leaving out the entities the writer does not write and every reference to them.
function documentDifferences(a: any, b: any): string[] {
  const found: string[] = [];
  const seen = new Map<any, any>();
  const leaf = (v: any) => {
    if (typeof v === 'bigint') return v.toString();
    if (v instanceof Uint8Array) return Buffer.from(v).toString('hex');
    if (v && typeof v === 'object') return `${v.constructor.name}${isCadObject(v) ? `#${v.handle}` : ''}`;
    return v;
  };
  const walk = (x: any, y: any, path: string) => {
    if (found.length >= 50 || x === y || missed(x)) return;
    // A list of entities alone (a dimension style's reactors) is none.
    if (Array.isArray(x) && x.every(missed) && (y === null || y === undefined)) return;
    if (x === null || y === null || x === undefined || y === undefined || typeof x !== 'object' || typeof y !== 'object'
      || x instanceof Uint8Array || y instanceof Uint8Array) {
      const p = leaf(x);
      const q = leaf(y);
      const same = typeof p === 'number' && typeof q === 'number'
        ? Math.abs(p - q) <= 1e-12 * Math.max(1, Math.abs(p))
        : JSON.stringify(p) === JSON.stringify(q);
      if (!same) found.push(`${path}: ${JSON.stringify(p)} → ${JSON.stringify(q)}`);
      return;
    }
    if (x.constructor.name !== y.constructor.name) {
      found.push(`${path}: ${x.constructor.name} → ${y.constructor.name}`);
      return;
    }
    if (isCadObject(x) && x.handle !== y.handle) {
      found.push(`${path}.handle: ${x.handle} → ${y.handle}`);
      return;
    }
    if (seen.get(x) === y) return;
    seen.set(x, y);
    if (x instanceof Map) {
      for (const k of new Set([...x.keys(), ...y.keys()])) {
        if (!missed(x.get(k))) walk(x.get(k), y.get(k), `${path}[${String(k)}]`);
      }
      return;
    }
    if (Array.isArray(x)) {
      const kept = x.filter(v => !missed(v));
      if (kept.length !== y.length) found.push(`${path}.length: ${kept.length} → ${y.length}`);
      for (let i = 0; i < Math.min(kept.length, y.length); i++) walk(kept[i], y[i], `${path}[${i}]`);
      return;
    }
    for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (key !== 'document') walk(x[key], y[key], `${path}.${key}`);
    }
  };
  walk(a, b, 'document');
  return found;
}

// Every CAD object the document reaches, by handle.
function objectsByHandle(document: CadDocument): Map<number, any> {
  const index = new Map<number, any>();
  const seen = new Set<any>();
  const queue: any[] = [document];
  while (queue.length) {
    const v = queue.shift();
    if (!v || typeof v !== 'object' || seen.has(v) || v instanceof Uint8Array) continue;
    seen.add(v);
    if (isCadObject(v) && !index.has(v.handle)) index.set(v.handle, v);
    if (v instanceof Map) queue.push(...v.values());
    else if (Array.isArray(v)) queue.push(...v);
    else for (const k of Object.keys(v)) queue.push(v[k]);
  }
  return index;
}

type Parsed = { dataStart: number; handleStart: number; end: number; handles: number[] };

// An object of the stream: where its data and its handles start and end (in bits), and its handles, absolute.
function parse(version: ACadVersion, data: Uint8Array, offset: number, handle: number): Parsed {
  const r = DwgBitReader.create(version, data);
  r.position = offset;
  const size = r.readModularShort();
  const handleBits = version >= ACadVersion.AC1024 ? r.readModularChar() : 0;
  const dataStart = r.positionInBits();
  const end = dataStart + size * 8;
  r.readObjectType();
  const handleStart = version >= ACadVersion.AC1024 ? end - handleBits : dataStart + r.readRawLong();
  const handles: number[] = [];
  const h = DwgBitReader.create(version, data);
  h.setPositionInBits(handleStart);
  while (h.positionInBits() + 8 <= end) handles.push(h.handleReference(handle));
  return { dataStart, handleStart, end, handles };
}

// An object's data bits, without the data's size (an RL after the type before R2010), which any difference changes.
function dataBits(version: ACadVersion, data: Uint8Array, parsed: Parsed): string {
  let s = '';
  for (let i = parsed.dataStart; i < parsed.handleStart; i++) s += (data[i >> 3] >> (7 - (i & 7))) & 1;
  if (version >= ACadVersion.AC1024) return s;
  const typeBits = s.startsWith('01') ? 10 : s.startsWith('00') ? 18 : 2;
  return s.slice(0, typeBits) + s.slice(typeBits + 32);
}

function open(twin: string) {
  const file = new Uint8Array(readFileSync(join(samples!, `sample_${twin}.dwg`)));
  const { document, notifications } = readDwg(file);
  const reader = new DwgFileReader(file);
  const version = reader.fileHeader().version;
  const headerHandles = reader.readHeader(new CadDocument().header);
  return { document, notifications, reader, version, headerHandles };
}

function write(twin: ReturnType<typeof open>) {
  const notifications: any[] = [];
  const writer = new DwgObjectWriter(twin.document, twin.document.classes, twin.reader.encoding,
    twin.headerHandles.viewportEntityHeaderControlObject ?? 0, new DwgWriterConfiguration(), notifications);
  const bytes = writer.write();
  return { writer, bytes, notifications };
}

function readBack(twin: ReturnType<typeof open>, bytes: Uint8Array, map: Map<number, number>) {
  const copy = new CadDocument();
  copy.header = twin.document.header;
  copy.classes = twin.document.classes;
  const notifications: any[] = [];
  const builder = new DwgDocumentBuilder(copy, twin.headerHandles, notifications);
  new DwgObjectReader(twin.version, builder, DwgBitReader.create(twin.version, bytes, twin.reader.encoding),
    twin.headerHandles.handles(), new Map(map), twin.document.classes).read();
  builder.buildDocument();
  return { copy, notifications };
}

// The objects whose bits or handles differ from AutoCAD's in the twins, and why (Mercator PRD §5.6, "Batch W3" and
// "Batch W4").
function departures(twin: ReturnType<typeof open>, name: string): Map<number, string> {
  const version = Number(name.slice(2));
  const expected = new Map<number, string>();
  const add = (reason: string, handles: number[]) => {
    for (const handle of handles) expected.set(handle, expected.has(handle) ? `${expected.get(handle)}; ${reason}` : reason);
  };
  add('control objects: AutoCAD lists null entries, and the DIMSTYLE control the handles of its RC count', [1, 5, 6, 10]);
  add('a block header: AutoCAD lists inserts that no block holds', [2571]);
  add('dictionaries: entries of the types not written (materials, visual styles, section view styles, …)',
    [12, 114, 153, 424, 427, 2687, ...(version < 1024 ? [260] : [])]);
  add('extension dictionaries of entities: their DIMASSOC, ACDB_BLOCKREPRESENTATION_DATA and SPATIAL_FILTER entries,'
    + ' types not written', [1312, 1315, 2511, 2748, 2759, 3377]);
  if (version >= 1024) {
    add('extension dictionaries of annotative texts: their ACDB_TEXTOBJECTCONTEXTDATA_CLASS entry, a type not written',
      [965, 1882]);
  }
  if (version === 1015) add('the VX control: AutoCAD lists VP_ENT_HDR entries that no document keeps', [3653]);
  if (version >= 1018) {
    add('a layer: its color book names are not kept', [646]);
    add('a circle: its book color\'s DBCOLOR is not kept, so it is written as its true color', [2463]);
  }
  add('entities: their reactors to DIMASSOC objects, which the model does not keep', [1309, 1310, 1311, 1314, 2509, 2510]);
  const original = objectsByHandle(twin.document);
  add('MTEXT: its extents (from R2018 both pairs) are not kept and are written 0',
    // (An attribute's embedded MTEXT, handle 0, is part of the attribute.)
    [...original.values()].filter(v => v instanceof MText && v.handle !== 0 && !unwritten(v)).map(v => v.handle));
  if (version >= 1021) {
    add('entities with a material (347 in the DXF twins): the model keeps no materials', [664, 3584, 3585, 3586, 3587]);
  }
  if (version >= 1032) {
    add('multiline attributes: AutoCAD gives their MTEXT\'s line type and material as handles to the ByLayer entries,'
      + ' and the ATTRIB\'s MTEXT extents are not kept', [1942, 1949]);
  }
  add('MESH, WIPEOUT, IMAGE, PDFUNDERLAY, MULTILEADER and ACAD_TABLE: AutoCAD stores their graphics, which the model'
    + ' does not keep (before R2010 the rest is AutoCAD\'s, bit for bit)',
    [835, 896, 1101, 1320, 2246, 2613, 3335,
      ...[...original.values()].filter(v => v instanceof MultiLeader).map(v => v.handle)]);
  if (version >= 1024) {
    // The model keeps a table's round-trip content, which differs from the table's own in AutoCAD's: 528's cells merged
    // into (4, 0) keep an empty value there, and A35's cell (1, 4) of two blocks and a text is the anonymous block
    // AutoCAD makes of them (#733 item 5); written from the model's own, each is AutoCAD's bit for bit but for A35's
    // cell (1, 4).
    add('tables: their own content is the round-trip one (merged cells\' empty values, #733 item 5)', [1320, 2613]);
    const roundTrip = (original.get(2613) as any).xDictionary.get('ACAD_XREC_ROUNDTRIP');
    add('A35\'s TABLECONTENT: AutoCAD\'s cell (1, 4) sets its flag and names its anonymous block (#733 item 5)',
      [roundTrip.entries.find((e: any) => e.code === 360).value.handle]);
  }
  if (version === 1015) add('viewports: their VP_ENT_HDR, which no document keeps', [615, 619]);
  if (version >= 1021) {
    add('viewports: their visual style, which the model does not keep',
      [...original.values()].filter(v => v instanceof Viewport).map(v => v.handle));
    add('3D solids: their history, which the model does not keep', [3429, 3434]);
  }
  if (version >= 1021) {
    add('layers: their material is not written',
      [16, 629, 632, 633, 634, 635, 636, 637, 641, 642, 643, 644, 645, 646, 1234, 1235, 1889, 2293, 2548,
        ...(version === 1021 ? [3836, 3842] : [])]);
    add('a view and a viewport: their visual style is not written', [148, 770]);
  }
  if (version >= 1027) add('layouts and a view: their thumbnail in the data store is not kept', [34, 89, 94, 602, 770]);
  return expected;
}

describe('DWG object writer (objectwriter.pg, TypeScript build): the tables, objects and entities', () => {
  it('writes each twin\'s tables, objects and entities so that they read back the same', () => {
    if (!samples) return;
    for (const name of twins) {
      const twin = open(name);
      const { writer, bytes, notifications } = write(twin);
      expect(notifications.map(n => n.message), name).toEqual([]);

      const { copy, notifications: readNotes } = readBack(twin, bytes, writer.map);
      // What the reader misses are the entities, and what it missed in AutoCAD's own file.
      const original = objectsByHandle(twin.document);
      const before = new Set(twin.notifications.map(n => n.message));
      for (const n of readNotes) {
        if (before.has(n.message)) continue;
        const handles: number[] = (n.message.match(/\d+/g) ?? []).map(Number);
        expect(handles.some(h => missed(original.get(h))), `${name}: ${n.message}`).toBe(true);
      }
      // From R2013 the ACIS data are in the data storage section, not the objects (W2b writes it, W5 reads it back).
      const differences = documentDifferences(twin.document, copy)
        .filter(d => !(twin.version >= ACadVersion.AC1027 && /\.acisData: "[0-9a-f]+" → null$/.test(d)));
      expect(differences, name).toEqual([]);
    }
  });

  it('writes the objects as AutoCAD does in each twin, bit for bit and handle for handle, but for the departures', () => {
    if (!samples) return;
    for (const name of twins) {
      const twin = open(name);
      const { writer, bytes } = write(twin);
      const theirMap = twin.reader.readHandles();
      const theirs: Uint8Array = (twin.reader.objectsReader() as any).data;
      if (twin.version >= ACadVersion.AC1018) {
        expect(new DataView(bytes.buffer, bytes.byteOffset).getInt32(0, true), name).toBe(0x0dca);
      }
      const differing: number[] = [];
      for (const [handle, offset] of writer.map) {
        const ours = parse(twin.version, bytes, offset, handle);
        // Each object ends with its CRC over its sizes and its data.
        const end = ours.end >> 3;
        expect(Crc8.getCrcValue(0xc0c1, bytes, offset, end - offset), `${name} #${handle}`)
          .toBe(bytes[end] | (bytes[end + 1] << 8));
        const at = theirMap.get(handle);
        expect(at, `${name}: #${handle} is not AutoCAD's`).toBeDefined();
        const autocad = parse(twin.version, theirs, at!, handle);
        if (dataBits(twin.version, theirs, autocad) !== dataBits(twin.version, bytes, ours)
          || autocad.handles.join() !== ours.handles.join()) {
          differing.push(handle);
        }
      }
      expect(differing.sort((a, b) => a - b), name)
        .toEqual([...departures(twin, name).keys()].sort((a, b) => a - b));
      expect(writer.map.size - differing.length, name).toBeGreaterThan(500);
    }
  });

  it('writes a viewport\'s UCS icon so that each of its four values reads back', () => {
    if (!samples) return;
    for (const name of ['AC1015', 'AC1032']) {
      const twin = open(name);
      const active = twin.document.vports.get(vportActiveName)!;
      for (const icon of [UscIconType.Off, UscIconType.OnLower, UscIconType.OffOrigin, UscIconType.OnOrigin]) {
        active.ucsIconDisplay = icon;
        const { writer, bytes } = write(twin);
        const { copy } = readBack(twin, bytes, writer.map);
        expect(copy.vports.get(vportActiveName)!.ucsIconDisplay, `${name} ${icon}`).toBe(icon);
      }
    }
  });
});
