/// <reference lib="webworker" />
import { textOptions } from '../viewer/fonts/drawing-fonts';
import {
  BlockRecord,
  CadDocument,
  type CadRecords,
  DrawingConversion,
  type EncodedRecords,
  Entity,
  ImportStream,
  Notification,
  NotificationType,
  PartEncoder,
  PartialDocument,
  type RecordObject,
  StreamedRestore,
  streamDwg,
  streamDxf,
  streamPyt,
  type ByteSource,
} from '@mintplayer/mercator-cad';
import {
  BlockBoxes,
  BoundsSink,
  DrawContext,
  ENTRY,
  ENTRY_LENGTH,
  ENTRY_OFFSET,
  ENTRY_OWNER,
  ENTRY_PRIMITIVES,
  EntryStats,
  PACKED_BLOCK_BYTES,
  ROOT,
  addBoxThrough,
  buildCells,
  cellKey,
  childNode,
  chunkHead,
  childOf,
  descend,
  importMeasure,
  packBlocks,
  type CellNode,
  type PendingBlock,
} from '@mintplayer/mercator-render';
import { applyBd72Grid, approximate, GEOMETRY_TOLERANCE, type Bd72Grid } from '@mintplayer/mercator-core';
import { staleLinkCount } from '@mintplayer/mercator-snap';
import { blockBoxesOf, entitiesOf, SystemMap, type ConvertJob } from './convert-records';
import type {
  ConversionReport,
  ImportManifest,
  ImportManifestCell,
  ImportManifestChunk,
  ImportManifestRaster,
  RasterLimits,
  RasterStats,
  StreamImportProgress,
  StreamImportRequest,
  StreamImportResponse,
} from './import.protocol';
import { importFormatOfHead, type ImportFormat } from './import.protocol';
import { newDrawingTemplate } from './new-drawing-template';
import { RasterPass } from './raster-pass';
import { StoredDrawing } from './stored-drawing';

// The streaming import (docs/mercator_PRD.md D33, S14). The file is read in slices; the head is built in memory, and
// each entity is encoded as the reader hands it on, into a spool in the browser's private file system (OPFS), with an
// index entry: its box, where its records lie, and its block record. The trees are built from the index: in memory up
// to a million entries, else split on disk first. Each cell's records are then read from the spool, gzip'd and written
// to the cells file. Memory follows neither the file's size nor its entities', except for the stubs' class table. The
// head's records are chunked as the server stores them, and a manifest tells the upload where each part lies (§5.14).
// The worker reports its progress as it goes (D34).

const WINDOW = 4 * 1024 * 1024;
const SPOOL_BUFFER = 4 * 1024 * 1024;
// 1M entries are 56 MB in memory.
const IN_MEMORY_ENTRIES = 1 << 20;
const CHUNK_ENTRIES = 16_384;
const REPORT_MS = 200;

/** Progress to the page (D34), at most every {@link REPORT_MS}; a phase's last report always goes. */
class Reporter {
  private last = 0;

  report(progress: StreamImportProgress['progress'], done: number, total: number | null, last = false, candidate?: number): void {
    const now = performance.now();
    if (!last && now - this.last < REPORT_MS) return;
    this.last = now;
    postMessage({ progress, done, total, candidate } satisfies StreamImportProgress);
  }
}

/**
 * A file read in slices (D33): a DXF front to back in windows, a DWG's object pages as its objects need them. A small
 * read outside the last window reads a window from there, so a DWG's pages, a few KB each, cost one file read per
 * window rather than one each. Each read is a copy: a page kept in the DWG's cache doesn't hold a window.
 */
class BlobSource implements ByteSource {
  private readonly reader = new FileReaderSync();
  private window: Uint8Array = new Uint8Array(0);
  private windowStart = 0;
  /** The furthest byte read from the file since it was last reset: a DXF's position in its pass. */
  furthest = 0;
  /** Called after each read from the file, which is a window's worth for a DXF. */
  onRead: (() => void) | null = null;

  constructor(private readonly blob: Blob) {}

  size(): number {
    return this.blob.size;
  }

  read(offset: number, count: number): Uint8Array {
    if (offset < 0 || offset > this.blob.size || count < 0) throw new RangeError(`No ${count} bytes at ${offset} in the file.`);
    const end = Math.min(this.blob.size, offset + count);
    if (offset >= this.windowStart && end <= this.windowStart + this.window.length) {
      return this.window.slice(offset - this.windowStart, end - this.windowStart);
    }
    if (end - offset >= WINDOW) return this.slice(offset, end);
    this.window = this.slice(offset, Math.min(this.blob.size, offset + WINDOW));
    this.windowStart = offset;
    return this.window.slice(0, end - offset);
  }

