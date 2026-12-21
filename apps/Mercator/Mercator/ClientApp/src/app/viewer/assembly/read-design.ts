import { fromRecords, PcbConnectionKind, type CadDocument, type CadRecords, type Entity, type PcbBoard, type RecordObject, type PcbConnection, type PcbDesign, type PcbImplementation } from '@mintplayer/mercator-cad';
import { boardBody, type BoardBody, type Stacked } from '@mintplayer/mercator-enclosure';
import { connectorFamily, type FabBoard } from '@mintplayer/mercator-pcb';
import type { Board3DFacts, PcbMarker } from '../annotate/annotation.protocol';
import { workerFonts } from '../fonts/drawing-fonts';
import type { StylesHost } from '../styles/styles-host';
import { board3dFacts } from '../worker/pcb-board-3d';
import { pcbFabBoard } from '../worker/pcb-fab-board';
import { pcbDrc } from '../worker/pcb-board-view';
import { pcbCheck } from '../worker/pcb-check';
import type { AssemblyDrawing, DesignChecks } from './assembly.protocol';

// A design's boards for 3D, from its records alone (docs/mercator_multi_board_PRD.md §8.4): nothing of it is open here. The board's readers are those of
// the editor's worker. They take the drawing that is open there; a document that is whole stands in for it.

const hexOf = (entity: Entity): string => entity.handle.toString(16).toUpperCase();

/**
 * The little of an open drawing that reading a board and checking the design take, of a document that nobody edits. Everything is in the
 * document, so there is no cell to read: each space holds what it holds, as an edit layer does.
 */
function closedDrawing(records: CadRecords, document: CadDocument): StylesHost {
  const spaces = document.blockRecords.entries();
  const entitiesOf = (owner: string) => {
    const space = spaces.find((block) => block.handle.toString(16).toUpperCase() === owner);
    return (space?.entities ?? []).map((entity) => [hexOf(entity), entity] as const);
  };
  const byHandle = new Map(spaces.flatMap(({ entities }) => entities.map((entity) => [hexOf(entity), entity] as const)));
  const shape = (handle: string) => ({ entity: byHandle.get(handle)!, records: [[handle, records.records.get(handle)!]] as [string, RecordObject][] });
  const view = {
    cells: [],
    cellVersions: new Map(),
    // The placed parts are read from every space (`placedCopies`); a closed drawing names only them, as the worker's scan of the cells' text does.
    layoutOwners: spaces.map((space) => space.handle.toString(16).toUpperCase()),
    builder: {
      entities: () => ({ document, entities: [] }),
      editEntities: (owner: string) => ({ entities: entitiesOf(owner) }),
      placesOf: (owner: string) => entitiesOf(owner).flatMap(([handle, entity]) => (entity.pcb?.part ? [{ handle }] : [])),
      record: (handle: string) => records.records.get(handle),
      detached: (found: readonly [string, RecordObject][]) => [byHandle.get(found[0][0])],
    },
    parts: { holds: () => false, leavesAlone: () => false },
    fonts: workerFonts(),
  };
  return {
    view,
    cellRecords: async () => [],
    readShapes: async (entities: readonly { readonly handle: string }[]) => entities.map(({ handle }) => shape(handle)),
  } as unknown as StylesHost;
}

/** Where a cable or a stack goes into a connector, on its board. */
export interface PlugOnBoard {
  readonly x: number;
  readonly y: number;
  /** The end of its body, away from the board. */
  readonly top: number;
  readonly below: boolean;
  /** From its first pin along its length. */
  readonly along: readonly [number, number];
  /** The way out of its side, for a flat cable. */
  readonly out?: readonly [number, number];
}

export interface BoardIn3D {
  readonly board: PcbBoard;
  readonly fab: FabBoard;
  readonly facts: Board3DFacts;
  readonly body: BoardBody;
}

export class DesignIn3D {
  readonly key: string;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly design: PcbDesign | null;
  private readonly document: CadDocument;
  private readonly host: StylesHost;
  private readonly read = new Map<number, Promise<BoardIn3D>>();
  private checked: Promise<DesignChecks> | null = null;

  constructor({ key, id, name, version, records }: AssemblyDrawing) {
    this.key = key;
    this.id = id;
    this.name = name;
    this.version = version;
    this.document = fromRecords(records);
    this.design = this.document.header.pcb;
    this.host = closedDrawing(records, this.document);
  }

  /** Names how a board looks: another state of the design can look different. */
  lookOf(board: number): string {
    return `${this.key}/${board}@${this.version}`;
  }

  board(board: PcbBoard): Promise<BoardIn3D> {
    let read = this.read.get(board.id);
    if (read === undefined) this.read.set(board.id, (read = this.readBoard(board)));
    return read;
  }

  /** What the design's checks find on each board, as its own page finds it (D50, §8.7): once for this state of the design. */
  checks(): Promise<DesignChecks> {
    return (this.checked ??= this.check());
  }

