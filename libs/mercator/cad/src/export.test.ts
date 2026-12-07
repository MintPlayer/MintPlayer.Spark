import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  BlockRecord,
  CadDocument,
  CadRecords,
  ExportSource,
  RecordObject,
  exportDrawing,
  exportVersions,
  mercatorDxfConfiguration,
  fromRecords,
  readDwg,
  readDxf,
  toRecords,
  travelsWith,
  writeDwg,
  writeDxf,
} from './index';
import { addDrawOrder } from './testing/draworder';
import { unzip } from './testing/zip';

// §5.43: a drawing goes out as the file the whole document would write, but from the head, the block cells and the
// layouts' cells one at a time. The proof is the bytes: they must be those of writeDxf and writeDwg on the document the
// records hold, so nothing is lost or reordered by the parts.

const samples = () => [...unzip(readFileSync(join(__dirname, '..', 'conformance', 's4-samples.zip')))].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

const isLayout = (name: string) => /^\*(model|paper)_space/i.test(name);

// The records as the server holds them: the head, the block cells (one list) and each layout's entities in cells of
// `perCell` entities, contiguous by place, each cell with what travels with its entities.
function split(document: CadDocument, perCell: number): { source: ExportSource; cells: number } {
  const stored = toRecords(document);
  const records = new Map([...stored.records].map(([key, record]) => [key, JSON.parse(JSON.stringify(record)) as RecordObject]));
  const layouts = new Set(document.blockRecords.entries().filter((r: BlockRecord) => isLayout(r.name)).map((r: BlockRecord) => r.handle.toString(16).toUpperCase()));
  const head = new Map<string, RecordObject>();
  const blocks: [string, RecordObject][] = [];
  const byOwner = new Map<string, Map<number, [string, RecordObject][]>>();
  for (const [key, record] of records) {
    const entity = travelsWith(records, key);
    if (entity === null) {
      head.set(key, record);
      continue;
    }
    const owner = (records.get(entity)!['owner'] as { $h: string }).$h;
    if (!layouts.has(owner)) {
      blocks.push([key, record]);
      continue;
    }
    const place = Math.floor((records.get(entity)!['$k'] as number) / perCell);
    if (!byOwner.has(owner)) byOwner.set(owner, new Map());
    const places = byOwner.get(owner)!;
    if (!places.has(place)) places.set(place, []);
    places.get(place)!.push([key, record]);
  }
  const cells = new Map<string, [string, RecordObject][]>();
  const named = new Map<string, string[]>();
  for (const [owner, places] of byOwner) {
    named.set(owner, []);
    for (const place of [...places.keys()].sort((a, b) => a - b)) {
      const name = `${owner}:0:${place}:0`;
      named.get(owner)!.push(name);
      cells.set(name, places.get(place)!);
    }
  }
  const content: CadRecords = { schema: stored.schema, document: stored.document, records: head };
  return {
    source: {
      head: content,
      blocks,
      layouts: named,
      handleSeed: document.header.handleSeed,
      cell: async (name) => cells.get(name)!,
    },
    cells: cells.size,
  };
}

const collect = () => {
  const chunks: Uint8Array[] = [];
  return {
    chunks,
    sink: { write: (chunk: Uint8Array) => void chunks.push(chunk.slice()) },
    bytes: () => {
      const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const chunk of chunks) {
        all.set(chunk, at);
        at += chunk.length;
      }
      return all;
    },
  };
};

const same = (a: Uint8Array, b: Uint8Array): string | null => {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) if (a[i] !== b[i]) return `byte ${i} of ${a.length} / ${b.length}`;
  return a.length === b.length ? null : `lengths ${a.length} / ${b.length}`;
};