  private slice(start: number, end: number): Uint8Array {
    const bytes = new Uint8Array(this.reader.readAsArrayBuffer(this.blob.slice(start, end)));
    this.furthest = Math.max(this.furthest, end);
    this.onRead?.();
    return bytes;
  }
}

interface OpenFile {
  name: string;
  handle: FileSystemSyncAccessHandle;
}

function readFully(handle: FileSystemSyncAccessHandle, into: Uint8Array, at: number): void {
  let done = 0;
  while (done < into.length) {
    const read = handle.read(into.subarray(done), { at: at + done });
    if (read <= 0) throw new Error(`The import's file ends at ${at + done}, before ${at + into.length}.`);
    done += read;
  }
}

function writeFully(handle: FileSystemSyncAccessHandle, bytes: Uint8Array, at: number): void {
  let done = 0;
  while (done < bytes.length) done += handle.write(bytes.subarray(done), { at: at + done });
}

/** A file written front to back through a buffer. */
class Appender {
  private readonly buffer: Uint8Array;
  private readonly encoder = new TextEncoder();
  private used = 0;
  private flushed = 0;

  constructor(readonly file: OpenFile, size: number) {
    this.buffer = new Uint8Array(size);
  }

  get position(): number {
    return this.flushed + this.used;
  }

  append(bytes: Uint8Array): number {
    const at = this.position;
    if (this.used + bytes.length > this.buffer.length) this.flush();
    if (bytes.length > this.buffer.length) {
      writeFully(this.file.handle, bytes, this.flushed);
      this.flushed += bytes.length;
    } else {
      this.buffer.set(bytes, this.used);
      this.used += bytes.length;
    }
    return at;
  }

  /** The text's UTF-8, where it starts and its length. */
  appendText(text: string): [offset: number, length: number] {
    // UTF-8 takes at most three bytes per UTF-16 unit.
    if (text.length * 3 > this.buffer.length) {
      const bytes = this.encoder.encode(text);
      return [this.append(bytes), bytes.length];
    }
    if (this.used + text.length * 3 > this.buffer.length) this.flush();
    const at = this.position;
    const { written } = this.encoder.encodeInto(text, this.buffer.subarray(this.used));
    this.used += written;
    return [at, written];
  }

  flush(): void {
    if (this.used === 0) return;
    writeFully(this.file.handle, this.buffer.subarray(0, this.used), this.flushed);
    this.flushed += this.used;
    this.used = 0;
  }
}

/** Index entries written to a file, CHUNK_ENTRIES at a time, with what a split of them needs to know. */
class EntryWriter {
  private readonly buffer = new Float64Array(CHUNK_ENTRIES * ENTRY);
  private used = 0;
  stats = new EntryStats();

  constructor(readonly file: OpenFile) {}

  get count(): number {
    return this.stats.count;
  }

  /** The stats again from the file, once entries were changed in place. */
  restat(): void {
    const stats = new EntryStats();
    forEachEntry(this.file, this.count, (e, i) => stats.add(e[i], e[i + 1], e[i + 2], e[i + 3], e[i + ENTRY_LENGTH]));
    this.stats = stats;
  }

  push(source: Float64Array, at: number): void {
    const to = this.used * ENTRY;
    for (let k = 0; k < ENTRY; k++) this.buffer[to + k] = source[at + k];
    this.stats.add(source[at], source[at + 1], source[at + 2], source[at + 3], source[at + ENTRY_LENGTH]);
    if (++this.used === CHUNK_ENTRIES) this.flush();
  }

  flush(): void {
    if (this.used === 0) return;
    const bytes = new Uint8Array(this.buffer.buffer, 0, this.used * ENTRY * 8);
    writeFully(this.file.handle, bytes, (this.count - this.used) * ENTRY * 8);
    this.used = 0;
  }
}

function forEachEntry(file: OpenFile, count: number, visit: (entries: Float64Array, at: number) => void): void {
  const buffer = new Float64Array(CHUNK_ENTRIES * ENTRY);
  const bytes = new Uint8Array(buffer.buffer);
  for (let start = 0; start < count; start += CHUNK_ENTRIES) {
    const n = Math.min(CHUNK_ENTRIES, count - start);
    readFully(file.handle, bytes.subarray(0, n * ENTRY * 8), start * ENTRY * 8);
    for (let i = 0; i < n; i++) visit(buffer, i * ENTRY);
  }
}

function readEntries(file: OpenFile, count: number): Float64Array {
  const all = new Float64Array(count * ENTRY);
  readFully(file.handle, new Uint8Array(all.buffer), 0);
  return all;
}

const iota = (count: number) => Uint32Array.from({ length: count }, (_, i) => i);

