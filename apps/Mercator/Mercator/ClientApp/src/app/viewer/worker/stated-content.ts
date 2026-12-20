import { boardById, PcbConnectionKind, PcbLayerRole, type CadDocument, type PcbBoard } from '@mintplayer/mercator-cad';
import { DrawContext, entityBounds } from '@mintplayer/mercator-render';
import { isPcbDesign } from '@mintplayer/mercator-snap';
import type { StatedBoard, StatedConnection, StatedContent, StatedDesign } from '../annotate/annotation.protocol';
import type { StylesHost } from '../styles/styles-host';
import { statedLinks } from './document-links';
import { boardOwner, boardWants, designPlan, type ImplementationPlan } from './pcb-board';
import { ownerEntities } from './pcb-board-items';

// What a drawing holds, as its editor states it to the server (docs/mercator_multi_board_PRD.md D27): the server reads no content (D32), and the project
// page shows a design's boards and what joins them. It goes with the saves, as the links do. A design that was never stated, such as one that was
// imported, is stated once when a tab that may edit it opens it.

interface Size {
  readonly width: number;
  readonly height: number;
}

const NO_SIZE: Size = { width: 0, height: 0 };

/** Hundredths of a millimetre: nobody reads more on a card, and a rounding is no change. */
const rounded = (value: number): number => Math.round(value * 100) / 100;

/** The box round a board's outline. */
async function sizeOf(host: StylesHost, document: CadDocument, owner: string): Promise<Size> {
  const context = new DrawContext(document);
  let box: readonly number[] | null = null;
  for (const { entity } of (await ownerEntities(host, owner)).values()) {
    if (entity.layer?.pcb?.role !== PcbLayerRole.Outline) continue;
    const own = entityBounds(entity, context);
    if (own !== null) box = box === null ? own : [Math.min(box[0], own[0]), Math.min(box[1], own[1]), Math.max(box[2], own[2]), Math.max(box[3], own[3])];
  }
  return box === null ? NO_SIZE : { width: rounded(box[2] - box[0]), height: rounded(box[3] - box[1]) };
}

/** The connections of an implementation: none while it has one board. */
const connectionsOf = ({ wiring }: ImplementationPlan): StatedConnection[] =>
  (wiring?.plan.connections ?? []).map((connection) => ({
    id: connection.id,
    name: connection.name,
    cable: connection.kind === PcbConnectionKind.Ribbon,
    pins: connection.pins,
    signals: connection.contacts.filter(({ net }) => net !== 0).length,
    boards: [...new Set(connection.plugs.flatMap(({ part }) => wiring!.plugs.get(part)?.plug.board ?? []))],
  }));

export class ContentStatement {
  /** The boards' sizes by their space: reading a whole board for it is not for every save. */
  private readonly sizes = new Map<string, Size>();
  /** The design as the server has it; null when this tab can't know, as after another tab's save. */
  private known: string | null;
  private first = true;

  constructor(stored: StatedDesign | null | undefined) {
    this.known = stored === null || stored === undefined ? null : JSON.stringify(stored);
  }

  /** The save it went with was not stored: the next one says it again. */
  failed(): void {
    this.known = null;
  }

  /** These cells changed, by a save of this tab or another one. `another`: its tab stated what it made of the design. */
  changed(cells: Iterable<string>, another = false): void {
    for (const cell of cells) this.sizes.delete(cell.slice(0, cell.indexOf(':')));
    if (another) this.known = null;
  }

  /** What goes with a save that is made now. */
  async with(host: StylesHost): Promise<StatedContent> {
    this.first = false;
    const { document } = host.view.builder.entities([]);
    return { links: statedLinks(document), design: await this.news(host, document) };
  }

  /** The first time this tab may edit the design: what the server does not know of it yet. Null when it knows, and for any other drawing. */
  async missing(host: StylesHost): Promise<StatedContent | null> {
    if (!this.first) return null;
    this.first = false;
    const design = await this.news(host, host.view.builder.entities([]).document);
    return design === null ? null : { links: null, design };
  }

  /** The design, when it is another one than the server has. */
  private async news(host: StylesHost, document: CadDocument): Promise<StatedDesign | null> {
    const design = await this.designNow(host, document);
    if (design === null) return null;
    const text = JSON.stringify(design);
    if (text === this.known) return null;
    this.known = text;
    return design;
  }

  private async designNow(host: StylesHost, document: CadDocument): Promise<StatedDesign | null> {
    const design = document.header.pcb;
    if (design === null || !isPcbDesign(document)) return null;
    const all = await designPlan(host, document, design);
    const boards: StatedBoard[] = [];
    const connections: StatedConnection[] = [];
    for (const own of all.implementations) {
      const { implementation, footprints } = own;
      for (const id of [...implementation.boards].sort((a, b) => a - b)) {
        const board: PcbBoard | null = boardById(design, id);
        if (board === null) continue;
        const wants = boardWants(design, all, board);
        const sent = wants?.waiting.filter((part) => part.sent).length ?? 0;
        const { width, height } = await this.size(host, document, board);
        boards.push({
          id,
          name: board.name,
          implementation: implementation.id,
          implementationName: implementation.name,
          width,
          height,
          parts: [...footprints.values()].filter((footprint) => footprint.board === board).length,
          unplaced: board.frozen ? 0 : sent,
          frozen: board.frozen,
          waiting: board.frozen ? (wants?.changes ?? 0) + sent : 0,
        });
      }
      const here = new Set(boards.map(({ id }) => id));
      connections.push(...connectionsOf(own).map((connection) => ({ ...connection, boards: connection.boards.filter((id) => here.has(id)) })));
    }
    return { boards, connections };
  }

  private async size(host: StylesHost, document: CadDocument, board: PcbBoard): Promise<Size> {
    const owner = boardOwner(document, board);
    if (owner === null) return NO_SIZE;
    const known = this.sizes.get(owner);
    if (known !== undefined) return known;
    const size = await sizeOf(host, document, owner);
    this.sizes.set(owner, size);
    return size;
  }
}
