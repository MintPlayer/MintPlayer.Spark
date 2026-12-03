import { Entity, PartialDocument, type CadDocument, type CadRecords, type RecordObject } from '@mintplayer/mercator-cad';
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
 */
export class CellSceneBuilder {
  /** What the last batch took, in milliseconds: opening the head, loading the blocks, loading its cells, drawing. */
  readonly timings = { openMs: 0, blocksMs: 0, cellsMs: 0, drawMs: 0 };
  /** The documents opened so far. */
  opened = 0;
  private partial: PartialDocument | null = null;
  private readonly loaded = new Set<string>();
  private records = 0;

  constructor(
    private readonly head: CadRecords,
    private readonly blocks: CellRecords,
    private readonly options: SceneOptions = {},
    private readonly maxRecords = MAX_LOADED_RECORDS,
  ) {}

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
    this.timings.openMs = 0;
    this.timings.blocksMs = 0;
    let at = performance.now();
    if (this.partial === null || this.records > this.maxRecords) {
      this.partial = PartialDocument.open(this.head);
      this.opened++;
      this.loaded.clear();
      this.records = 0;
      this.timings.openMs = performance.now() - at;
      at = performance.now();
      this.partial.load(this.blocks);
      this.timings.blocksMs = performance.now() - at;
      at = performance.now();
    }
    const partial = this.partial;
    for (const { key, records } of cells) {
      if (this.loaded.has(key)) continue;
      partial.load(records);
      this.loaded.add(key);
      this.records += records.length;
    }
    const entities = cells.map(({ records: cell }) => {
      const placed: [string, Entity, number][] = [];
      for (const [handle, record] of cell) {
        const place = record['$k'];
        if (typeof place !== 'number') continue;
        const entity = partial.object(handle);
        if (entity instanceof Entity) placed.push([handle, entity, place]);
      }
      placed.sort((a, b) => a[2] - b[2]);
      return placed.map(([handle, entity]): [string, Entity] => [handle, entity]);
    });
    this.timings.cellsMs = performance.now() - at;
    return { document: partial.document, entities };
  }
}

/** A cell's body: gzip'd lines of `[handle, record]`, as the server stores it (`Accept: application/gzip`). */
export async function readCellRecords(gzipped: BlobPart): Promise<CellRecords> {
  const stream = new Blob([gzipped]).stream().pipeThrough(new DecompressionStream('gzip'));
  const text = await new Response(stream).text();
  const records: CellRecords = [];
  for (const line of text.split('\n')) if (line.length > 0) records.push(JSON.parse(line) as [string, RecordObject]);
  return records;
}
