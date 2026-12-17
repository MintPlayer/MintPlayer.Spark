import { BlockRecord } from './generated/blocks/blockrecord';
import { ACadVersion } from './generated/types';
import { CadDocument } from './generated/document';
import { Entity } from './generated/entities/entity';
import { DwgWriterConfiguration, DxfWriterConfiguration } from './generated/io/writerconfiguration';
import { Notification, NotificationType } from './generated/io/notification';
import { explodeLineStyles } from './explode-linestyle';
import { readKeyValues, STYLE_APP } from './mercator-xdata';
import { DxfPartWriter, writeDxf, type DxfWriteResult } from './generated/io/dxf/dxfwriter';
import { writeDwg, type DwgWriteResult } from './generated/io/dwg/dwgwriter';
import { SortEntitiesTable, Sorter, sortEntitiesTableEntryName } from './generated/objects/smallobjects';
import { permutedSortHandles, type OrderEntry } from './draw-order-export';
import { CadRecords, PartialDocument, RecordObject, stubOf } from './records';
import { SheetViewports } from './sheet-viewports';
import { attachDocumentAnimations, attachEntityAnimations, hasAnimation } from './animation-xrecord';
import { attachDocumentPcb, attachEntityPcb, hasPcb } from './pcb-xrecord';

// DWG and DXF export (docs/mercator_PRD.md §5.43, D9, D33): the drawing's records, the head, the block cells and the
// layouts' cells, written by our own writers. A DXF is written in parts, so that only one layout cell is in memory at a
// time and the file goes to its sink as it is written. A DWG's writer builds its object map and its sections over the
// whole document, so a DWG holds the whole drawing in memory (the limit §5.43 reports).

export type ExportFormat = 'dwg' | 'dxf' | 'dxf-binary';

export interface ExportOptions {
  format: ExportFormat;
  /** The file's version; null keeps the drawing's own when the format writes it, and AutoCAD 2018 otherwise. */
  version: number | null;
  /**
   * Whether a complex line style's off-line geometry is written as plain entities (the default; styles PRD D24, S2). A DWG
   * or DXF can hold such geometry only as a compiled .shx, which this library does not write; the LTYPE's dashes are
   * written either way.
   */
  explodeLineStyles?: boolean;
}

/**
 * The DXF writer's configuration for Mercator's files: the library's default header variables, and the model space's
 * active coordinate system ($UCSNAME, $UCSORG, $UCSXDIR, $UCSYDIR), which the default set leaves out (styles PRD D37).
 */