describe('exportDrawing', () => {
  const first = () => {
    // The first sample with a layout cell split in more than one cell, and blocks with entities.
    for (const [name, bytes] of samples()) {
      if (!name.toLowerCase().endsWith('.dxf')) continue;
      let document: CadDocument;
      try {
        document = readDxf(new Uint8Array(bytes)).document;
      } catch {
        continue;
      }
      const model = document.modelSpace();
      if (model !== null && model.entities.length >= 4) return { name, bytes: new Uint8Array(bytes) };
    }
    throw new Error('No S4 DXF with model space entities.');
  };

  it('writes the bytes writeDxf writes, ASCII, from cells', async () => {
    const { bytes } = first();
    const read = () => readDxf(bytes).document;
    const parts = split(read(), 2);
    expect(parts.cells).toBeGreaterThan(1);
    const out = collect();
    await exportDrawing(parts.source, { format: 'dxf', version: null }, out.sink);
    // The reference: every record loaded at once.
    const all = new Map(parts.source.head.records);
    for (const [key, record] of parts.source.blocks) all.set(key, record);
    for (const names of parts.source.layouts.values()) for (const name of names) for (const [key, record] of await parts.source.cell(name)) all.set(key, record);
    const expected = writeDxf(fromRecords({ schema: parts.source.head.schema, document: parts.source.head.document, records: all }), false, mercatorDxfConfiguration()).data;
    expect(same(out.bytes(), expected)).toBeNull();
    expect(out.chunks.length).toBeGreaterThan(2);
  });

  it('writes the bytes writeDxf writes, binary, and our reader reads the entities back', async () => {
    const { bytes } = first();
    const document = readDxf(bytes).document;
    const parts = split(document, 3);
    const out = collect();
    await exportDrawing(parts.source, { format: 'dxf-binary', version: null }, out.sink);
    const all = new Map(parts.source.head.records);
    for (const [key, record] of parts.source.blocks) all.set(key, record);
    for (const names of parts.source.layouts.values()) for (const name of names) for (const [key, record] of await parts.source.cell(name)) all.set(key, record);
    const expected = writeDxf(fromRecords({ schema: parts.source.head.schema, document: parts.source.head.document, records: all }), true, mercatorDxfConfiguration()).data;
    expect(same(out.bytes(), expected)).toBeNull();
    const back = readDxf(out.bytes()).document;
    expect(back.modelSpace()!.entities.length).toBe(document.modelSpace()!.entities.length);
  });

  it('keeps a draw order that spreads over cells', async () => {
    let drawn: CadDocument | null = null;
    for (const [name, bytes] of samples()) {
      if (!name.toLowerCase().endsWith('.dxf')) continue;
      const document = readDxf(new Uint8Array(bytes)).document;
      if (addDrawOrder(document, false) !== null) {
        drawn = document;
        break;
      }
    }
    expect(drawn).not.toBeNull();
    const parts = split(drawn!, 2);
    const out = collect();
    await exportDrawing(parts.source, { format: 'dxf', version: null }, out.sink);
    const all = new Map(parts.source.head.records);
    for (const [key, record] of parts.source.blocks) all.set(key, record);
    for (const names of parts.source.layouts.values()) for (const name of names) for (const [key, record] of await parts.source.cell(name)) all.set(key, record);
    const expected = writeDxf(fromRecords({ schema: parts.source.head.schema, document: parts.source.head.document, records: all }), false, mercatorDxfConfiguration()).data;
    expect(same(out.bytes(), expected)).toBeNull();
  });

  it('writes the bytes writeDwg writes', async () => {
    const { bytes } = first();
    const parts = split(readDxf(bytes).document, 2);
    const out = collect();
    await exportDrawing(parts.source, { format: 'dwg', version: ACadVersion.AC1032 }, out.sink);
    const all = new Map(parts.source.head.records);
    for (const [key, record] of parts.source.blocks) all.set(key, record);
    for (const names of parts.source.layouts.values()) for (const name of names) for (const [key, record] of await parts.source.cell(name)) all.set(key, record);
    const document = fromRecords({ schema: parts.source.head.schema, document: parts.source.head.document, records: all });
    document.header.version = ACadVersion.AC1032;
    expect(same(out.bytes(), writeDwg(document).data)).toBeNull();
    expect(readDwg(out.bytes()).document.modelSpace()!.entities.length).toBeGreaterThan(0);
  });

  it('takes the version asked for, and lists the ones each writer supports', async () => {
    const { bytes } = first();
    const parts = split(readDxf(bytes).document, 2);
    const out = collect();
    await exportDrawing(parts.source, { format: 'dxf', version: ACadVersion.AC1024 }, out.sink);
    expect(readDxf(out.bytes()).document.header.version).toBe(ACadVersion.AC1024);
    expect(exportVersions('dwg').map((v) => v.version)).not.toContain(ACadVersion.AC1021);
    expect(exportVersions('dxf').map((v) => v.version)).toContain(ACadVersion.AC1021);
  });

  it('reports progress per cell and stops when cancelled', async () => {
    const { bytes } = first();
    const parts = split(readDxf(bytes).document, 2);
    const seen: [number, number][] = [];
    const out = collect();
    await exportDrawing(parts.source, { format: 'dxf', version: null }, out.sink, { progress: (done, total) => seen.push([done, total]) });
    expect(seen.length).toBeGreaterThan(1);
    expect(seen[seen.length - 1][0]).toBe(seen[seen.length - 1][1]);

    const controller = new AbortController();
    let loaded = 0;
    const slow: ExportSource = {
      ...parts.source,
      cell: async (name) => {
        if (++loaded === 2) controller.abort();
        return parts.source.cell(name);
      },
    };
    const cancelled = collect();
    await expect(exportDrawing(slow, { format: 'dxf', version: null }, cancelled.sink, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(loaded).toBe(2);
  });
});
