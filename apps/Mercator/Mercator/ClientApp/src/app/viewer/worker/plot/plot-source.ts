import { PartEncoder, PartialDocument, type BlockRecord, type CadDocument, type CadRecords, type Entity } from '@mintplayer/mercator-cad';
import { entitiesInOrder, type CellRecords } from '@mintplayer/mercator-render';
import { documentSource, type PlotSource } from '@mintplayer/mercator-plot';
import { CellOrder, meets, ORDER_BUCKET } from './plot-order';

// A plot reads the whole drawing without holding it (annotation PRD D13, M7; Mercator PRD D32, D33): the head and the blocks' records are
// in memory, and each layout's entities come from its cells, in the drawing's draw order across all of them, in buckets (plot-order.ts).
// A drawing with edits that are not saved plots what the screen shows (the same rule as an export, with the difference that an export
// leaves the unsaved edits out): the session's edits are in the head and the blocks, and the edited records of a layout are the last "cell".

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
  /** The box of a saved cell (the world its records lie in, as the cell index has it); absent or null when it is not known: the cell is then always read. */
  cellBox?(name: string): readonly [number, number, number, number] | null;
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
  /** A copy of an entity the source gave, outside the drawing, that an animation frame may change (image export, M8). */
  detach(entity: Entity): Entity;
}

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The plot was cancelled.', 'AbortError');
};

/** Opens the drawing for a plot. A new one for every plot: it reads the edits as they are now. */
export function openForPlot(host: PlotHost, bucket = ORDER_BUCKET): OpenedPlot {
  const { head, blocks } = host.head();
  const partial = PartialDocument.open(head);
  partial.load(blocks);
  const document = partial.document;
  const layouts = host.layouts();
  const orders = new Map<string, Promise<CellOrder>>();
  const encoder = new PartEncoder();
  return {
    document,
    detach: (entity) => partial.detached(encoder.entity(entity, 0))[0] as Entity,
    source: (extra = {}) => ({
      ...documentSource(document),
      async *entities(block: BlockRecord, signal?: AbortSignal, window?: readonly [number, number, number, number]): AsyncGenerator<Entity> {
        const owner = blockKey(block);
        const cells = layouts.get(owner);
        if (cells === undefined) {
          // A block definition: its entities are in the blocks' records, already loaded.
          for (const entity of entitiesInOrder(block)) yield entity;
          return;
        }
        // The layout's cells and the edit layer (the last index), in the drawing's order across all of them (plot-order.ts). The light
        // pass is made once per plot; a window leaves out the cells whose box does not meet it (the edit layer's cell always counts).
        let order = orders.get(owner);
        if (order === undefined) {
          order = CellOrder.build(block, partial, cells.length + 1, async (index) => (index < cells.length ? host.cell(cells[index]) : host.unsaved(owner)), signal);
          orders.set(owner, order);
        }
        const found = await order;
        const boxes = window === undefined ? null : cells.map((name) => host.cellBox?.(name) ?? null);
        yield* found.entities((index) => boxes === null || index >= cells.length || meets(boxes[index], window!), signal, bucket);
      },
      ...extra,
    }),
  };
}
