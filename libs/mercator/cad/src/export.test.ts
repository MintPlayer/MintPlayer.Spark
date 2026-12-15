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
  AttributeEntity,
  CadDictionary,
  Line,
  SortEntitiesTable,
  Sorter,
  XYZ,
  sortEntitiesTableEntryName,
  type Entity,
  Insert,
  PaperMargin,
  PlotRotation,
  XY,
  addPaperLayout,
  addViewport,
  numberedObject,
  partHandles,
  readDwg,
  readPythagorasDrawing,
  readDxf,
  toRecords,
  travelsWith,
  writeDwg,
  writeDxf,
} from './index';
import { addDrawOrder } from './testing/draworder';
import { drawingBytes, objectStream, point, settingsStream } from './pythagoras/pyt-synthetic';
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

// A DXF in parts names a next free handle `partHandles` higher than the whole one: the one difference in its bytes.
const setAside = (document: CadDocument): CadDocument => {
  document.header.handleSeed += partHandles;
  return document;
};

describe('a drawing with objects that have no handle (#802, F1)', () => {
  // What Mercator stored of a `.pyt` before its blocks' BLOCK and ENDBLK were numbered, with a COMMENT attribute, which a
  // command makes without a handle; and a SEQEND for neither point.
  const stored = (): CadDocument => {
    const template = readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
    const bytes = drawingBytes([settingsStream(['Alpha'], 0), objectStream(1, [point(1, 10, 20, 7.5, 0, { number: '12', code: 'tp' }), point(2, 30, 40, 8, 1)])]);
    const { document } = readPythagorasDrawing(bytes, { document: template });
    for (const block of document.blockRecords.entries()) {
      if (isLayout(block.name)) continue;
      block.blockEntity.handle = 0;
      block.blockEnd.handle = 0;
    }
    const insert = document.modelSpace()!.entities.find((e): e is Insert => e instanceof Insert)!;
    const comment = new AttributeEntity();
    comment.tagName = 'COMMENT';
    comment.value = 'hoek';
    comment.layer = insert.layer;
    comment.owner = insert.owner;
    insert.attributes.push(comment);
    return document;
  };
  const written = async (format: 'dxf' | 'dwg'): Promise<Uint8Array> => {
    const out = collect();
    await exportDrawing(split(stored(), 1).source, { format, version: ACadVersion.AC1032 }, out.sink);
    return out.bytes();
  };

  it('gives each a handle of its own in a DXF written in parts, under the next free one the header names', async () => {
    const lines = new TextDecoder().decode(await written('dxf')).split(/\r?\n/);
    const handles: number[] = [];
    let type = '';
    let seed = 0;
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const code = Number(lines[i]);
      const value = lines[i + 1].trim();
      if (code === 9) type = value;
      else if (code === 0) type = value;
      else if (code === 5 && type === '$HANDSEED') seed = parseInt(value, 16);
      else if ((code === 5 && type !== 'DIMSTYLE' && type !== 'SORTENTSTABLE') || (code === 105 && type === 'DIMSTYLE')) handles.push(parseInt(value, 16));
    }
    expect(handles.length).toBeGreaterThan(50);
    expect(handles).not.toContain(0);
    expect(new Set(handles).size).toBe(handles.length);
    expect(seed).toBeGreaterThan(Math.max(...handles));
  });

  it('gives each a handle of its own in a DWG, with the SEQENDs the points lack', async () => {
    const { document } = readDwg(await written('dwg'));
    const inserts = document.modelSpace()!.entities.filter((e): e is Insert => e instanceof Insert);
    expect(inserts.map((i) => i.attributes.map((a) => a.tagName))).toEqual([['Pointnumber', 'Comment', 'Z', 'COMMENT'], ['Pointnumber', 'Z']]);
    const handles = [
      ...document.blockRecords.entries().flatMap((b) => [b.handle, b.blockEntity.handle, b.blockEnd.handle, ...b.entities.map((e) => e.handle)]),
      ...inserts.flatMap((i) => [...i.attributes.map((a) => a.handle), i.seqend!.handle]),
    ];
    expect(handles).not.toContain(0);
    expect(new Set(handles).size).toBe(handles.length);
    expect(document.header.handleSeed).toBeGreaterThan(Math.max(...handles));
  });
});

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
    const expected = writeDxf(setAside(fromRecords({ schema: parts.source.head.schema, document: parts.source.head.document, records: all })), false, mercatorDxfConfiguration()).data;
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
    const expected = writeDxf(setAside(fromRecords({ schema: parts.source.head.schema, document: parts.source.head.document, records: all })), true, mercatorDxfConfiguration()).data;
    expect(same(out.bytes(), expected)).toBeNull();
    const back = readDxf(out.bytes()).document;
    expect(back.modelSpace()!.entities.length).toBe(document.modelSpace()!.entities.length);
  });

  // A reader takes the VIEWPORT with id 1 (group 69) for the paper. Written from cells, every viewport of a sheet had id 1, the views
  // too (annotation PRD D40, found by the E2E of D38).
  it('numbers the viewports of a sheet whose views are in other cells than its paper', async () => {
    const document = readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
    const layout = addPaperLayout(document, 'Invented Sheet', 'ISO_A3_(420.00_x_297.00_MM)', 420, 297, PlotRotation.NoRotation, new PaperMargin(), 1, 1, '')!;
    addViewport(document, layout, new XY(100, 100), 80, 60, new XY(0, 0), 50);
    addViewport(document, layout, new XY(300, 100), 80, 60, new XY(500, 0), 50);
    for (const entity of layout.associatedBlock!.entities) if (entity.handle === 0) numberedObject(document, entity);
    const parts = split(document, 1);
    expect(parts.source.layouts.get(layout.associatedBlock!.handle.toString(16).toUpperCase())).toHaveLength(3);
    const out = collect();
    await exportDrawing(parts.source, { format: 'dxf', version: null }, out.sink);
    // The ids as the file writes them (a read gives each viewport its place again, whatever group 69 says).
    const sheet = layout.associatedBlock!.handle.toString(16).toUpperCase();
    const lines = new TextDecoder().decode(out.bytes()).split(/\r?\n/);
    const viewports: { owner: string; id: number }[] = [];
    let current: { owner: string; id: number } | null = null;
    let inGroup = false;
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const [code, value] = [lines[i].trim(), lines[i + 1].trim()];
      if (code === '0') {
        current = value === 'VIEWPORT' ? { owner: '', id: 0 } : null;
        if (current !== null) viewports.push(current);
      } else if (code === '102') inGroup = value.startsWith('{');
      else if (current !== null && !inGroup && code === '330' && current.owner === '') current.owner = value;
      else if (current !== null && code === '69') current.id = Number(value);
    }
    expect(viewports.filter((v) => v.owner === sheet).map((v) => v.id)).toEqual([1, 2, 3]);
    const all = new Map(parts.source.head.records);
    for (const [key, record] of parts.source.blocks) all.set(key, record);
    for (const names of parts.source.layouts.values()) for (const name of names) for (const [key, record] of await parts.source.cell(name)) all.set(key, record);
    const expected = writeDxf(setAside(fromRecords({ schema: parts.source.head.schema, document: parts.source.head.document, records: all })), false, mercatorDxfConfiguration()).data;
    expect(same(out.bytes(), expected)).toBeNull();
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
    const expected = writeDxf(setAside(fromRecords({ schema: parts.source.head.schema, document: parts.source.head.document, records: all })), false, mercatorDxfConfiguration()).data;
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

// DRAWORDER in the editor can leave a sort handle of 0 or a tie. A file gets neither: there such a table is a permutation of the handles of
// the block's entities (annotation PRD D13).
describe('a draw order written to a file', () => {
  type Move = 'front' | 'back' | 'above' | 'under';

  // The rule the plot draws by (render/draw-order.ts): the first sorter's sort handle, else the entity's handle; ties by place.
  const orderOf = (block: BlockRecord): number[] => {
    const own = block.xDictionary?.get(sortEntitiesTableEntryName);
    const keys = new Map<number, number>();
    if (own instanceof SortEntitiesTable) for (const sorter of own.sorters) if ((sorter.entity?.handle ?? 0) !== 0 && !keys.has(sorter.entity.handle)) keys.set(sorter.entity.handle, sorter.sortHandle);
    return block.entities
      .map((entity, place) => ({ handle: entity.handle, place, key: keys.get(entity.handle) ?? entity.handle }))
      .sort((a, b) => a.key - b.key || a.place - b.place)
      .map((item) => item.handle);
  };

  // Eight lines in model space, with a table that draws them back to front (sort handles are their own handles, reversed) or none.
  const made = (withTable: boolean, move: Move): CadDocument => {
    const document = readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
    const model = document.modelSpace()!;
    const lines: Entity[] = [];
    for (let i = 0; i < 8; i++) {
      const line = new Line();
      line.startPoint = new XYZ(i, 0, 0);
      line.endPoint = new XYZ(i, 5, 0);
      line.handle = document.header.handleSeed++;
      line.layer = document.layer('0');
      line.owner = model;
      model.entities.push(line);
      lines.push(line);
    }
    let table: SortEntitiesTable | null = null;
    if (withTable) {
      const dictionary = model.xDictionary ?? new CadDictionary();
      if (model.xDictionary === null) {
        dictionary.handle = document.header.handleSeed++;
        dictionary.owner = model;
        model.xDictionary = dictionary;
      }
      table = new SortEntitiesTable();
      table.handle = document.header.handleSeed++;
      table.blockOwner = model;
      dictionary.add(sortEntitiesTableEntryName, table);
      const handles = lines.map((line) => line.handle);
      lines.forEach((line, i) => table!.add(line, handles[handles.length - 1 - i]));
    }
    // DRAWORDER of the fourth line: what the editor writes (places move, and a block with a table gets the sorter).
    const moving = lines[3];
    const reference = lines[5];
    const keyOf = (entity: Entity): number => table?.sorters.find((sorter) => sorter.entity === entity)?.sortHandle ?? entity.handle;
    model.entities = model.entities.filter((entity) => entity !== moving);
    const at = move === 'front' ? model.entities.length : move === 'back' ? 0 : model.entities.indexOf(reference) + (move === 'above' ? 1 : 0);
    const key = move === 'front' ? document.header.handleSeed++ : move === 'back' ? 0 : keyOf(reference);
    model.entities.splice(at, 0, moving);
    if (table !== null) table.sorters = [...table.sorters.filter((sorter) => sorter.entity !== moving), new Sorter(moving, key)];
    return document;
  };

  const written = async (document: CadDocument, format: 'dxf' | 'dwg', version: number): Promise<CadDocument> => {
    const out = collect();
    await exportDrawing(split(document, 3).source, { format, version }, out.sink);
    return format === 'dxf' ? readDxf(out.bytes()).document : readDwg(out.bytes()).document;
  };

  for (const withTable of [true, false]) {
    for (const move of ['front', 'back', 'above', 'under'] as Move[]) {
      for (const [format, version] of [['dxf', ACadVersion.AC1032], ['dwg', ACadVersion.AC1015], ['dwg', ACadVersion.AC1032]] as ['dxf' | 'dwg', number][]) {
        it(`keeps the order of a DRAWORDER to the ${move}, ${withTable ? 'with' : 'without'} a table, in a ${format} of ${version}`, async () => {
          const document = made(withTable, move);
          const expected = orderOf(document.modelSpace()!);
          const back = (await written(document, format, version)).modelSpace()!;
          expect(orderOf(back)).toEqual(expected);
          const table = back.xDictionary?.get(sortEntitiesTableEntryName);
          if (withTable) {
            expect(table).toBeInstanceOf(SortEntitiesTable);
            const sortHandles = (table as SortEntitiesTable).sorters.map((sorter) => sorter.sortHandle);
            expect(sortHandles).not.toContain(0);
            expect(new Set(sortHandles).size).toBe(sortHandles.length);
            // To the front takes a fresh handle: no zero and no tie, so that table stays as the editor made it.
            const own = back.entities.map((entity) => entity.handle);
            if (move === 'front') expect(sortHandles.filter((handle) => !own.includes(handle))).toHaveLength(1);
            else expect([...sortHandles].sort((a, b) => a - b)).toEqual(own.sort((a, b) => a - b));
          }
        });
      }
    }
  }

  it('leaves a table that is already a permutation of the handles as it came', async () => {
    const document = made(true, 'back');
    const first = await written(document, 'dxf', ACadVersion.AC1032);
    const again = await written(first, 'dxf', ACadVersion.AC1032);
    const sorters = (d: CadDocument) => (d.modelSpace()!.xDictionary!.get(sortEntitiesTableEntryName) as SortEntitiesTable).sorters.map((sorter) => [sorter.entity.handle, sorter.sortHandle]);
    expect(sorters(again)).toEqual(sorters(first));
  });
});
