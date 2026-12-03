import { BlockRecord } from './generated/blocks/blockrecord';
import { ACadVersion } from './generated/types';
import { CadDocument } from './generated/document';
import { Entity } from './generated/entities/entity';
import { DwgWriterConfiguration, DxfWriterConfiguration } from './generated/io/writerconfiguration';
import { Notification } from './generated/io/notification';
import { DxfPartWriter } from './generated/io/dxf/dxfwriter';
import { writeDwg } from './generated/io/dwg/dwgwriter';
import { SortEntitiesTable, Sorter, sortEntitiesTableEntryName } from './generated/objects/smallobjects';
import { CadRecords, PartialDocument, RecordObject, stubOf } from './records';

// DWG and DXF export (docs/mercator_PRD.md §5.43, D9, D33): the drawing's records, the head, the block cells and the
// layouts' cells, written by our own writers. A DXF is written in parts, so that only one layout cell is in memory at a
// time and the file goes to its sink as it is written. A DWG's writer builds its object map and its sections over the
// whole document, so a DWG holds the whole drawing in memory (the limit §5.43 reports).

export type ExportFormat = 'dwg' | 'dxf' | 'dxf-binary';

export interface ExportOptions {
  format: ExportFormat;
  /** The file's version; null keeps the drawing's own when the format writes it, and AutoCAD 2018 otherwise. */
  version: number | null;
}

/** Where an export reads from: what the server holds, by its names. */
export interface ExportSource {
  head: CadRecords;
  /** The records of every cell that holds block definitions (small ones; the viewer keeps them in memory too). */
  blocks: Iterable<[handle: string, record: RecordObject]>;
  /** Each layout block record's cells by its handle, in the order to write them. */
  layouts: ReadonlyMap<string, readonly string[]>;
  /** The handle seed the session has reached; a drawing saved by this session may hold handles above the head's. */
  handleSeed?: number;
  cell(name: string): Promise<Iterable<[handle: string, record: RecordObject]>>;
}

/** Where the file goes: a file on disk, or a list of parts. */
export interface ExportSink {
  write(chunk: Uint8Array): void | Promise<void>;
}

export interface ExportHooks {
  signal?: AbortSignal;
  /** After each cell (and at the start, with done 0). */
  progress?(done: number, total: number): void;
}

export interface ExportResult {
  bytes: number;
  notifications: Notification[];
}

const dwgVersions = [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032];
const dxfVersions = [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1021, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032];
const versionLabels = new Map<number, string>([
  [ACadVersion.AC1015, 'AutoCAD 2000'],
  [ACadVersion.AC1018, 'AutoCAD 2004'],
  [ACadVersion.AC1021, 'AutoCAD 2007'],
  [ACadVersion.AC1024, 'AutoCAD 2010'],
  [ACadVersion.AC1027, 'AutoCAD 2013'],
  [ACadVersion.AC1032, 'AutoCAD 2018'],
]);

/** The versions a format can be written in (§5.5, §5.6): the DWG writer leaves out 2007. */
export function exportVersions(format: ExportFormat): { version: number; label: string }[] {
  return (format === 'dwg' ? dwgVersions : dxfVersions).map((version) => ({ version, label: versionLabels.get(version)! }));
}

const abortError = (): Error => {
  const error = new Error('The export was cancelled.');
  error.name = 'AbortError';
  return error;
};

const isModelOrPaper = (record: BlockRecord): boolean => /^\*(model|paper)_space$/i.test(record.name);
const keyOf = (handle: number): string => handle.toString(16).toUpperCase();

// Slices a big buffer so that a sink sees parts, not one allocation.
const PART = 4 * 1024 * 1024;

/**
 * Writes the drawing to `sink` in the format and version asked for. Rejects with an AbortError when `hooks.signal`
 * aborts, between cells; what was written by then stays in the sink, which the caller closes or discards.
 */
