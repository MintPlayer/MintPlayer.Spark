import {
  boardCopperLayers,
  boardOfSpace,
  boardSpace,
  footprintOfPart,
  implementationOf,
  Insert,
  PcbPad,
  PcbPadKind,
  PcbPadNet,
  type BlockRecord,
  type CadDocument,
  type Entity,
  type Layout,
  type PcbBoard,
  type PcbDesign,
  type PcbImplementation,
  type PcbNet,
  type PcbPart,
} from '@mintplayer/mercator-cad';
import { Circuit, netlist, Schematic, type SchematicNet } from '@mintplayer/mercator-pcb';
import {
  BOARD_GRID,
  boardSync,
  footprintOutline,
  isCrystal,
  isPcbDesign,
  makerOf,
  panelOf,
  PartBoards,
  pinsWithoutPad,
  partGoesBelow,
  planChanges,
  planNets,
  sheetsOf,
  sizesOf,
  type BoardPartFacts,
  type BoardSyncPlan,
  type NetFacts,
  type NetPlan,
  type PinWithoutPad,
  type SchematicPartFacts,
  type SyncSide,
  type TrayChoice,
} from '@mintplayer/mercator-snap';
import { DrawContext, entityBounds } from '@mintplayer/mercator-render';
import type { PcbBoardState, PcbPartPlace, PcbTrayPart } from '../annotate/annotation.protocol';
import { SCHEMATIC } from '../drawing-parts';
import { placedCopies, type PlacedCopy } from '../styles/placed-copies';
import type { StylesHost } from '../styles/styles-host';
import { ownerEntities } from './pcb-board-items';
import { addSheet, isPlacedGate, isSchematicItem, newSheetIndex, sheetItems, type SheetIndex } from './pcb-sheet';
import { connectionsState } from './pcb-connection-state';
import { isOffPlace, wiringOf, withPlugs, type Wiring } from './pcb-wiring';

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

/** The parts that stay together, and what joins them (multi-board PRD D44): the nets' marks, the crystals and the pairs are the design's. */
export function circuitOf({ schematic, index, parts }: Pick<DesignSheets, 'schematic' | 'index' | 'parts'>, { nets, components, diffPairs }: Pick<PcbDesign, 'nets' | 'components' | 'diffPairs'>): Circuit {
  const component = new Map(components.map((each) => [each.id, each]));
  const paired = new Set(diffPairs.flatMap(({ positive, negative }) => [positive, negative]));
  return new Circuit({
    schematic,
    symbols: index.symbols,
    supplies: new Set(nets.filter(({ supply }) => supply).map(({ name }) => name)),
    kept: new Set(nets.filter(({ keep }) => keep).map(({ name }) => name)),
    crystals: new Set([...parts.values()].filter((part) => isCrystal(part.designator, component.get(part.component))).map(({ id }) => id)),
    pairs: new Set(nets.filter(({ id }) => paired.has(id)).map(({ name }) => name)),
  });
}