async function gzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A block record with entities: the layouts and the large blocks have a tree, the small blocks are packed. */
interface Owner {
  number: number;
  record: BlockRecord;
  handle: string;
  layout: boolean;
  count: number;
  bytes: number;
}

const isLayout = (record: BlockRecord) => /^\*(model|paper)_space/i.test(record.name);

/** An entity whose box and count waited for blocks defined after it, or not yet whole. */
interface Fixup {
  entry: number;
  owner: Owner;
  box: [number, number, number, number] | null;
  primitives: number;
  pending: PendingBlock[];
  done: boolean;
}

/**
 * Writes each cell: its entities' records from the spool, in spool order, gzip'd. Up to four cells are gzip'd at once,
 * and written in order.
 */
class CellWriter {
  readonly cells: ImportManifestCell[] = [];
  readMs = 0;
  /** The entities written into cells so far. */
  entities = 0;
  private readonly inFlight: { cell: ImportManifestCell; packed: Promise<Uint8Array<ArrayBuffer>> }[] = [];

  constructor(readonly out: Appender, private readonly spool: OpenFile, private readonly onWrite: () => void) {}

  async write(owner: string | null, pack: number | null, key: string, entries: Float64Array, items: ArrayLike<number>): Promise<void> {
    const started = performance.now();
    const order = Array.from(items).sort((a, b) => entries[a * ENTRY + ENTRY_OFFSET] - entries[b * ENTRY + ENTRY_OFFSET]);
    let total = 0;
    for (const i of order) total += entries[i * ENTRY + ENTRY_LENGTH];
    const bytes = new Uint8Array(total);
    const box = new BoundsSink();
    let primitives = 0;
    let position = 0;
    // Runs of records that lie together in the spool are read at once.
    let runStart = -1;
    let runLength = 0;
    let runAt = 0;
    for (const i of order) {
      const e = i * ENTRY;
      box.add(entries[e], entries[e + 1]);
      box.add(entries[e + 2], entries[e + 3]);
      primitives += entries[e + ENTRY_PRIMITIVES];
      const offset = entries[e + ENTRY_OFFSET];
      const length = entries[e + ENTRY_LENGTH];
      if (runStart >= 0 && runStart + runLength === offset) {
        runLength += length;
      } else {
        if (runStart >= 0) readFully(this.spool.handle, bytes.subarray(runAt, runAt + runLength), runStart);
        runStart = offset;
        runLength = length;
        runAt = position;
      }
      position += length;
    }
    if (runStart >= 0) readFully(this.spool.handle, bytes.subarray(runAt, runAt + runLength), runStart);
    this.readMs += performance.now() - started;
    const cell: ImportManifestCell = {
      owner,
      pack,
      key,
      entities: order.length,
      primitives,
      bytes: total,
      gzipBytes: 0,
      at: 0,
      box: box.bounds(),
    };
    this.entities += order.length;
    this.onWrite();
    this.inFlight.push({ cell, packed: gzip(bytes) });
    if (this.inFlight.length >= 4) await this.next();
  }

  /** Writes the cells still being gzip'd. */
  async finish(): Promise<void> {
    while (this.inFlight.length > 0) await this.next();
  }

  private async next(): Promise<void> {
    const { cell, packed } = this.inFlight.shift()!;
    const bytes = await packed;
    cell.gzipBytes = bytes.length;
    cell.at = this.out.append(bytes);
    this.cells.push(cell);
  }
}

/** What was read: the head, with the entities in the spool and the index. */
interface ReadDrawing {
  format: ImportFormat;
  head: EncodedRecords;
  notifications: Notification[];
  conversion: ConversionReport | null;
}

class StreamingImport {
  private readonly owners: Owner[] = [];
  private readonly ownerOf = new Map<BlockRecord, Owner>();
  private readonly fixups: Fixup[] = [];
  /** The links whose vertex is no longer at its node's point: another CAD moved it (D11's re-import check, §5.42). */
  private staleLinks = 0;
  private readonly blocks = new BlockBoxes();
  private readonly encoder = new PartEncoder();
  private readonly entry = new Float64Array(ENTRY);
  private readonly reporter = new Reporter();
  private context: DrawContext | null = null;
  private headPassEnded = 0;
  private head: { depth: number; records: number; bytes: number; chunks: ImportManifestChunk[] } | null = null;
  private headRecords: CadRecords | null = null;
  private rasters: ImportManifestRaster[] = [];
  private files = 0;
  private external = false;
  private readonly opened = new Set<OpenFile>();
  private spool!: Appender;
  private index!: EntryWriter;
  private cells!: CellWriter;

  constructor(private readonly directory: FileSystemDirectoryHandle) {}