export function mercatorDxfConfiguration(): DxfWriterConfiguration {
  const configuration = new DxfWriterConfiguration();
  for (const name of ['$UCSNAME', '$UCSORG', '$UCSXDIR', '$UCSYDIR']) configuration.addHeaderVariable(name);
  return configuration;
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
/** An entity of a block that has a draw order, as the cells give it to the DXF writer. */
interface DrawnEntity extends OrderEntry {
  readonly className: string;
  /** Its sorter's position in the table's list, null when it holds none. */
  readonly position: number | null;
}

const keyOf = (handle: number): string => handle.toString(16).toUpperCase();

// Slices a big buffer so that a sink sees parts, not one allocation.
const PART = 4 * 1024 * 1024;

/**
 * Writes `document`, a whole drawing in memory (a new drawing's template, a PCB part made from a pack, a style library), as a DXF the
 * import reads back whole (`readCadFile`): its PCB data and its animation go in as XRecords, as `exportDrawing` writes them.
 * - **Why:** the generated `writeDxf` writes only the members that have a DXF code. A new symbol's or footprint's pins, pads, layer
 *   roles and design were lost on the way in, found by hand in "New component" (docs/mercator_pcb_PRD.md §5.4 L7, 2026-12-17).
 * - **A drawing with neither** is written as `writeDxf` writes it, byte for byte.
 * - ⚠️ **It changes `document`:** each PCB entity becomes its geometry with a record, and the records take handles from the seed.
 *   Write a document that is thrown away after, as the callers' are.
 */
export function writeDocumentDxf(document: CadDocument, binary = false): DxfWriteResult {
  attachInMemory(document);
  return writeDxf(document, binary);
}

/**
 * Writes `document`, a whole drawing in memory, as a DWG (a PCB board as a drawing, docs/mercator_pcb_PRD.md §5.7 F6): its PCB data
 * and its animation as XRecords and its draw order as the export writes them. ⚠️ It changes `document`, as `writeDocumentDxf` does.
 */
export function writeDocumentDwg(document: CadDocument): DwgWriteResult {
  attachInMemory(document);
  for (const record of document.blockRecords.entries()) permuteInMemory(record);
  return writeDwg(document, new DwgWriterConfiguration());
}

/** A whole drawing's PCB data and animations as XRecords, for the writers of a document in memory. */
function attachInMemory(document: CadDocument): void {
  const pcb = hasPcb(document);
  const animated = hasAnimation(document);
  // The whole document is in memory and the header is written last, so the records take the seed's own next handles: no range to
  // reserve, as the export's cell-by-cell writing needs.
  const allocate = (): number => document.header.handleSeed++;
  if (pcb) attachDocumentPcb(document, allocate);
  if (animated) attachDocumentAnimations(document, allocate);
  if (pcb || animated) {
    for (const record of document.blockRecords.entries()) {
      // The PCB entities lowered first, so the animation of one goes with its geometry (as the export does).
      if (pcb) attachEntityPcb(record.entities, allocate);
      if (animated) attachEntityAnimations(record.entities, allocate);
    }
  }
}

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

  // The animation (M6) goes out as XRecords of the shapes' extension dictionaries, which need handles: a range above the drawing's
  // seed, reserved before the header is written, as the exploded line styles' is. A drawing with no clips has no animation and
  // reserves nothing, so its file is the writer's own.
  const animated = hasAnimation(document);
  let animationHandle = document.header.handleSeed;
  const animationEnd = animationHandle + ANIMATION_HANDLES;
  if (animated) document.header.handleSeed = animationEnd;
  const allocateAnimationHandle = (): number => {
    if (animationHandle >= animationEnd) throw new Error('The drawing has more animated shapes than an export can number.');
    return animationHandle++;
  };
  // The PCB data (#851 S1) goes out the same way: its members as XRecords, and the PCB entities (which no DXF or DWG can name) as plain
  // geometry with an XRecord that brings them back. It has a range of its own; a drawing with no PCB design reserves nothing.
  const pcb = hasPcb(document);
  let pcbHandle = document.header.handleSeed;
  const pcbEnd = pcbHandle + PCB_HANDLES;
  if (pcb) document.header.handleSeed = pcbEnd;
  const allocatePcbHandle = (): number => {
    if (pcbHandle >= pcbEnd) throw new Error('The drawing has more PCB objects than an export can number.');
    return pcbHandle++;
  };
  // What an entity cell needs before it is written: the PCB entities lowered first, so the animation of one goes with its geometry.
  const attachEntities = (entities: Entity[]): void => {
    if (pcb) attachEntityPcb(entities, allocatePcbHandle);
    if (animated) attachEntityAnimations(entities, allocateAnimationHandle);
  };
  if (pcb) attachDocumentPcb(document, allocatePcbHandle);
  if (animated) attachDocumentAnimations(document, allocateAnimationHandle);
  if (animated || pcb) for (const record of document.blockRecords.entries()) attachEntities(record.entities);

  // The handles of the entities a complex line style explodes into (D24, S2): a range above the drawing's seed, reserved
  // before the header is written, which holds the seed. A drawing with no such style reserves nothing, so its file is the
  // writer's own.
  const reports: Notification[] = [];
  const exploding = options.explodeLineStyles !== false && hasComplexLineStyle(document);
  let nextHandle = document.header.handleSeed;
  if (exploding) document.header.handleSeed += EXPLODE_HANDLES;
  const explode = (entities: readonly Entity[]): Entity[] => {
    if (!exploding) return [];
    const { added, skipped } = explodeLineStyles(partial, entities, () => nextHandle++);
    for (const typeName of skipped) reports.push(new Notification(NotificationType.Warning, `The geometry of a line style was not written for every ${typeName} that has it.`));
    return added;
  };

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
    // The other blocks' entities were given theirs above; the layouts' came with their cells.
    if (animated || pcb) for (const record of document.blockRecords.entries()) if (source.layouts.has(keyOf(record.handle))) attachEntities(record.entities);
    for (const record of document.blockRecords.entries()) permuteInMemory(record);
    for (const record of document.blockRecords.entries()) record.entities.push(...explode([...record.entities]));
    const written = writeDwg(document, new DwgWriterConfiguration());
    await emit(written.data);
    return { bytes, notifications: [...written.notifications, ...reports] };
  }

  const writer = new DxfPartWriter(document, options.format === 'dxf-binary', mercatorDxfConfiguration());
  // The draw order of the layouts' entities, which leave memory with their cells: kept as (position, handle, class, sort
  // handle) and put back in the table before OBJECTS.
  const drawn = new Map<BlockRecord, DrawnEntity[]>();

  // A VIEWPORT's id (group 69) is its place among its layout's viewports, and 1 is the paper's own: a reader takes a view with id 1
  // for the paper. The writer counts them in `block.entities`, which held only the cell being written, and nothing at all while it was
  // written, so every view went out with id 1 (annotation PRD D40). A sheet's viewports are listed first, by their places in the sheet
  // ("$k", `SheetViewports`): the sheet's cells are read twice, the model's (which holds no viewport) once.
  const viewportsOf = async (block: BlockRecord): Promise<SheetViewports> => {
    const found = new SheetViewports();
    if (/^\*model_space$/i.test(block.name)) return found;
    for (const name of source.layouts.get(keyOf(block.handle)) ?? []) {
      check();
      found.noteAll(await source.cell(name));
    }
    return found;
  };

  // One layout's cells, an entity at a time written by `write` and forgotten with its cell.
  const stream = async (block: BlockRecord, write: (entities: Entity[]) => Uint8Array): Promise<void> => {
    const viewports = await viewportsOf(block);
    for (const name of source.layouts.get(keyOf(block.handle)) ?? []) {
      check();
      const records = [...(await source.cell(name))];
      check();
      partial.load(records);
      const entities = block.entities;
      if (animated || pcb) attachEntities(entities);
      // While the cell is written, the list holds the sheet's viewports in their places: the cell's own, and stand-ins for the others.
      const loaded = viewports.size === 0 ? null : new Map(entities.map((entity) => [entity.handle, entity]));
      block.entities = loaded === null ? [] : viewports.list(loaded);
      await emit(write([...entities, ...explode(entities)]));
      block.entities = [];
      if (ownTable(block) !== null) {
        for (const [handle, record] of records) {
          const place = record['$k'];
          if (typeof place !== 'number') continue;
          const order = record['$d'];
          const sorted = Array.isArray(order) && typeof order[0] === 'number' && typeof order[1] === 'number';
          let list = drawn.get(block);
          if (list === undefined) drawn.set(block, (list = []));
          list.push({ handle: parseInt(handle, 16), className: record.$t, place, position: sorted ? (order[0] as number) : null, sortHandle: sorted ? (order[1] as number) : null });
        }
      }
      partial.remove(records.map(([handle]) => handle));
      cellDone();
    }
  };

  for (const record of document.blockRecords.entries()) if (!isModelOrPaper(record) && !source.layouts.has(keyOf(record.handle))) permuteInMemory(record);
  await emit(writer.start());
  const records = document.blockRecords.entries();
  for (const record of records) {
    await emit(writer.blockStart(record));
    if (isModelOrPaper(record)) {
      // Its entities are written in ENTITIES, after every block.
    } else if (source.layouts.has(keyOf(record.handle))) {
      await stream(record, (entities) => writer.blockEntities(entities));
    } else {
      await emit(writer.blockEntities([...record.entities, ...explode(record.entities)]));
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
    const handles = permutedSortHandles(list);
    if (handles !== null) {
      table.sorters = list.map((entity, index) => new Sorter(stubOf(entity.className, entity.handle) as Entity, handles.get(index)!));
      continue;
    }
    const held = list.filter((entity) => entity.sortHandle !== null).sort((a, b) => a.position! - b.position!);
    table.sorters = [...held.map((entity) => new Sorter(stubOf(entity.className, entity.handle) as Entity, entity.sortHandle!)), ...table.sorters];
  }
  await emit(writer.finish());
  return { bytes, notifications: [...writer.notifications, ...reports] };
}