  private async check(): Promise<DesignChecks> {
    const design = this.design;
    if (design === null) return { design: this.key, boards: [] };
    const own = await pcbCheck(this.host);
    const boards: { board: number; markers: PcbMarker[] }[] = [];
    for (const board of design.boards) boards.push({ board: board.id, markers: [...own.filter((marker) => marker.board === board.id), ...(await pcbDrc(this.host, this.document, design, board))] });
    return { design: this.key, boards };
  }

  private async readBoard(board: PcbBoard): Promise<BoardIn3D> {
    const design = this.design!;
    let fab = await pcbFabBoard(this.host, this.document, design, board, '');
    // A text that was laid out with a stand-in is laid out again with its own font.
    const before = workerFonts().arrived;
    await workerFonts().settled();
    if (workerFonts().arrived !== before) fab = await pcbFabBoard(this.host, this.document, design, board, '');
    const facts = { ...(await board3dFacts(this.host, this.document, design, board, fab)) };
    return { board, fab, facts, body: boardBody(fab, facts.board, new Set([...this.plugsOf(board.id), ...this.pinHeaders()])) };
  }

  /** The connectors on a board that go to another board, by their designators. */
  private plugsOf(board: number): string[] {
    return this.design!.implementations.flatMap(({ connections }) => connections.flatMap(({ plugs }) => plugs.filter((plug) => plug.board === board).map(({ designator }) => designator)));
  }

  /** Bare pins are for wires inside the case: they never come out by themselves. */
  private pinHeaders(): string[] {
    const { components } = this.design!;
    const bare = new Set(components.flatMap(({ id, footprints }) => footprints.filter(({ body }) => body?.family === 'header').map(({ block }) => `${id}/${block}`)));
    if (bare.size === 0) return [];
    return this.document.blockRecords
      .entries()
      .flatMap(({ entities }) => entities)
      .flatMap((entity) => {
        const part = entity.pcb?.part;
        return part != null && bare.has(`${part.component}/${part.footprint}`) ? [part.designator] : [];
      });
  }
}

/** How far apart two boards that are plugged together stand: what the connection says, else its family's. */
const heightOf = ({ height, family }: PcbConnection): number => (height > 0 ? height : connectorFamily(family).height);

/** The boards of an implementation that are plugged into each other, as the case's library takes them. */
export function stacksOf(design: string, { stacks, connections }: PcbImplementation): Stacked[] {
  return stacks.map(({ id, boards }) => {
    const mine = connections.filter((connection) => connection.kind === PcbConnectionKind.Stacked && connection.stack === id);
    const places = new Map(boards.map(({ board }, at) => [board, at]));
    return {
      design,
      boards: boards.map(({ board, flipped, dx, dy }, at) => {
        // Every connection that goes through the gap holds the two apart; the highest decides.
        const through = mine.filter(({ plugs }) => {
          const levels = plugs.flatMap((plug) => places.get(plug.board) ?? []);
          return levels.some((level) => level <= at) && levels.some((level) => level > at);
        });
        return { board, flipped, dx, dy, gap: through.length === 0 ? connectorFamily('').height : Math.max(...through.map(heightOf)) };
      }),
    };
  });
}

/** Where a cable goes into a connector; null when the board doesn't have it yet. `flat`: it goes in at the side, away from the pads. */
export function plugOnBoard({ fab, body }: BoardIn3D, designator: string, flat = false): PlugOnBoard | null {
  const connector = body.connectors.find((one) => one.designator === designator);
  if (connector === undefined) return null;
  const [x0, y0, x1, y1] = connector.box;
  const pins = fab.pads.filter((pad) => pad.designator === designator && pad.number !== '').sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true }));
  const [first, last] = [pins[0], pins[pins.length - 1]];
  const lengthways = x1 - x0 >= y1 - y0;
  const ahead = first === undefined || last === undefined ? 1 : Math.sign(lengthways ? last.x - first.x : last.y - first.y) || 1;
  const below = fab.parts.find((part) => part.designator === designator)?.side === 1;
  if (flat && first !== undefined && last !== undefined) {
    const upright = Math.abs(last.y - first.y) >= Math.abs(last.x - first.x);
    const [x, y, top] = [(x0 + x1) / 2, (y0 + y1) / 2, (connector.z0 + connector.z1) / 2];
    const way = Math.sign(upright ? x - first.x : y - first.y) || 1;
    if (upright) return { x: way > 0 ? x1 : x0, y, top, below, along: [0, Math.sign(last.y - first.y) || 1], out: [way, 0] };
    return { x, y: way > 0 ? y1 : y0, top, below, along: [Math.sign(last.x - first.x) || 1, 0], out: [0, way] };
  }
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, top: below ? connector.z0 : connector.z1, below, along: lengthways ? [ahead, 0] : [0, ahead] };
}