  private async open(name = `part-${this.files++}`): Promise<OpenFile> {
    const handle = await (await this.directory.getFileHandle(name, { create: true })).createSyncAccessHandle();
    const file = { name, handle };
    this.opened.add(file);
    return file;
  }

  private close(file: OpenFile): void {
    file.handle.close();
    this.opened.delete(file);
  }

  private async release(file: OpenFile): Promise<void> {
    this.close(file);
    await this.directory.removeEntry(file.name);
  }

  /** Closes what is still open: OPFS removes no file with an open handle. */
  closeAll(): void {
    for (const file of this.opened) file.handle.close();
    this.opened.clear();
  }

  async run(request: StreamImportRequest): Promise<Extract<StreamImportResponse, { ok: true }>> {
    const { keep, rasters: limits } = request;
    const started = performance.now();
    this.spool = new Appender(await this.open('spool'), SPOOL_BUFFER);
    this.index = new EntryWriter(await this.open('index'));
    const read = request.convert !== undefined ? await this.convert(request.convert, request.grid) : await this.read(request);
    const { format, notifications } = read;
    const readMs = Math.round(performance.now() - started);

    let at = performance.now();
    const head = await this.writeHead(read.head, limits !== undefined && limits.length > 0);
    const headMs = Math.round(performance.now() - at);

    at = performance.now();
    this.resolveFixups();
    const entities = this.index.count;
    this.cells = new CellWriter(new Appender(await this.open('cells'), SPOOL_BUFFER), this.spool.file, () =>
      this.reporter.report('cells', this.cells.entities, entities),
    );
    await this.buildTrees();
    await this.cells.finish();
    this.reporter.report('cells', entities, entities, true);
    this.cells.out.flush();
    const spoolBytes = this.spool.position;
    // The spool and the index were the import's own; the cells, the head, the rasters and the manifest are what it made.
    await this.release(this.spool.file);
    if (this.opened.has(this.index.file)) await this.release(this.index.file);
    const treeMs = Math.round(performance.now() - at);
    const rasters = limits === undefined || limits.length === 0 ? null : await this.drawRasters(limits);
    this.close(this.cells.out.file);
    if (keep) await this.writeManifest(format);

    const cells = this.cells.cells;
    return {
      ok: true,
      format,
      directory: keep ? this.directory.name : null,
      entityCount: this.index.count,
      owners: this.owners.length,
      trees: this.owners.filter((o) => this.hasTree(o)).length,
      packedBlocks: this.owners.filter((o) => !this.hasTree(o)).length,
      packs: cells.filter((c) => c.pack !== null).length,
      cells: cells.length,
      largestCellEntities: Math.max(0, ...cells.map((c) => c.entities)),
      largestCellBytes: Math.max(0, ...cells.map((c) => c.bytes)),
      cellsGzipBytes: cells.reduce((sum, c) => sum + c.gzipBytes, 0),
      spoolBytes,
      headRecords: head.records,
      headChunks: head.chunks.length,
      headBytes: head.bytes,
      chunkDepth: head.depth,
      fixups: this.fixups.length,
      staleLinks: this.staleLinks,
      external: this.external,
      errors: notifications.filter((n) => n.type === NotificationType.Error).length,
      notifications: notifications.length,
      readMs,
      headPassMs: this.headPassEnded > 0 ? Math.round(this.headPassEnded - started) : null,
      headMs,
      treeMs,
      cellReadMs: Math.round(this.cells.readMs),
      totalMs: Math.round(performance.now() - started),
      rasters,
      conversion: read.conversion,
    };
  }

