import {
  applyOperations,
  BlockRecord,
  Entity,
  entityRecordHandles,
  headerWith,
  PartialDocument,
  referenceKey,
  type CadDocument,
  type CadObject,
  type CadRecords,
  type Operation,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { buildScene, type Scene, type SceneOptions } from './scene';

/** A cell's records as its body holds them: one `[handle, record]` per line. */
export type CellRecords = [handle: string, record: RecordObject][];

/** A cell to draw: a key that names it among the batches, and its records. */
export interface KeyedCellRecords {
  key: string;
  records: CellRecords;
}

/** 200,000 records: about what a batch of B primitives loads (§5.16), which the import's raster pass holds. */
export const MAX_LOADED_RECORDS = 200_000;

/**
 * The scenes of a layout's cells, a batch at a time (D33, PRD §5.17): the viewer's worker draws each cell into a scene
 * of its own, so the page holds and lets go of each cell apart.
 *
 * The builder keeps one document: the head, the blocks' records (parsed once, by the caller) and the cells the batches
 * loaded. Loading the blocks is what costs (177–450 ms a batch on the largest DWG, against 8–47 ms for the head,
 * measured 2026-12-03), so they load once. A cell it holds is drawn again without loading it twice. Past `maxRecords`
 * loaded, the next batch opens a new document: what a viewer has seen never piles up, nor does the merge of each load
 * into its block's list, which grows with what the list holds. Each cell's own entities are drawn, in their places'
 * order.
 *
 * It holds the edit layer too (PRD §5.33): the records the session's commands put, and the ones they removed. A document
 * it opens has them in the head's and the blocks' place (`currentRecords`), and a cell's load leaves out every record they
 * stand for. Their entities are drawn apart from the cells', into a scene the page draws over the rasters.
 */
export class CellSceneBuilder {
  /** What the last batch took, in milliseconds: opening the head, loading the blocks, loading its cells, drawing. */
  readonly timings = { openMs: 0, blocksMs: 0, cellsMs: 0, drawMs: 0 };
  /** The documents opened so far. */
  opened = 0;
  private partial: PartialDocument | null = null;
  // Whether somebody keeps `partial` as it is (`hold`): the next command opens another document.
  private held = false;
  private readonly loaded = new Set<string>();
  private records = 0;
  // The edit layer by handle: the record a command put, or null for one it removed.
  private readonly edits = new Map<string, RecordObject | null>();
  // A cell's records by handle, for who takes many entities from one cell (`entityRecords`).
  private readonly handled = new WeakMap<CellRecords, ReadonlyMap<string, RecordObject>>();
  // The head's document record, as the session's header operations left it.
  private headDocument: RecordObject;
  /**
   * Whether an entity is hidden (HIDEOBJECTS, §5.41): a view state the worker sets. A hidden entity is loaded as any, but
   * left out of what is drawn and of the snaps' entities; a cell is drawn again after the state changes.
   */
  hidden: (handle: string) => boolean = () => false;

  constructor(
    private readonly head: CadRecords,
    private readonly blocks: CellRecords,
    private readonly options: SceneOptions = {},
    private readonly maxRecords = MAX_LOADED_RECORDS,
  ) {
    this.headDocument = head.document;
  }

  /**
   * The head and the blocks' records as the session's edits left them. A document opened beside this one (a raster drawn
   * after a save, a layout's viewports, an export) opens with these, never with the head as the drawing was opened: a cell
   * saved since can refer to a layer, a block or an application id made since, and would find nothing (surveying PRD S2).
   * `inCell` says which of the edits' records come with a layout's cell; without it every edit is taken.
   */
  currentRecords(inCell?: (handle: string) => boolean): { head: CadRecords; blocks: CellRecords } {
    const records = new Map(this.head.records);
    const blocks = new Map(this.blocks);
    for (const [handle, record] of this.edits) {
      if (inCell?.(handle) === true) continue;
      const home = blocks.has(handle) ? blocks : records;
      if (record === null) home.delete(handle);
      else home.set(handle, record);
    }
    return { head: { ...this.head, document: this.headDocument, records }, blocks: [...blocks] };
  }

  /** One scene per cell, in the order given. */
  build(cells: readonly KeyedCellRecords[]): Scene[] {
    const { document, entities } = this.entities(cells);
    const at = performance.now();
    const scenes = entities.map((placed) => buildScene(document, this.options, placed.map(([, entity]) => entity)));
    this.timings.drawMs = performance.now() - at;
    return scenes;
  }

  /**
   * Each cell's own entities with their handles, in their places' order, and the document that holds them: what the
   * viewer's snaps are drawn from (§5.24). The cells are loaded as `build` loads them.
   */
  entities(cells: readonly KeyedCellRecords[]): { document: CadDocument; entities: [string, Entity][][] } {
    const at = performance.now();
    const partial = this.load(cells);
    const entities = cells.map(({ records: cell }) => {
      const placed: [string, Entity, number][] = [];
      for (const [handle, record] of this.own(cell)) {
        const place = record['$k'];
        if (typeof place !== 'number') continue;
        const entity = partial.object(handle);
        if (entity instanceof Entity && !this.hidden(handle)) placed.push([handle, entity, place]);
      }
      placed.sort((a, b) => a[2] - b[2]);
      return placed.map(([handle, entity]): [string, Entity] => [handle, entity]);
    });
    this.timings.cellsMs = performance.now() - at - this.timings.openMs - this.timings.blocksMs;
    return { document: partial.document, entities };
  }

  // A cell's records without those the edit layer stands for.
  private own(records: CellRecords): CellRecords {
    return this.edits.size === 0 ? records : records.filter(([handle]) => !this.edits.has(handle));
  }

  // The document with these cells in it: one it has already costs nothing.
  private load(cells: readonly KeyedCellRecords[]): PartialDocument {
    this.timings.openMs = 0;
    this.timings.blocksMs = 0;
    let at = performance.now();
    if (this.partial === null || this.records > this.maxRecords) {
      const { head, blocks } = this.currentRecords();
      this.partial = PartialDocument.open(head);
      this.opened++;
      this.loaded.clear();
      this.records = 0;
      this.timings.openMs = performance.now() - at;
      at = performance.now();
      this.partial.load(blocks);
      this.timings.blocksMs = performance.now() - at;
    }
    const partial = this.partial;
    for (const { key, records } of cells) {
      if (this.loaded.has(key)) continue;
      partial.load(this.own(records));
      this.loaded.add(key);
      this.records += records.length;
    }
    return partial;
  }

  /** Whether it holds a cell, by its key: loaded into its document. */
  holds(key: string): boolean {
    return this.loaded.has(key);
  }

  /**
   * A loaded entity, and its records as they stand (§5.37): its own first, then what travels with it, each from the
   * edit layer where a command put one, or else from `cell`, the cell it came from (loaded here first if it isn't).
   * Null when the entity is not there: erased, or in neither. For many entities of a cell, give the same `records` each
   * time: they are looked through once.
   */
  entityRecords(handle: string, cell: KeyedCellRecords | null): { entity: Entity; records: [string, RecordObject][] } | null {
    this.load(cell === null ? [] : [cell]);
    return this.recordsIn(handle, cell?.records ?? null);
  }

  /**
   * The same for an entity of a block's definition: it is in no cell, as the blocks' records are loaded with the head. Given as a
   * cell they would be loaded a second time, which the document refuses.
   */
  definitionRecords(handle: string): { entity: Entity; records: [string, RecordObject][] } | null {
    this.load([]);
    return this.recordsIn(handle, this.blocks);
  }

  // A loaded entity and its records, each from the edit layer or else from `from`.
  private recordsIn(handle: string, from: CellRecords | null): { entity: Entity; records: [string, RecordObject][] } | null {
    const partial = this.partial!;
    const entity = partial.object(handle);
    if (!(entity instanceof Entity) || !partial.isLoaded(handle)) return null;
    const stored = from === null ? null : this.byHandle(from);
    const records: [string, RecordObject][] = [];
    for (const key of entityRecordHandles(entity)) {
      const record = this.edits.has(key) ? this.edits.get(key) : stored?.get(key);
      if (record === null || record === undefined) {
        if (key === handle) return null;
        continue;
      }
      records.push([key, record]);
    }
    return { entity, records };
  }

  private byHandle(records: CellRecords): ReadonlyMap<string, RecordObject> {
    let stored = this.handled.get(records);
    if (stored === undefined) this.handled.set(records, (stored = new Map(records)));
    return stored;
  }

  /**
   * Records copied out of the document (§5.37, M5b): objects of their own that refer to the document's, for a transform
   * to change; with `handles`, under new handles (a copy). See `PartialDocument.detached`.
   */
  detached(records: readonly (readonly [string, RecordObject])[], handles?: ReadonlyMap<string, number>): CadObject[] {
    this.entities([]);
    return this.partial!.detached(records, handles);
  }

  /** A loaded entity by its handle, as the document holds it now; null when it isn't loaded. */
  entity(handle: string): Entity | null {
    const object = this.partial?.object(handle);
    return object instanceof Entity && this.partial!.isLoaded(handle) ? object : null;
  }

  /**
   * A record of the head or of a block's definition as it stands: the edit layer's where a command put one. Undefined for one
   * that is gone, or that only a layout's cell holds.
   */
  record(handle: string): RecordObject | undefined {
    const edited = this.edits.get(handle);
    if (edited !== undefined) return edited ?? undefined;
    return this.head.records.get(handle) ?? this.byHandle(this.blocks).get(handle);
  }

  /** Whether the edit layer stands for a record: a command put it, or removed it. */
  isEdited(handle: string): boolean {
    return this.edits.has(handle);
  }

  /** The entities of a block's definition with their records as they stand, in their places' order. */
  blockEntities(block: string): { handle: string; records: [string, RecordObject][] }[] {
    this.load([]);
    const record = this.partial!.object(block);
    if (!(record instanceof BlockRecord)) return [];
    return record.entities.flatMap((entity) => {
      const handle = entity.handle.toString(16).toUpperCase();
      const found = this.recordsIn(handle, this.blocks);
      return found === null ? [] : [{ handle, records: found.records }];
    });
  }

  /**
   * The document as it stands, which the next command leaves as it is and opens another one: who keeps this one can compare
   * what a definition drew before that command with what it draws after it (library update PRD S4).
   */
  hold(): PartialDocument {
    const partial = this.load([]);
    this.held = true;
    return partial;
  }

  /** Applies a command's operations, or its inverses, to the edit layer and to the open document (D12). */
  apply(operations: readonly Operation[]): void {
    const again = this.partial !== null && (this.held || operations.some((operation) => this.redefines(operation)));
    // A block's record put ahead of its command (`StylesHost.prepare`) comes a second time with it: the document has it.
    const news = this.partial === null || again ? operations : operations.filter((operation) => !this.hasBlock(operation));
    // A header operation (styles PRD D29, D37) has no record: the head's document takes it, and the open one below.
    for (const operation of operations) {
      if (operation.op === 'header') this.headDocument = headerWith(this.headDocument, operation);
      else this.edits.set(operation.handle, operation.op === 'put' ? operation.record : null);
    }
    if (this.partial === null) return;
    if (!again) {
      applyOperations(this.partial, news);
      return;
    }
    // Every INSERT of a block holds the block record's object, and the record put again is another one: the document is
    // opened again from the records, so each INSERT finds the new definition (library update PRD S4).
    this.partial = null;
    this.held = false;
    this.load([]);
  }

  // Whether an operation puts a block's record that the open document has already, as the edit layer holds it.
  private hasBlock(operation: Operation): boolean {
    return operation.op === 'put' && operation.record.$t === 'BlockRecord' && this.edits.get(operation.handle) === operation.record && this.partial!.isLoaded(operation.handle);
  }

  // Whether an operation puts the record of a block again that is there: its definition is replaced. A layout's record is
  // put for its draw order, and nothing inserts it.
  private redefines(operation: Operation): boolean {
    if (operation.op !== 'put' || operation.record.$t !== 'BlockRecord' || !this.partial!.isLoaded(operation.handle) || this.hasBlock(operation)) return false;
    return !/^\*(model|paper)_space/i.test(String(operation.record['name']));
  }

  /**
   * The edit layer's entities of a block record (its handle, as the records write it) with their handles, in their
   * places' order, and the document that holds them: the edit layer's snaps (§5.33).
   */
  editEntities(owner: string): { document: CadDocument; entities: [string, Entity][] } {
    const { document } = this.entities([]);
    const partial = this.partial!;
    const ownerHandle = parseInt(owner, 16);
    const placed: [string, Entity, number][] = [];
    for (const [handle, record] of this.edits) {
      const place = record?.['$k'];
      if (typeof place !== 'number') continue;
      const entity = partial.object(handle);
      if (entity instanceof Entity && entity.owner?.handle === ownerHandle && !this.hidden(handle)) placed.push([handle, entity, place]);
    }
    placed.sort((a, b) => a[2] - b[2]);
    return { document, entities: placed.map(([handle, entity]): [string, Entity] => [handle, entity]) };
  }

  /**
   * The places (`$k`) of the entities of a block record that are drawn with a cell's (§5.41), hidden ones too: the cell's
   * own entities and the edit layer's, the edit layer's record standing for the cell's. What DRAWORDER moves among.
   */
  placesOf(owner: string, cell: CellRecords | null): { handle: string; place: number }[] {
    const places = new Map<string, number>();
    const ownedBy = (record: RecordObject) => referenceKey(record['owner']) === owner;
    for (const [handle, record] of cell ?? []) {
      const edited = this.edits.has(handle) ? this.edits.get(handle) : record;
      if (edited !== null && edited !== undefined && typeof edited['$k'] === 'number' && ownedBy(edited)) places.set(handle, edited['$k']);
    }
    for (const [handle, record] of this.edits) {
      if (record !== null && typeof record['$k'] === 'number' && ownedBy(record)) places.set(handle, record['$k']);
    }
    return [...places].map(([handle, place]) => ({ handle, place }));
  }

  /** The edit layer's scene of a block record: what the page draws over its cells and rasters (§5.33). */
  buildEdits(owner: string): Scene {
    const { document, entities } = this.editEntities(owner);
    return buildScene(document, this.options, entities.map(([, entity]) => entity));
  }
}

/** A cell's body: gzip'd lines of `[handle, record]`, as the server stores it (`Accept: application/gzip`). */
export async function readCellRecords(gzipped: BlobPart): Promise<CellRecords> {
  const records: CellRecords = [];
  for (const line of (await readCellText(gzipped)).split('\n')) if (line.length > 0) records.push(JSON.parse(line) as [string, RecordObject]);
  return records;
}

/** A text as `readCellText` reads it: what the browser keeps beside a cell. */
export function gzipText(text: string): Promise<ArrayBuffer> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}

/** A cell's lines as text, for who needs only some of its records (`surveyOfCell`). */
export function readCellText(gzipped: BlobPart): Promise<string> {
  return new Response(new Blob([gzipped]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