export async function exportDrawing(source: ExportSource, options: ExportOptions, sink: ExportSink, hooks: ExportHooks = {}): Promise<ExportResult> {
  const total = [...source.layouts.values()].reduce((n, names) => n + names.length, 0);
  let done = 0;
  const check = () => {
    if (hooks.signal?.aborted) throw abortError();
  };
  const cellDone = () => hooks.progress?.(++done, total);
  hooks.progress?.(0, total);
  check();

  const partial = PartialDocument.open(source.head);
  const document = partial.document;
  const supported = exportVersions(options.format).map((v) => v.version);
  const own = document.header.version as number;
  document.header.version = (options.version ?? (supported.includes(own) ? own : ACadVersion.AC1032)) as typeof document.header.version;
  if (source.handleSeed !== undefined && source.handleSeed > document.header.handleSeed) document.header.handleSeed = source.handleSeed;
  partial.load(source.blocks);

  let bytes = 0;
  const emit = async (data: Uint8Array): Promise<void> => {
    for (let at = 0; at < data.length; at += PART) {
      const part = data.subarray(at, Math.min(data.length, at + PART));
      bytes += part.length;
      await sink.write(part);
    }
  };

  if (options.format === 'dwg') {
    for (const names of source.layouts.values()) {
      for (const name of names) {
        check();
        partial.load(await source.cell(name));
        cellDone();
      }
    }
    const missing = partial.stubbed();
    if (missing !== undefined) throw new Error(`Record ${missing} is referred to, but missing.`);
    check();
    const written = writeDwg(document, new DwgWriterConfiguration());
    await emit(written.data);
    return { bytes, notifications: written.notifications };
  }

  const writer = new DxfPartWriter(document, options.format === 'dxf-binary', new DxfWriterConfiguration());
  // The draw order of the layouts' entities, which leave memory with their cells: kept as (position, handle, class, sort
  // handle) and put back in the table before OBJECTS.
  const drawn = new Map<BlockRecord, [position: number, handle: string, className: string, sortHandle: number][]>();

  // One layout's cells, an entity at a time written by `write` and forgotten with its cell.
  const stream = async (block: BlockRecord, write: (entities: Entity[]) => Uint8Array): Promise<void> => {
    for (const name of source.layouts.get(keyOf(block.handle)) ?? []) {
      check();
      const records = [...(await source.cell(name))];
      check();
      partial.load(records);
      const entities = block.entities;
      block.entities = [];
      await emit(write(entities));
      for (const [handle, record] of records) {
        const order = record['$d'];
        if (Array.isArray(order) && typeof order[0] === 'number' && typeof order[1] === 'number') {
          let list = drawn.get(block);
          if (list === undefined) drawn.set(block, (list = []));
          list.push([order[0], handle, record.$t, order[1]]);
        }
      }
      partial.remove(records.map(([handle]) => handle));
      cellDone();
    }
  };

  await emit(writer.start());
  const records = document.blockRecords.entries();
  for (const record of records) {
    await emit(writer.blockStart(record));
    if (isModelOrPaper(record)) {
      // Its entities are written in ENTITIES, after every block.
    } else if (source.layouts.has(keyOf(record.handle))) {
      await stream(record, (entities) => writer.blockEntities(entities));
    } else {
      await emit(writer.blockEntities(record.entities));
    }
    await emit(writer.blockEnd(record));
  }
  await emit(writer.blocksEnd());
  await emit(writer.entitiesStart());
  for (const record of records) {
    if (isModelOrPaper(record)) await stream(record, (entities) => writer.entities(entities));
  }
  await emit(writer.entitiesEnd());

  for (const [block, list] of drawn) {
    const table = block.xDictionary?.get(sortEntitiesTableEntryName);
    if (!(table instanceof SortEntitiesTable)) continue;
    list.sort((a, b) => a[0] - b[0]);
    table.sorters = [...list.map(([, handle, className, sortHandle]) => new Sorter(stubOf(className, parseInt(handle, 16)) as Entity, sortHandle)), ...table.sorters];
  }
  await emit(writer.finish());
  return { bytes, notifications: writer.notifications };
}

/** A drawing's own version, for the dialog's default (null when the head names none this build knows). */
export function drawingVersion(head: CadRecords): number | null {
  const version = PartialDocument.open(head).document.header.version as number;
  return version > 0 ? version : null;
}

export type { CadDocument };