  /** The stored drawing in another coordinate system (surveying PRD D26): its blocks first, then each layout's cells, then its head. */
  private async convert(job: ConvertJob, grid: Bd72Grid | undefined): Promise<ReadDrawing> {
    if (grid !== undefined) await applyBd72Grid(grid);
    // Without the grid every point would be 10 to 30 cm off.
    if (approximate(job.from, job.to)) throw new Error("The conversion needs NGI's grid.");
    const stored = await StoredDrawing.open(this.directory);
    const head = await stored.head();
    const partial = PartialDocument.open(head);
    const blocks = await stored.blocks();
    partial.load(blocks);
    const document = partial.document;
    this.context = new DrawContext(document, textOptions());
    const records = new Map(document.blockRecords.entries().map((record) => [record.handle.toString(16).toUpperCase(), record]));
    const model = document.blockRecords.entries().find((record) => /^\*model_space$/i.test(record.name));
    const map = new SystemMap(job);
    const conversion = new DrawingConversion(partial, map, blockBoxesOf(document, this.context));
    const counts = { outside: 0, model: 0 };
    const take = (cell: [string, RecordObject][]): void => {
      for (const { owner, records: own } of entitiesOf(cell)) {
        const record = records.get(owner);
        if (record === undefined) throw new Error(`The block record ${owner} is missing.`);
        map.outside = false;
        const converted = conversion.entity(own);
        if (record === model) {
          counts.model++;
          if (map.outside) counts.outside++;
        }
        if (converted.records.length === 0) continue;
        // A symbol's shape or a sheet's was left as it is: it is built only to be measured.
        this.put(converted.entity ?? (partial.detached(converted.records)[0] as Entity), record, converted.records);
        if ((this.index.count & 1023) === 0) this.reporter.report('entities', this.index.count, stored.entities + blocks.length);
      }
    };
    take(blocks);
    for await (const cell of stored.cells()) take(cell);
    this.spool.flush();
    this.index.flush();
    this.reporter.report('entities', this.index.count, this.index.count, true);
    // The blocks' boxes are whole only once their own INSERTs are settled, and the model space's with them.
    this.resolveFixups();
    const { report } = conversion;
    return {
      format: 'stored',
      head: conversion.head(head, model === undefined ? null : this.boxOfOwner(model)),
      notifications: [],
      conversion: {
        converted: report.converted,
        ...counts,
        largest: report.largest === null ? null : { deviation: report.largest.deviation, typeName: report.largest.typeName },
        refused: report.refused.map(({ typeName, count }) => ({ typeName, count })),
      },
    };
  }

  /** The box of a block record's entities, from the index. */
  private boxOfOwner(record: BlockRecord): [number, number, number, number] | null {
    const owner = this.ownerOf.get(record);
    if (owner === undefined) return null;
    const sink = new BoundsSink();
    forEachEntry(this.index.file, this.index.count, (entries, at) => {
      if (entries[at + ENTRY_OWNER] !== owner.number || Number.isNaN(entries[at])) return;
      sink.add(entries[at], entries[at + 1]);
      sink.add(entries[at + 2], entries[at + 3]);
    });
    return sink.bounds();
  }

  /** A file read into the spool and the index, and its head. */
  private async read({ file, pointLabels }: StreamImportRequest): Promise<ReadDrawing> {
    if (file === null) throw new Error('An import reads a file.');
    const source = new BlobSource(file);
    const format = importFormatOfHead(new TextDecoder('latin1').decode(source.read(0, 32)));
    // The reading's progress: a DXF's position in each pass, a DWG's or a Pythagoras drawing's entities.
    const dwg = format !== 'dxf';
    let pass: 'head' | 'entities' = 'head';
    if (!dwg) source.onRead = () => this.reporter.report(pass, source.furthest, file.size);
    // Mercator's own members back from their XRecords as the parts come, as `readCadFile` does for a file read whole: a PCB design and
    // its pins and pads (#851), and an animation (#850). Without it a part's pins came in as plain lines (PCB PRD §5.4 L7).
    const restore = new StreamedRestore();
    const stream = new ImportStream({
      begin: (document) => {
        restore.begin(document);
        this.headPassEnded = performance.now();
        this.context = new DrawContext(document, textOptions());
        if (!dwg) this.reporter.report('head', file.size, file.size, true);
        pass = 'entities';
        source.furthest = 0;
      },
      entity: (read, record, place) => {
        // A PCB entity's placeholder geometry is left out: its places stay empty.
        const entity = restore.entity(read);
        if (entity === null) return;
        this.add(entity, record, place);
        if (dwg && (this.index.count & 1023) === 0) this.reporter.report('entities', this.index.count, null);
      },
    });

    let document: CadDocument;
    let notifications: Notification[];
    if (format === 'pyt') {
      // A Pythagoras drawing is read whole (the largest of the corpus is 40 MB), into the new-drawing template: our documents
      // start bare, and the template brings the standard tables and objects. What it cannot carry over is a warning.
      const read = streamPyt(new Uint8Array(new FileReaderSync().readAsArrayBuffer(file)), stream, { document: await newDrawingTemplate(), labelLayers: pointLabels });
      document = read.document;
      notifications = read.notes.map((note) => new Notification(NotificationType.Warning, note));
    } else if (format === 'dwg') {
      // A DWG is read in slices too: its objects page by page, through a bounded cache.
      ({ document, notifications } = streamDwg(source, stream));
    } else {
      ({ document, notifications } = streamDxf(source, WINDOW, stream));
    }
    this.spool.flush();
    this.index.flush();
    source.onRead = null;
    if (dwg) this.reporter.report('entities', this.index.count, this.index.count, true);
    else this.reporter.report('entities', file.size, file.size, true);
    return { format, head: this.encoder.head(document), notifications, conversion: null };
  }