/** `simulate`: the instruments' terminals join the circuit (`addSheet`), which no reader for the board wants. */
export async function designSchematic(host: StylesHost, document: CadDocument, overlay: Overlay = new Map(), simulate = false): Promise<DesignSheets> {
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
    addSheet(schematic, at + 1, entities, index, undefined, sheetOf, simulate);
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

/** The pins with a wire that have no pad on the footprint their part has in an implementation; with null, on the one the schematic gives it. */
export function offFootprint(document: CadDocument, design: PcbDesign, { schematic, parts }: Pick<DesignSheets, 'schematic' | 'parts'>, implementation: PcbImplementation | null): PinWithoutPad[] {
  const facts = [...partFacts(parts).values()].map((part) => (implementation === null ? part : { ...part, footprint: footprintOfPart(implementation, part.id, part.footprint) }));
  return pinsWithoutPad(design, facts, netFacts(schematic, netlist(schematic).nets), (footprint) => {
    const block = document.blockRecords.get(footprint);
    return block === null ? undefined : padNumbers(block);
  });
}

/** One way to build the design, as the schematic wants its boards. */
export interface ImplementationPlan {
  readonly implementation: PcbImplementation;
  readonly plan: BoardSyncPlan;
  /** The footprints on its boards that the command leaves alone, by handle, each with its board. */
  readonly footprints: ReadonlyMap<string, { readonly copy: PlacedCopy; readonly board: PcbBoard }>;
  /** Which of its boards each part is on, or goes to. */
  readonly places: PartBoards;
  /** The connections between its boards (multi-board PRD D9); null with one board. */
  readonly wiring: Wiring | null;
  /** The footprints the command itself puts on its boards, or changes there. */
  readonly touched: readonly { readonly insert: Insert; readonly board: PcbBoard }[];
}

/** The design's boards as the schematic wants them. */
export interface DesignPlan {
  readonly nets: NetPlan;
  readonly implementations: readonly ImplementationPlan[];
  readonly parts: ReadonlyMap<number, PcbPart>;
  readonly anchors: DesignSheets['anchors'];
  readonly partSheets: DesignSheets['partSheets'];
  readonly circuit: Circuit;
  readonly index: SheetIndex;
  readonly schematic: Schematic;
  readonly sheets: readonly Layout[];
  /** The design's next id, past those the plan gave to new connections. */
  readonly nextId: number;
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
    touched: [] as { insert: Insert; board: PcbBoard }[],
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
    side?.touched.push({ insert: entity as Insert, board: board! });
  }

  // Without the schematic this tab gives no net its id: the tab that holds it did.
  const planned = planNets(design, sides, await heldNets(host, document, design), !host.view.parts.holds(SCHEMATIC));
  const own = (handle: string): boolean => handle !== '';
  const circuit = circuitOf(read, { nets: [...planned.nets], components: design.components, diffPairs: design.diffPairs });
  let { nextId } = design;
  const take = (): number => nextId++;
  const implementations = sides.map((side): ImplementationPlan => {
    const { implementation, footprints, touched } = side;
    const places = new PartBoards(implementation, circuit, partSheets, side.stands);
    const wiring = wiringOf(design, implementation, planned, side, circuit, places, take);
    const plan = boardSync(design, { board: side.board, ...withPlugs(side, planned.ids, wiring) } satisfies SyncSide, planned);
    return {
      implementation,
      plan: { ...plan, remove: plan.remove.filter(own), swap: plan.swap.filter(({ handle }) => own(handle)), padNets: plan.padNets.filter(({ handle }) => own(handle)) },
      footprints,
      places,
      wiring,
      touched,
    };
  });
  return {
    nets: planned,
    implementations,
    nextId,
    parts,
    anchors,
    partSheets,
    circuit,
    index,
    schematic,
    sheets: read.sheets,
  };
}

