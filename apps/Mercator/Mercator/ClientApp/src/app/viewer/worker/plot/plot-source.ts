import { PartialDocument, type BlockRecord, type CadDocument, type CadRecords, type Entity } from '@mintplayer/mercator-cad';
import { entitiesInOrder, type CellRecords } from '@mintplayer/mercator-render';
import { documentSource, type PlotSource } from '@mintplayer/mercator-plot';

// A plot reads the whole drawing without holding it (annotation PRD D13, M7; Mercator PRD D32, D33): the head and the blocks' records are
// in memory, and each layout's entities come from its cells one after another, are given to the plot, and leave memory with their cell.
// What the plot holds at once is one cell. A drawing with edits that are not saved plots what the screen shows (the same rule as an
// export, with the difference that an export leaves the unsaved edits out): the session's edits are in the head and the blocks, and the
// edited records of a layout are the last "cell".

/** What the plot needs of the open drawing. The worker's `plotHost(view)` makes one (see `plot-wiring.md`). */
export interface PlotHost {
  /** The drawing's key, for the files of its pictures. */
  readonly key: string;
  /** The drawing's scale 1:n (annotation PRD D29), which the weights of a model plot are drawn at. */
  drawingScale(): number;
  /** The head and the blocks' records with the session's edits in them; the layouts' entities are left to their cells. */
  head(): { head: CadRecords; blocks: CellRecords };
  /** The saved cells of each layout, by the layout's block record handle (upper case hex), in the order they are read. */
  layouts(): ReadonlyMap<string, readonly string[]>;
  /** A cell as the screen has it: the saved records, without those the session has edited. */
  cell(name: string): Promise<CellRecords>;
  /** The records of the layout the session added or changed and that no cell holds yet. */
  unsaved(owner: string): CellRecords;
}

export const blockKey = (block: BlockRecord): string => block.handle.toString(16).toUpperCase();

export interface OpenedPlot {
  readonly document: CadDocument;
  /** The plot's source: `extra` (images, underlay files, the drawing's scale) is merged in. */
  source(extra?: Partial<PlotSource>): PlotSource;
}

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The plot was cancelled.', 'AbortError');
};

/** Opens the drawing for a plot. A new one for every plot: it reads the edits as they are now. */
export function openForPlot(host: PlotHost): OpenedPlot {
  const { head, blocks } = host.head();
  const partial = PartialDocument.open(head);
  partial.load(blocks);
  const document = partial.document;
  const layouts = host.layouts();
  return {
    document,
    source: (extra = {}) => ({
      ...documentSource(document),
      async *entities(block: BlockRecord, signal?: AbortSignal): AsyncGenerator<Entity> {
        const owner = blockKey(block);
        const cells = layouts.get(owner);
        if (cells === undefined) {
          // A block definition: its entities are in the blocks' records, already loaded.
          for (const entity of entitiesInOrder(block)) yield entity;
          return;
        }
        for (const name of [...cells, null]) {
          throwIfAborted(signal);
          const records = name === null ? host.unsaved(owner) : await host.cell(name);
          if (records.length === 0) continue;
          throwIfAborted(signal);
          partial.load(records);
          try {
            // The block lists only this cell's entities now, in the drawing's draw order (SORTENTSTABLE).
            for (const entity of entitiesInOrder(block)) yield entity;
          } finally {
            partial.remove(records.map(([handle]) => handle));
          }
        }
      },
      ...extra,
    }),
  };
}