  // The layouts' rasters (§5.16), from the cells file while it is open, into the rasters file. Each further limits are a
  // candidate measured on the same cells: drawn into a file of their own, which goes afterwards.
  private async drawRasters(candidates: RasterLimits[]): Promise<(RasterStats & { limits: RasterLimits })[]> {
    const cells = this.cells.cells;
    const owners = new Map(this.owners.map((o) => [o.handle, o]));
    const layouts = this.owners
      .filter((o) => o.layout)
      .map((o) => ({ handle: o.handle, cells: cells.filter((c) => c.owner === o.handle) }));
    const blocks = cells.filter((c) => c.owner === null || !owners.get(c.owner)!.layout);
    const cellsFile = this.cells.out.file;
    const results: (RasterStats & { limits: RasterLimits })[] = [];
    for (const [candidate, limits] of candidates.entries()) {
      const out = new Appender(await this.open(candidate === 0 ? 'rasters' : `rasters-${candidate}`), SPOOL_BUFFER);
      const pass = new RasterPass(
        {
          readCells: (at, length) => {
            const bytes = new Uint8Array(length);
            readFully(cellsFile.handle, bytes, at);
            return bytes;
          },
          appendRaster: (bytes) => out.append(bytes),
        },
        this.headRecords!,
        limits,
        (done, total) => this.reporter.report('rasters', done, total, false, candidate),
      );
      const stats = await pass.run(layouts, blocks);
      this.reporter.report('rasters', pass.rasters.length, pass.rasters.length, true, candidate);
      out.flush();
      if (candidate === 0) {
        this.close(out.file);
        this.rasters = pass.rasters;
      } else {
        await this.release(out.file);
      }
      results.push({ ...stats, limits });
    }
    this.headRecords = null;
    return results;
  }

  // An entity the reader handed on: its records into the spool, its box and owner into the index.
  private add(entity: Entity, record: BlockRecord, place: number): void {
    this.put(entity, record, this.encoder.entity(entity, place));
  }

  // An entity with the records it is stored as.
  private put(entity: Entity, record: BlockRecord, records: Iterable<readonly [string, RecordObject]>): void {
    this.staleLinks += staleLinkCount(entity, GEOMETRY_TOLERANCE);
    let text = '';
    for (const [key, value] of records) text += `${JSON.stringify([key, value])}\n`;
    const [offset, length] = this.spool.appendText(text);
    const pending: PendingBlock[] = [];
    const { box, primitives } = importMeasure(entity, this.context!, this.blocks, pending);
    let owner = this.ownerOf.get(record);
    if (owner === undefined) {
      owner = {
        number: this.owners.length,
        record,
        handle: record.handle.toString(16).toUpperCase(),
        layout: isLayout(record),
        count: 0,
        bytes: 0,
      };
      this.owners.push(owner);
      this.ownerOf.set(record, owner);
    }
    owner.count++;
    owner.bytes += length;
    if (!owner.layout) {
      this.blocks.add(record, box, primitives);
      // Until this entity is settled, the block's box and count are not whole: an INSERT of it waits as well.
      if (pending.length > 0) this.blocks.wait(record);
    }
    const entry = this.entry;
    entry[0] = box?.[0] ?? NaN;
    entry[1] = box?.[1] ?? NaN;
    entry[2] = box?.[2] ?? NaN;
    entry[3] = box?.[3] ?? NaN;
    entry[ENTRY_OFFSET] = offset;
    entry[ENTRY_LENGTH] = length;
    entry[ENTRY_OWNER] = owner.number;
    entry[ENTRY_PRIMITIVES] = primitives;
    if (pending.length > 0) this.fixups.push({ entry: this.index.count, owner, box, primitives, pending, done: false });
    this.index.push(entry, 0);
  }

  // The head (§5.14): its own members, which the commit carries, and its records in chunks as the server stores them,
  // which the upload sends as parts.
  private async writeHead(head: EncodedRecords, keepRecords: boolean): Promise<NonNullable<StreamingImport['head']>> {
    const encoder = new TextEncoder();
    const own = await this.open('head.json');
    writeFully(own.handle, encoder.encode(JSON.stringify({ schema: head.schema, document: head.document })), 0);
    this.close(own);
    const records = [...head.records];
    // The raster pass opens the head again for each batch.
    if (keepRecords) this.headRecords = { schema: head.schema, document: head.document, records: new Map(records) };
    const chunked = chunkHead(records);
    const out = new Appender(await this.open('chunks'), SPOOL_BUFFER);
    const chunks: ImportManifestChunk[] = [];
    for (const [key, json] of chunked.chunks) {
      const bytes = encoder.encode(json);
      chunks.push({ key, at: out.append(bytes), bytes: bytes.length });
    }
    out.flush();
    this.close(out.file);
    this.head = { depth: chunked.depth, records: chunked.records, bytes: out.position, chunks };
    return this.head;
  }

