import {
  boardCopperLayers,
  boardOfSpace,
  boardSpace,
  eraseCommand,
  footprintOfPart,
  headerCommand,
  implementationOf,
  Insert,
  PcbPad,
  PcbPadNet,
  recordValueOf,
  replaceCommand,
  type BlockRecord,
  type CadDocument,
  type Command,
  type Entity,
  type Layout,
  type PcbBoard,
  type PcbDesign,
  type PcbImplementation,
  type PcbNet,
  type PcbPart,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { Circuit, netlist, Schematic, type SchematicNet } from '@mintplayer/mercator-pcb';
import {
  BOARD_GRID,
  boardSync,
  DESIGNATOR_TAG,
  fillNewInsert,
  footprintOutline,
  footprintPadNets,
  isPcbDesign,
  PartBoards,
  planChanges,
  planNets,
  sheetsOf,
  type BoardPartFacts,
  type BoardSyncPlan,
  type NetFacts,
  type NetPlan,
  type SchematicPartFacts,
  type SyncSide,
  type TrayChoice,
} from '@mintplayer/mercator-snap';
import { DrawContext, entityBounds } from '@mintplayer/mercator-render';
import type { PcbBoardState, PcbPartPlace, PcbTrayPart } from '../annotate/annotation.protocol';
import { placedCopies, type PlacedCopy } from '../styles/placed-copies';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { numberInsert } from './annotation-modify';
import { ownerEntities } from './pcb-board-items';
import { addSheet, isPlacedGate, isSchematicItem, newSheetIndex, sheetItems, type SheetIndex } from './pcb-sheet';

// The board side of a design (docs/mercator_pcb_PRD.md §5.6 B2, D4): the schematic read whole, the footprints on the boards, and the
// plan that keeps the boards in step, applied inside the user's command so one undo takes back both. Every way the design is built
// follows in the same command (docs/mercator_multi_board_PRD.md D42): all the footprints are read anyway, and none falls behind.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * What a command leaves of each handle it changes, decoded: the entity, or null when it is removed. The sync reads the design as the
 * command leaves it, before the command is applied, so it lays these over what the cells and the edit layer hold.
 */
export type Overlay = ReadonlyMap<string, Entity | null>;

/** The placed gates and footprints of the design, on every sheet and every board: the INSERTs with a `PcbPart`. */
export function placedParts(host: StylesHost): Promise<PlacedCopy[]> {
  return placedCopies(host, ['"PcbPart"'], (record) => record.$t === 'Insert');
}

/** A board's space as an owner; null when it has none. */
export const boardOwner = (document: CadDocument, board: PcbBoard): string | null => {
  const space = boardSpace(document, board);
  return space === null ? null : hex(space.handle);
};

/** Whether something stands on a board, and not on a sheet. */
export const onBoard = (document: CadDocument, entity: Entity): boolean => boardOfSpace(document, entity.owner?.handle) !== null;

/** The design's sheets as the netlist reads them. */
export interface DesignSheets {
  readonly schematic: Schematic;
  readonly index: SheetIndex;
  /** By number, from 1. */
  readonly sheets: readonly Layout[];
  /** Each part once, with its `PcbPart` (its first gate's). */
  readonly parts: ReadonlyMap<number, PcbPart>;
  readonly gates: ReadonlyMap<number, ReadonlySet<string>>;
  readonly anchors: ReadonlyMap<number, { owner: string; x: number; y: number }>;
  readonly partSheets: ReadonlyMap<number, ReadonlySet<string>>;
}

/** The parts that stay together, and what joins them (multi-board PRD D44): the nets' marks are the design's. */
export const circuitOf = ({ schematic, index }: Pick<DesignSheets, 'schematic' | 'index'>, nets: readonly PcbNet[]): Circuit =>
  new Circuit({
    schematic,
    symbols: index.symbols,
    supplies: new Set(nets.filter(({ supply }) => supply).map(({ name }) => name)),
    kept: new Set(nets.filter(({ keep }) => keep).map(({ name }) => name)),
  });

export async function designSchematic(host: StylesHost, document: CadDocument, overlay: Overlay = new Map()): Promise<DesignSheets> {
  const sheets = sheetsOf(document).filter((layout) => layout.associatedBlock !== null);
  const schematic = new Schematic();
  const index = newSheetIndex();
  const parts = new Map<number, PcbPart>();
  // The gates placed of each part (§5.9 A5: ERC's unitNotPlaced).
  const gates = new Map<number, Set<string>>();
  // Where each part's first gate is placed: a check about a part with no pin is shown there (followups PRD D19, #881).
  const anchors = new Map<number, { owner: string; x: number; y: number }>();
  // The sheets each part has a gate on, by name: they say which board it goes on (multi-board PRD D3).
  const partSheets = new Map<number, Set<string>>();
  // A sheet symbol names its child sheet by the layout's name (§5.9 A9).
  const numbers = new Map(sheets.map((layout, at) => [layout.name, at + 1] as const));
  const sheetOf = (name: string): number | null => numbers.get(name) ?? null;
  for (const [at, layout] of sheets.entries()) {
    const owner = layout.associatedBlock!.handle;
    const items = new Map([...(await sheetItems(host, hex(owner)))].map(([handle, { entity }]) => [handle, entity]));
    for (const [handle, entity] of overlay) {
      if (entity !== null && entity.owner !== null && entity.owner.handle === owner && isSchematicItem(entity)) items.set(handle, entity);
      else items.delete(handle);
    }
    const entities = [...items];
    addSheet(schematic, at + 1, entities, index, undefined, sheetOf);
    for (const [, entity] of entities) {
      if (!isPlacedGate(entity)) continue;
      const part = entity.pcb!.part!;
      if (!parts.has(part.id)) parts.set(part.id, part);
      gates.set(part.id, (gates.get(part.id) ?? new Set()).add(part.gate));
      partSheets.set(part.id, (partSheets.get(part.id) ?? new Set()).add(layout.name));
      if (!anchors.has(part.id)) anchors.set(part.id, { owner: hex(owner), x: entity.insertPoint.x, y: entity.insertPoint.y });
    }
  }
  return { schematic, index, sheets, parts, gates, anchors, partSheets };
}

/** The schematic's parts as the board's sync reads them, by id. */
export const partFacts = (parts: ReadonlyMap<number, PcbPart>): Map<number, SchematicPartFacts> =>
  new Map([...parts.values()].map((part) => [part.id, { id: part.id, component: part.component, designator: part.designator, footprint: part.footprint }]));

/** The netlist's nets as the board's sync reads them, in their order: each with its pins' parts, gates and numbers. */
export function netFacts(schematic: Schematic, nets: readonly SchematicNet[]): NetFacts[] {
  const pins = new Map(schematic.pins.map((pin) => [pin.id, pin]));
  return nets.map((net) => ({
    name: net.name,
    pins: net.pins.flatMap((id) => {
      const pin = pins.get(id);
      return pin === undefined ? [] : [{ part: pin.part, gate: pin.gate, number: pin.number }];
    }),
  }));
}

/** The footprints on the boards of an implementation: the placed INSERTs that stand on one. */
export const boardFootprints = (document: CadDocument, placed: readonly PlacedCopy[], implementation: PcbImplementation | null): PlacedCopy[] =>
  placed.filter(({ entity }) => {
    const board = entity instanceof Insert ? boardOfSpace(document, entity.owner?.handle) : null;
    return board !== null && (implementation?.boards.includes(board.id) ?? false);
  });

/** The numbers of a footprint block's pads. */
export const padNumbers = (block: BlockRecord): string[] => block.entities.filter((entity): entity is PcbPad => entity instanceof PcbPad).map((pad) => pad.number).filter((number) => number !== '');

/** One way to build the design, as the schematic wants its boards. */
export interface ImplementationPlan {
  readonly implementation: PcbImplementation;
  readonly plan: BoardSyncPlan;
  /** The footprints on its boards that the command leaves alone, by handle, each with its board. */
  readonly footprints: ReadonlyMap<string, { readonly copy: PlacedCopy; readonly board: PcbBoard }>;
  /** Which of its boards each part is on, or goes to. */
  readonly places: PartBoards;
}

/** The design's boards as the schematic wants them. */
export interface DesignPlan {
  readonly nets: NetPlan;
  readonly implementations: readonly ImplementationPlan[];
  readonly parts: ReadonlyMap<number, PcbPart>;
  readonly anchors: DesignSheets['anchors'];
  readonly circuit: Circuit;
  readonly index: SheetIndex;
}

/** The plan that brings every board in step with the schematic as `overlay` leaves it, with what it read. */
export async function designPlan(host: StylesHost, document: CadDocument, design: PcbDesign, overlay: Overlay = new Map()): Promise<DesignPlan> {
  const read = await designSchematic(host, document, overlay);
  const { schematic, parts, anchors, partSheets, index } = read;
  const facts = [...partFacts(parts).values()];
  const nets = netFacts(schematic, netlist(schematic).nets);
  const boards = new Map(design.boards.flatMap((board) => {
    const space = boardSpace(document, board);
    return space === null ? [] : [[space.handle, board] as const];
  }));
  const standsOn = (entity: Entity): PcbBoard | undefined => (entity.owner === null ? undefined : boards.get(entity.owner.handle));

  const sides = design.implementations.map((implementation) => ({
    implementation,
    parts: facts.map((part): SchematicPartFacts => ({ ...part, footprint: footprintOfPart(implementation, part.id, part.footprint) })),
    board: [] as BoardPartFacts[],
    nets,
    footprints: new Map<string, { copy: PlacedCopy; board: PcbBoard }>(),
    stands: new Map<number, number>(),
  }));
  const sideOf = (board: PcbBoard) => sides.find(({ implementation }) => implementation.boards.includes(board.id));

  // The boards as the command leaves them: a footprint the command touches is left as it is (its records are the command's own).
  for (const copy of await placedParts(host)) {
    const { records, entity } = copy;
    const handle = records[0][0];
    const board = entity instanceof Insert && !overlay.has(handle) ? standsOn(entity) : undefined;
    const side = board === undefined ? undefined : sideOf(board);
    if (board === undefined || side === undefined) continue;
    const part = entity.pcb!.part!;
    // The pads its block has now: a library update redefines the block in place (followups PRD D3).
    const block = (entity as Insert).block;
    side.board.push({
      handle,
      id: part.id,
      footprint: part.footprint,
      padNets: part.padNets.map((padNet) => [padNet.pad, padNet.net] as const),
      waiting: part.boardFirst,
      pads: block === null ? undefined : padNumbers(block),
    });
    side.footprints.set(handle, { copy, board });
    side.stands.set(part.id, board.id);
  }
  for (const [, entity] of overlay) {
    const part = entity instanceof Insert ? entity.pcb?.part : undefined;
    const board = part === null || part === undefined ? undefined : standsOn(entity!);
    // Counted as on the board, so its part does not go to the tray; the command itself sets its pads.
    const side = board === undefined ? undefined : sideOf(board);
    side?.board.push({ handle: '', id: part!.id, footprint: part!.footprint, padNets: part!.padNets.map((padNet) => [padNet.pad, padNet.net] as const), waiting: part!.boardFirst });
    side?.stands.set(part!.id, board!.id);
  }

  const planned = planNets(design, sides, await heldNets(host, document, design));
  const own = (handle: string): boolean => handle !== '';
  const circuit = circuitOf(read, planned.nets);
  return {
    nets: planned,
    implementations: sides.map((side) => {
      const plan = boardSync(design, side satisfies SyncSide, planned);
      return {
        implementation: side.implementation,
        plan: { ...plan, remove: plan.remove.filter(own), swap: plan.swap.filter(({ handle }) => own(handle)), padNets: plan.padNets.filter(({ handle }) => own(handle)) },
        footprints: side.footprints,
        places: new PartBoards(side.implementation, circuit, partSheets, side.stands),
      };
    }),
    parts,
    anchors,
    circuit,
    index,
  };
}

/** The nets the frozen boards still have pads or copper on: they stay the design's while those boards do not follow (D4). */
async function heldNets(host: StylesHost, document: CadDocument, design: PcbDesign): Promise<Set<number>> {
  const held = new Set<number>();
  for (const board of design.boards) {
    const owner = board.frozen ? boardOwner(document, board) : null;
    if (owner === null) continue;
    for (const { entity } of (await ownerEntities(host, owner)).values()) {
      if (entity.pcb === null || entity.pcb === undefined) continue;
      held.add(entity.pcb.net);
      for (const { net } of entity.pcb.part?.padNets ?? []) held.add(net);
    }
  }
  held.delete(0);
  return held;
}

/** What the schematic asks of one board. */
export interface BoardWants {
  readonly plan: BoardSyncPlan;
  readonly nets: NetPlan;
  readonly parts: ReadonlyMap<number, PcbPart>;
  readonly anchors: DesignPlan['anchors'];
  /** The footprint block a part has in the board's implementation. */
  readonly footprintOf: (part: PcbPart) => string;
  /** The parts that wait for a place and may have it here, in designator order: those whose block is this board's, and those nobody sent anywhere (D3). */
  readonly waiting: readonly { readonly part: number; readonly sent: boolean }[];
  /** How many changes the board's own footprints wait for. */
  readonly changes: number;
}

/** The plan as one board sees it; null for a board of no implementation. */
export function boardWants(design: PcbDesign, all: DesignPlan, board: PcbBoard): BoardWants | null {
  const implementation = implementationOf(design, board);
  const own = all.implementations.find((candidate) => candidate.implementation === implementation);
  if (implementation === null || own === undefined) return null;
  const { plan, footprints, places } = own;
  return {
    plan,
    nets: all.nets,
    parts: all.parts,
    anchors: all.anchors,
    footprintOf: (part) => footprintOfPart(implementation, part.id, part.footprint),
    waiting: plan.unplaced.flatMap((part) => {
      const at = places.of(part);
      return at === null || at === board.id ? [{ part, sent: at !== null }] : [];
    }),
    changes: planChanges(plan, (handle) => footprints.get(handle)?.board === board),
  };
}

/** The same, read for one board. */
export async function boardPlan(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard): Promise<BoardWants | null> {
  return boardWants(design, await designPlan(host, document, design), board);
}

/** The state of no board. */
const NO_BOARD: PcbBoardState = { board: null, boards: [], implementations: [], frozen: false, pending: 0, unplaced: [], places: [], grid: BOARD_GRID.mm, gridUnit: BOARD_GRID.unit, displayUnit: 'mm' };

/**
 * The design's boards for the page (multi-board PRD D2, D42), and the state of `board` (§5.6 B2): frozen or not, the changes that wait while
 * it is (D4), and its tray. A frozen board's tray is empty: its new parts are among the changes that wait.
 */
export async function pcbBoardState(host: StylesHost, board: PcbBoard | null): Promise<PcbBoardState> {
  const document: CadDocument = host.view.builder.entities([]).document;
  const design = document.header.pcb;
  if (design === null || !isPcbDesign(document)) return NO_BOARD;
  const all = await designPlan(host, document, design);
  const names = new Map(design.components.map((component) => [component.id, component.name]));
  const wants = new Map(design.boards.map((each) => [each, boardWants(design, all, each)]));
  // A part nobody sent anywhere is offered to every board, and waits for none of them.
  const pendingOf = (each: PcbBoard): number => {
    const wanted = wants.get(each);
    return !each.frozen || wanted === null || wanted === undefined ? 0 : wanted.changes + wanted.waiting.filter(({ sent }) => sent).length;
  };
  const wanted = board === null ? null : (wants.get(board) ?? null);
  const unplaced = board === null || board.frozen || wanted === null ? [] : wanted.waiting.flatMap(({ part: id, sent }): PcbTrayPart[] => {
    const part = all.parts.get(id);
    return part === undefined ? [] : [{ part: id, designator: part.designator, component: names.get(part.component) ?? '', footprint: wanted.footprintOf(part), sent }];
  });
  return {
    board: board?.id ?? null,
    boards: design.boards.map((each) => {
      const own = all.implementations.find(({ implementation }) => implementation.boards.includes(each.id));
      return {
        id: each.id,
        name: each.name,
        layout: each.layout,
        owner: boardOwner(document, each) ?? '',
        color: each.color,
        layers: boardCopperLayers(document, each).map(({ name }) => name),
        frozen: each.frozen,
        pending: pendingOf(each),
        parts: [...(own?.footprints.values() ?? [])].filter((footprint) => footprint.board === each).length,
        waiting: wants.get(each)?.waiting.filter(({ sent }) => sent).length ?? 0,
      };
    }),
    implementations: design.implementations.map(({ id, name, boards, sheets }) => ({ id, name, boards: [...boards], sheets: sheets.map(({ sheet, board: of }) => ({ sheet, board: of })) })),
    frozen: board?.frozen ?? false,
    pending: board === null ? 0 : pendingOf(board),
    unplaced,
    places: await partPlaces(host, document, design, all, board),
    grid: design.grid,
    gridUnit: design.gridUnit,
    displayUnit: design.displayUnit,
  };
}

/** Where each gate's part is in the board's implementation (D7); none when it has one board, which then has them all. */
async function partPlaces(host: StylesHost, document: CadDocument, design: PcbDesign, all: DesignPlan, board: PcbBoard | null): Promise<PcbPartPlace[]> {
  const implementation = board === null ? null : implementationOf(design, board);
  const own = all.implementations.find((candidate) => candidate.implementation === implementation);
  if (implementation === null || own === undefined || implementation.boards.length < 2) return [];
  const context = new DrawContext(document);
  return (await placedParts(host)).flatMap(({ entity }) => {
    if (onBoard(document, entity) || !isPlacedGate(entity)) return [];
    const part = entity.pcb!.part!;
    const box = entityBounds(entity, context);
    return box === null ? [] : [{ part: part.id, designator: part.designator, board: own.places.of(part.id), owner: hex(entity.owner!.handle), box: [box[0], box[1], box[2], box[3]] as const }];
  });
}

/**
 * PLACEBOARD's part (§5.6 B2): `part`, or the tray's first when null, with its footprint's outline; null when the tray has none. The parts
 * the command `placed` already are left out, whether their change is in the drawing yet or not.
 */
export async function pcbTrayChoice(host: StylesHost, board: PcbBoard | null, part: number | null, placedNow: readonly number[] = []): Promise<TrayChoice | null> {
  const document: CadDocument = host.view.builder.entities([]).document;
  const design = document.header.pcb;
  if (design === null || board === null || board.frozen || !isPcbDesign(document)) return null;
  const wanted = await boardPlan(host, document, design, board);
  if (wanted === null) return null;
  const unplaced = wanted.waiting.map(({ part: waiting }) => waiting).filter((waiting) => !placedNow.includes(waiting));
  // A part asked for by its number may be another board's: placing it here brings it here.
  const id = part ?? unplaced[0];
  const placed = id === undefined || placedNow.includes(id) || !wanted.plan.unplaced.includes(id) ? undefined : wanted.parts.get(id);
  const block = placed === undefined ? null : document.blockRecords.get(wanted.footprintOf(placed));
  if (placed === undefined || block === null) return null;
  const component = design.components.find((candidate) => candidate.id === placed.component)?.name ?? '';
  return { part: placed.id, designator: placed.designator, outline: footprintOutline(block.entities), component, waiting: unplaced.filter((waiting) => waiting !== id).length, grid: design.grid };
}

/** A footprint's pads with their nets, as its `PcbPart` stores them. */
export const padNetsOf = (entries: readonly (readonly [string, number])[]): PcbPadNet[] => entries.map(([pad, net]) => Object.assign(new PcbPadNet(), { pad, net }));

/**
 * The command that applies `all` (named `name`) to the boards that follow, or an empty one: the footprints taken away, swapped (the part's
 * new block, its attributes made again keeping their values, its pads' nets from the plan) and given their pads' new nets, the copper of a
 * net that is no net any more on the net that took its pads (followups PRD D1), and the design's nets. A frozen board is left as it is (D4).
 * `header` is the head's header record, which the design's command restores. The copper the command itself changes (`own`) is left as the
 * command leaves it.
 */
export async function applyDesignPlan(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  header: RecordObject | undefined,
  { nets, implementations }: DesignPlan,
  name: string,
  own: ReadonlySet<string> = new Set(),
): Promise<Command> {
  const erased: PlacedCopy[] = [];
  const changed = new Map<string, PlacedCopy>();
  const styles = (style: string) => document.textStyles.get(style) ?? null;
  for (const { plan, footprints } of implementations) {
    const following = (handle: string): PlacedCopy | undefined => {
      const found = footprints.get(handle);
      return found === undefined || found.board.frozen ? undefined : found.copy;
    };
    erased.push(...plan.remove.flatMap((handle) => following(handle) ?? []));
    for (const { handle, footprint } of plan.swap) {
      const copy = following(handle);
      const block = document.blockRecords.get(footprint);
      if (copy === undefined || block === null || !(copy.entity instanceof Insert)) continue;
      const insert = copy.entity;
      const part = insert.pcb!.part!;
      const values = new Map(insert.attributes.map((attribute) => [attribute.tagName.toUpperCase(), attribute.value]));
      if (!values.has(DESIGNATOR_TAG)) values.set(DESIGNATOR_TAG, part.designator);
      insert.block = block;
      fillNewInsert(insert, styles, values);
      numberInsert(insert, () => host.view.seed.take());
      part.footprint = footprint;
      part.padNets = padNetsOf(footprintPadNets(plan, part.id, padNumbers(block)));
      changed.set(handle, copy);
    }
    for (const { handle, padNets } of plan.padNets) {
      const copy = following(handle);
      if (copy === undefined || changed.has(handle)) continue;
      copy.entity.pcb!.part!.padNets = padNetsOf(padNets);
      changed.set(handle, copy);
    }
  }
  let command = emptyCommand(name);
  if (erased.length > 0) command = joined(command, eraseCommand(name, erased.map(({ records }) => records)));
  if (changed.size > 0) command = joined(command, replaceCommand(name, [...changed.values()]));

  for (const board of nets.renumbered.size === 0 ? [] : design.boards) {
    const owner = board.frozen ? null : boardOwner(document, board);
    if (owner === null) continue;
    const copper = [...(await ownerEntities(host, owner))].filter(([handle, { entity }]) => !own.has(handle) && !changed.has(handle) && nets.renumbered.has(entity.pcb?.net ?? 0));
    const shapes = await host.readShapes(
      copper.map(([handle, { cell }]) => ({ handle, cell })),
      true,
    );
    for (const { entity } of shapes) if (entity.pcb !== null && entity.pcb !== undefined) entity.pcb.net = nets.renumbered.get(entity.pcb.net) ?? entity.pcb.net;
    if (shapes.length > 0) command = joined(command, replaceCommand(name, shapes));
  }

  if (nets.netsChanged) {
    design.nets = [...nets.nets];
    command = joined(command, headerCommand(name, header, { pcb: recordValueOf(design) }, []));
  }
  return command;
}