/** The nets the boards that are left alone still have pads or copper on: they stay the design's while those boards do not follow (D4, §8.2 item 8). */
async function heldNets(host: StylesHost, document: CadDocument, design: PcbDesign): Promise<Set<number>> {
  const held = new Set<number>();
  for (const board of design.boards) {
    const owner = host.view.parts.leavesAlone(board) ? boardOwner(document, board) : null;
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
  /** The side a connector of a stack is on (multi-board PRD D41): true for the bottom; undefined for any other part. */
  readonly plugBelow: (part: number) => boolean | undefined;
  /** The parts that wait for a place and may have it here, in designator order: those whose block is this board's, and those nobody sent anywhere (D3). */
  readonly waiting: readonly { readonly part: number; readonly sent: boolean; readonly connector: boolean }[];
  /** How many changes the board's own footprints wait for. */
  readonly changes: number;
}

/** The plan as one board sees it; null for a board of no implementation. */
export function boardWants(design: PcbDesign, all: DesignPlan, board: PcbBoard): BoardWants | null {
  const implementation = implementationOf(design, board);
  const own = all.implementations.find((candidate) => candidate.implementation === implementation);
  if (implementation === null || own === undefined) return null;
  const { plan, footprints, places, wiring } = own;
  const here = (handle: string): boolean => footprints.get(handle)?.board === board;
  const changing = new Set([...plan.remove, ...plan.swap.map(({ handle }) => handle), ...plan.padNets.map(({ handle }) => handle)]);
  // The connectors that only have to move (D37).
  const moving = [...footprints].filter(([handle, { copy }]) => {
    const plug = here(handle) && !changing.has(handle) ? wiring?.plugs.get(copy.entity.pcb!.part!.id) : undefined;
    return plug !== undefined && isOffPlace(plug, copy.entity as Insert);
  });
  return {
    plan,
    nets: all.nets,
    parts: wiring === null ? all.parts : new Map([...all.parts, ...[...wiring.plugs].map(([id, { part }]) => [id, part] as const)]),
    anchors: all.anchors,
    footprintOf: (part) => footprintOfPart(implementation, part.id, part.footprint),
    plugBelow: (part) => wiring?.plugs.get(part)?.bottom,
    waiting: plan.unplaced.flatMap((part) => {
      const plug = wiring?.plugs.get(part)?.plug;
      const at = plug?.board ?? places.of(part);
      return at === null || at === board.id ? [{ part, sent: at !== null, connector: plug !== undefined }] : [];
    }),
    changes: planChanges(plan, here) + moving.length,
  };
}

/** The same, read for one board. */
export async function boardPlan(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard): Promise<BoardWants | null> {
  return boardWants(design, await designPlan(host, document, design), board);
}

/** The side a part goes on of itself (docs/mercator_pcb_quality_PRD.md Q-D23): the top, but where its pads would miss the board's one copper layer there. */
export function goesBelow(document: CadDocument, board: PcbBoard, block: BlockRecord): boolean {
  const pads = block.entities.filter((entity): entity is PcbPad => entity instanceof PcbPad && entity.kind !== PcbPadKind.Hole && entity.kind !== PcbPadKind.Aperture);
  return partGoesBelow(
    boardCopperLayers(document, board).length === 1 ? board.copperBottom : null,
    pads.map(({ kind, plated }) => ({ leads: kind === PcbPadKind.ThroughHole, plated: plated && board.rules.platesHoles })),
  );
}

/** The plan of a board's implementation. */
export const planOf = (all: DesignPlan, board: PcbBoard): ImplementationPlan | undefined => all.implementations.find(({ implementation }) => implementation.boards.includes(board.id));

/** How many holes of components some footprints have that are not plated, though the board's maker could (docs/mercator_pcb_capabilities_PRD.md C-D15). */
const unplatedHoles = (footprints: readonly Entity[]): number =>
  footprints.reduce(
    (count, insert) => count + (insert instanceof Insert ? (insert.block?.entities ?? []).filter((pad) => pad instanceof PcbPad && pad.kind === PcbPadKind.ThroughHole && pad.drill > 0 && !pad.plated).length : 0),
    0,
  );

/** The state of no board. */
const NO_BOARD: PcbBoardState = { board: null, boards: [], implementations: [], frozen: false, pending: 0, unplaced: [], places: [], wiring: { connections: [], stacks: [], waiting: [], apart: [], nets: [] }, grid: BOARD_GRID.mm, gridUnit: BOARD_GRID.unit, displayUnit: 'mm' };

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
  const unplaced = board === null || board.frozen || wanted === null ? [] : wanted.waiting.flatMap(({ part: id, sent, connector }): PcbTrayPart[] => {
    const part = wanted.parts.get(id);
    return part === undefined ? [] : [{ part: id, designator: part.designator, component: names.get(part.component) ?? '', footprint: wanted.footprintOf(part), sent, connector }];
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
        copperBottom: each.copperBottom,
        count: each.count,
        maker: makerOf(each.rules),
        makerFrom: each.makerFrom,
        pinned: each.pinned,
        unplated: each.rules.platesHoles ? unplatedHoles([...(own?.footprints.values() ?? [])].filter((footprint) => footprint.board === each).map(({ copy }) => copy.entity)) : 0,
        sizes: sizesOf(each.rules),
        frozen: each.frozen,
        pending: pendingOf(each),
        parts: [...(own?.footprints.values() ?? [])].filter((footprint) => footprint.board === each).length,
        waiting: wants.get(each)?.waiting.filter(({ sent }) => sent).length ?? 0,
      };
    }),
    implementations: design.implementations.map((one) => ({
      id: one.id,
      name: one.name,
      boards: [...one.boards],
      sheets: one.sheets.map(({ sheet, board: of }) => ({ sheet, board: of })),
      panel: panelOf(one),
      maker: one.maker,
      makerName: one.makerName,
    })),
    frozen: board?.frozen ?? false,
    pending: board === null ? 0 : pendingOf(board),
    unplaced,
    places: await partPlaces(host, document, design, all, board),
    wiring: connectionsState(all, board === null ? undefined : planOf(all, board)),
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
  return {
    part: placed.id,
    designator: placed.designator,
    outline: footprintOutline(block.entities),
    component,
    waiting: unplaced.filter((waiting) => waiting !== id).length,
    grid: design.grid,
    ...((wanted.plugBelow(placed.id) ?? goesBelow(document, board, block)) ? { bottom: true } : {}),
  };
}

/** A footprint's pads with their nets, as its `PcbPart` stores them. */
export const padNetsOf = (entries: readonly (readonly [string, number])[]): PcbPadNet[] => entries.map(([pad, net]) => Object.assign(new PcbPadNet(), { pad, net }));