  // The boxes and counts that waited for blocks defined after them, or not whole yet, now that every block is known. A
  // block's own waiting entities are settled before its box and count are used; a block that reaches itself is cut where
  // it does.
  private resolveFixups(): void {
    if (this.fixups.every((fixup) => fixup.done)) return;
    const byOwner = new Map<BlockRecord, Fixup[]>();
    for (const fixup of this.fixups) {
      const list = byOwner.get(fixup.owner.record);
      if (list === undefined) byOwner.set(fixup.owner.record, [fixup]);
      else list.push(fixup);
    }
    const visited = new Set<BlockRecord>();
    const settleBlock = (record: BlockRecord) => {
      if (visited.has(record)) return;
      visited.add(record);
      for (const fixup of byOwner.get(record) ?? []) settle(fixup);
      this.blocks.settled(record);
    };
    const settle = (fixup: Fixup) => {
      if (fixup.done) return;
      fixup.done = true;
      const sink = new BoundsSink();
      if (fixup.box !== null) {
        sink.add(fixup.box[0], fixup.box[1]);
        sink.add(fixup.box[2], fixup.box[3]);
      }
      // The pending blocks' primitives: the entity's own were counted, and added to its block, when it was met.
      let added = 0;
      for (const pending of fixup.pending) {
        settleBlock(pending.record);
        const box = this.blocks.boxOf(pending.record);
        if (box !== undefined) addBoxThrough(sink, box, pending.matrix);
        added += this.blocks.primitivesOf(pending.record);
      }
      const box = sink.bounds();
      if (!fixup.owner.layout) this.blocks.add(fixup.owner.record, box, added);
      const values = new Float64Array(box ?? [NaN, NaN, NaN, NaN]);
      writeFully(this.index.file.handle, new Uint8Array(values.buffer), fixup.entry * ENTRY * 8);
      writeFully(this.index.file.handle, new Uint8Array(new Float64Array([fixup.primitives + added]).buffer), (fixup.entry * ENTRY + ENTRY_PRIMITIVES) * 8);
    };
    for (const fixup of this.fixups) settle(fixup);
    this.index.restat();
  }

  private hasTree(owner: Owner): boolean {
    return owner.layout || owner.bytes >= PACKED_BLOCK_BYTES;
  }

  // The cells of every block record. The trees and the packs are split into batches of at most IN_MEMORY_ENTRIES
  // entries, each built in memory; a block record with more entries than that is split on disk first.
  private async buildTrees(): Promise<void> {
    const packs = packBlocks(this.owners.filter((o) => !this.hasTree(o)).map((o) => ({ block: o.number, bytes: o.bytes })));
    // The units a batch takes whole: a tree, or a pack.
    const units: { owners: number[]; count: number; pack: number | null }[] = [];
    const large: Owner[] = [];
    for (const owner of this.owners) {
      if (!this.hasTree(owner)) continue;
      if (owner.count > IN_MEMORY_ENTRIES) large.push(owner);
      else units.push({ owners: [owner.number], count: owner.count, pack: null });
    }
    packs.forEach((pack, n) => units.push({ owners: pack, count: pack.reduce((sum, o) => sum + this.owners[o].count, 0), pack: n }));

    if (large.length === 0 && this.index.count <= IN_MEMORY_ENTRIES) {
      const all = readEntries(this.index.file, this.index.count);
      await this.buildBatch(all, units);
      return;
    }

    this.external = true;
    // One block record with every entry (a survey's model space): the index is its file.
    if (large.length === 1 && units.length === 0) {
      await this.splitOnDisk(this.index, ROOT, large[0]);
      return;
    }
    const batches: (typeof units)[] = [];
    let batch: typeof units = [];
    let batchCount = 0;
    for (const unit of units) {
      if (batch.length > 0 && batchCount + unit.count > IN_MEMORY_ENTRIES) {
        batches.push(batch);
        batch = [];
        batchCount = 0;
      }
      batch.push(unit);
      batchCount += unit.count;
    }
    if (batch.length > 0) batches.push(batch);
    // Where each block record's entries go: a large one's own file, or its batch's.
    const writers: EntryWriter[] = [];
    const route = new Int32Array(this.owners.length).fill(-1);
    for (const owner of large) {
      route[owner.number] = writers.length;
      writers.push(new EntryWriter(await this.open()));
    }
    for (const unitsOfBatch of batches) {
      for (const unit of unitsOfBatch) for (const owner of unit.owners) route[owner] = writers.length;
      writers.push(new EntryWriter(await this.open()));
    }
    forEachEntry(this.index.file, this.index.count, (entries, at) => writers[route[entries[at + ENTRY_OWNER]]].push(entries, at));
    for (const writer of writers) writer.flush();

    for (const [i, owner] of large.entries()) await this.splitOnDisk(writers[i], ROOT, owner);
    for (const [i, unitsOfBatch] of batches.entries()) {
      const writer = writers[large.length + i];
      const all = readEntries(writer.file, writer.count);
      await this.release(writer.file);
      await this.buildBatch(all, unitsOfBatch);
    }
  }