/** A block record's own draw order table, if it has one. */
const ownTable = (block: BlockRecord): SortEntitiesTable | null => {
  const table = block.xDictionary?.get(sortEntitiesTableEntryName);
  return table instanceof SortEntitiesTable && (table.blockOwner === null || table.blockOwner === block || table.blockOwner.handle === block.handle) ? table : null;
};

/**
 * A block whose entities are in memory: its table is rewritten in the form AutoCAD writes when it holds a zero, a tie or a foreign key
 * (draw-order-export.ts); otherwise it is left as it is.
 */
function permuteInMemory(block: BlockRecord): void {
  const table = ownTable(block);
  if (table === null || block.entities.length === 0) return;
  const first = new Map<number, number>();
  for (const sorter of table.sorters) {
    const handle = sorter.entity?.handle ?? 0;
    if (handle !== 0 && !first.has(handle)) first.set(handle, sorter.sortHandle);
  }
  const entries: OrderEntry[] = block.entities.map((entity, place) => ({ handle: entity.handle, place, sortHandle: first.get(entity.handle) ?? null }));
  const handles = permutedSortHandles(entries);
  if (handles === null) return;
  table.sorters = block.entities.map((entity, index) => new Sorter(entity, handles.get(index)!));
}

/** The handles an export reserves for exploded line styles: the cap, rounded up to a power of two. */
const EXPLODE_HANDLES = 2 ** 20;

/** The handles an export reserves for the animation's XRecords and their dictionaries (two for a shape): room for 500 000 animated shapes. */
const ANIMATION_HANDLES = 2 ** 20;

/** The handles an export reserves for the PCB data's XRecords, dictionaries and placeholder geometry (four for a PCB entity). */
const PCB_HANDLES = 2 ** 21;

/** Whether any linetype names the block of a complex line style (MERCATOR_STYLE `shape`). */
function hasComplexLineStyle(document: CadDocument): boolean {
  return document.lineTypes.entries().some((lineType) => typeof readKeyValues(lineType, STYLE_APP).get('shape') === 'string');
}

/** A drawing's own version, for the dialog's default (null when the head names none this build knows). */
export function drawingVersion(head: CadRecords): number | null {
  const version = PartialDocument.open(head).document.header.version as number;
  return version > 0 ? version : null;
}

export type { CadDocument };