  // A batch in memory: each tree's cells, and each pack as one cell.
  private async buildBatch(all: Float64Array, units: { owners: number[]; pack: number | null }[]): Promise<void> {
    const count = all.length / ENTRY;
    const sizes = new Uint32Array(this.owners.length);
    for (let i = 0; i < count; i++) sizes[all[i * ENTRY + ENTRY_OWNER]]++;
    const groups = Array.from(sizes, (size) => new Uint32Array(size));
    const filled = new Uint32Array(this.owners.length);
    for (let i = 0; i < count; i++) {
      const owner = all[i * ENTRY + ENTRY_OWNER];
      groups[owner][filled[owner]++] = i;
    }
    for (const unit of units) {
      if (unit.pack !== null) {
        const items = unit.owners.flatMap((owner) => Array.from(groups[owner]));
        await this.cells.write(null, unit.pack, `pack/${unit.pack}`, all, items);
      } else {
        await this.tree(all, groups[unit.owners[0]], ROOT, this.owners[unit.owners[0]]);
      }
    }
  }

  private async tree(all: Float64Array, items: Uint32Array, node: CellNode, owner: Owner): Promise<void> {
    const found: [CellNode, Uint32Array][] = [];
    buildCells(all, items, node, (at, list) => found.push([at, list]));
    for (const [at, list] of found) await this.cells.write(owner.handle, null, cellKey(at), all, list);
  }

  // A node of a block record too large to build in memory: its entries are split on disk between the node and its
  // children until each child fits.
  private async splitOnDisk(source: EntryWriter, node: CellNode, owner: Owner): Promise<void> {
    if (source.count <= IN_MEMORY_ENTRIES) {
      const all = readEntries(source.file, source.count);
      await this.release(source.file);
      await this.tree(all, iota(source.count), node, owner);
      return;
    }
    const at = descend(node, source.stats);
    const parts: EntryWriter[] = [];
    for (let k = 0; k < 5; k++) parts.push(new EntryWriter(await this.open()));
    forEachEntry(source.file, source.count, (e, i) => parts[childOf(e[i], e[i + 1], e[i + 2], e[i + 3], at) + 1].push(e, i));
    for (const part of parts) part.flush();
    await this.release(source.file);
    const kept = parts[0];
    if (kept.count > 0) {
      const all = readEntries(kept.file, kept.count);
      await this.cells.write(owner.handle, null, cellKey(at), all, iota(kept.count));
    }
    await this.release(kept.file);
    for (let child = 0; child < 4; child++) {
      const part = parts[child + 1];
      if (part.count > 0) await this.splitOnDisk(part, childNode(at, child), owner);
      else await this.release(part.file);
    }
  }

  // What the upload will read: the block records with their trees and packs, each cell's place in the cells file, and
  // each head chunk's in the chunks file.
  private async writeManifest(format: ImportFormat): Promise<void> {
    const manifest: ImportManifest = {
      format,
      owners: this.owners.map((o) => ({ handle: o.handle, entities: o.count, bytes: o.bytes, tree: this.hasTree(o) })),
      cells: this.cells.cells,
      chunkDepth: this.head!.depth,
      chunks: this.head!.chunks,
      rasters: this.rasters,
    };
    const file = await this.open('manifest.json');
    writeFully(file.handle, new TextEncoder().encode(JSON.stringify(manifest)), 0);
    this.close(file);
  }
}

addEventListener('message', async ({ data }: MessageEvent<StreamImportRequest>) => {
  const root = await navigator.storage.getDirectory();
  const name = data.directory;
  const directory = await root.getDirectoryHandle(name, { create: true });
  const importing = new StreamingImport(directory);
  let kept = false;
  try {
    const result = await importing.run(data);
    kept = data.keep;
    postMessage(result satisfies StreamImportResponse);
  } catch (error) {
    postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) } satisfies StreamImportResponse);
  } finally {
    importing.closeAll();
    if (!kept) await root.removeEntry(name, { recursive: true }).catch(() => undefined);
  }
});
