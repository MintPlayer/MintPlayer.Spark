import {
  eraseCommand,
  headerCommand,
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
  type PcbDesign,
  type PcbPart,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { netlist, Schematic, type SchematicNet } from '@mintplayer/mercator-pcb';
import {
  BOARD_GRID,
  boardSync,
  DESIGNATOR_TAG,
  fillNewInsert,
  footprintOutline,
  footprintPadNets,
  isPcbDesign,
  planChanges,
  sheetsOf,
  type BoardPartFacts,
  type BoardSyncPlan,
  type NetFacts,
  type SchematicPartFacts,
  type TrayChoice,
} from '@mintplayer/mercator-snap';
import type { PcbBoardState, PcbTrayPart } from '../annotate/annotation.protocol';
import { placedCopies, type PlacedCopy } from '../styles/placed-copies';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { numberInsert } from './annotation-modify';
import { ownerEntities } from './pcb-board-items';
import { addSheet, isPlacedGate, isSchematicItem, sheetItems, type SheetIndex } from './pcb-sheet';

// The board side of a design (docs/mercator_pcb_PRD.md §5.6 B2, D4): the schematic read whole, the footprints on the board, and the
// plan that keeps the board in step, applied inside the user's command so one undo takes back both.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * What a command leaves of each handle it changes, decoded: the entity, or null when it is removed. The sync reads the design as the
 * command leaves it, before the command is applied, so it lays these over what the cells and the edit layer hold.
 */
export type Overlay = ReadonlyMap<string, Entity | null>;

/** The placed gates and footprints of the design, on every sheet and the board: the INSERTs with a `PcbPart`. */
export function placedParts(host: StylesHost): Promise<PlacedCopy[]> {
  return placedCopies(host, ['"PcbPart"'], (record) => record.$t === 'Insert');
}

/** The design's board: its model space's handle, as an owner. */
export const boardOwner = (document: CadDocument): string | null => {
  const model = document.modelSpace();
  return model === null ? null : hex(model.handle);
};

/** The design's sheets as the netlist reads them, numbered from 1, and each part once with its `PcbPart` (its first gate's). */
export async function designSchematic(
  host: StylesHost,
  document: CadDocument,
  overlay: Overlay = new Map(),
): Promise<{
  schematic: Schematic;
  index: SheetIndex;
  sheets: Layout[];
  parts: Map<number, PcbPart>;
  gates: Map<number, Set<string>>;
  anchors: Map<number, { owner: string; x: number; y: number }>;
}> {
  const sheets = sheetsOf(document).filter((layout) => layout.associatedBlock !== null);
  const schematic = new Schematic();
  const index: SheetIndex = { handles: new Map() };
  const parts = new Map<number, PcbPart>();
  // The gates placed of each part (§5.9 A5: ERC's unitNotPlaced).
  const gates = new Map<number, Set<string>>();
  // Where each part's first gate is placed: a check about a part with no pin is shown there (followups PRD D19, #881).
  const anchors = new Map<number, { owner: string; x: number; y: number }>();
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
      if (!anchors.has(part.id)) anchors.set(part.id, { owner: hex(owner), x: entity.insertPoint.x, y: entity.insertPoint.y });
    }
  }
  return { schematic, index, sheets, parts, gates, anchors };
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

/** The footprints on the board: the placed INSERTs whose owner is model space. */
export function boardFootprints(document: CadDocument, placed: readonly PlacedCopy[]): PlacedCopy[] {
  const board = document.modelSpace();
  return placed.filter(({ entity }) => entity instanceof Insert && board !== null && entity.owner !== null && entity.owner.handle === board.handle);
}

/** The numbers of a footprint block's pads. */
export const padNumbers = (block: BlockRecord): string[] => block.entities.filter((entity): entity is PcbPad => entity instanceof PcbPad).map((pad) => pad.number).filter((number) => number !== '');

/** The plan that brings the board in step with the schematic as `overlay` leaves it, the footprints it read, and where each part is drawn. */
export async function boardPlan(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  overlay: Overlay = new Map(),
): Promise<{ plan: BoardSyncPlan; footprints: PlacedCopy[]; parts: Map<number, PcbPart>; anchors: Map<number, { owner: string; x: number; y: number }> }> {
  const { schematic, parts, anchors } = await designSchematic(host, document, overlay);
  const facts = [...partFacts(parts).values()];
  const nets = netFacts(schematic, netlist(schematic).nets);
  // The board as the command leaves it: a footprint the command touches is left as it is (its records are the command's own).
  const footprints = boardFootprints(document, await placedParts(host)).filter(({ records }) => !overlay.has(records[0][0]));
  const board: BoardPartFacts[] = footprints.map(({ records, entity }) => {
    const part = entity.pcb!.part!;
    // The pads its block has now: a library update redefines the block in place (followups PRD D3).
    const pads = entity instanceof Insert && entity.block !== null ? padNumbers(entity.block) : undefined;
    return { handle: records[0][0], id: part.id, footprint: part.footprint, padNets: part.padNets.map((padNet) => [padNet.pad, padNet.net] as const), waiting: part.boardFirst, pads };
  });
  for (const [, entity] of overlay) {
    if (entity === null || !(entity instanceof Insert) || entity.pcb?.part === null || entity.pcb?.part === undefined) continue;
    if (entity.owner === null || entity.owner.handle !== document.modelSpace()?.handle) continue;
    // Counted as on the board, so its part does not go to the tray; the command itself sets its pads.
    const part = entity.pcb.part;
    board.push({ handle: '', id: part.id, footprint: part.footprint, padNets: part.padNets.map((padNet) => [padNet.pad, padNet.net] as const), waiting: part.boardFirst });
  }
  const plan = boardSync(design, facts, board, nets);
  return {
    plan: { ...plan, remove: plan.remove.filter((handle) => handle !== ''), swap: plan.swap.filter(({ handle }) => handle !== ''), padNets: plan.padNets.filter(({ handle }) => handle !== '') },
    footprints,
    parts,
    anchors,
  };
}

/**
 * The board's state for the page (§5.6 B2): frozen or not, the changes that wait while it is (D4), and the tray. A frozen design's
 * tray is empty: its new parts are among the changes that wait.
 */
export async function pcbBoardState(host: StylesHost): Promise<PcbBoardState> {
  const document: CadDocument = host.view.builder.entities([]).document;
  const design = document.header.pcb;
  if (design === null || !isPcbDesign(document)) return { frozen: false, pending: 0, unplaced: [], grid: BOARD_GRID.mm, gridUnit: BOARD_GRID.unit, displayUnit: 'mm' };
  const units = { grid: design.grid, gridUnit: design.gridUnit, displayUnit: design.displayUnit };
  const { plan, parts } = await boardPlan(host, document, design);
  const names = new Map(design.components.map((component) => [component.id, component.name]));
  const unplaced = plan.unplaced.flatMap((id): PcbTrayPart[] => {
    const part = parts.get(id);
    return part === undefined ? [] : [{ part: id, designator: part.designator, component: names.get(part.component) ?? '', footprint: part.footprint }];
  });
  return design.frozen ? { frozen: true, pending: planChanges(plan) + unplaced.length, unplaced: [], ...units } : { frozen: false, pending: 0, unplaced, ...units };
}

/**
 * PLACEBOARD's part (§5.6 B2): `part`, or the tray's first when null, with its footprint's outline; null when the tray has none. The parts
 * the command `placed` already are left out, whether their change is in the drawing yet or not.
 */
export async function pcbTrayChoice(host: StylesHost, part: number | null, placedNow: readonly number[] = []): Promise<TrayChoice | null> {
  const document: CadDocument = host.view.builder.entities([]).document;
  const design = document.header.pcb;
  if (design === null || design.frozen || !isPcbDesign(document)) return null;
  const { plan, parts } = await boardPlan(host, document, design);
  const unplaced = plan.unplaced.filter((waiting) => !placedNow.includes(waiting));
  const id = part ?? unplaced[0];
  const placed = id === undefined || !unplaced.includes(id) ? undefined : parts.get(id);
  const block = placed === undefined ? null : document.blockRecords.get(placed.footprint);
  if (placed === undefined || block === null) return null;
  const component = design.components.find((candidate) => candidate.id === placed.component)?.name ?? '';
  return { part: placed.id, designator: placed.designator, outline: footprintOutline(block.entities), component, waiting: unplaced.length - 1, grid: design.grid };
}

/** A footprint's pads with their nets, as its `PcbPart` stores them. */
export const padNetsOf = (entries: readonly (readonly [string, number])[]): PcbPadNet[] => entries.map(([pad, net]) => Object.assign(new PcbPadNet(), { pad, net }));

/**
 * The command that applies `plan` (named `name`), or an empty one: the footprints taken away, swapped (the part's new block, its
 * attributes made again keeping their values, its pads' nets from the plan) and given their pads' new nets, the copper of a net that
 * is no net any more on the net that took its pads (followups PRD D1), and the design's nets. `header` is the head's header record,
 * which the design's command restores. The copper the command itself changes (`own`) is left as the command leaves it.
 */
export async function applyBoardPlan(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  header: RecordObject | undefined,
  plan: BoardSyncPlan,
  footprints: readonly PlacedCopy[],
  name: string,
  own: ReadonlySet<string> = new Set(),
): Promise<Command> {
  const byHandle = new Map(footprints.map((copy) => [copy.records[0][0], copy]));
  let command = emptyCommand(name);
  const erased = plan.remove.flatMap((handle) => {
    const copy = byHandle.get(handle);
    return copy === undefined ? [] : [copy.records];
  });
  if (erased.length > 0) command = joined(command, eraseCommand(name, erased));

  const changed = new Map<string, PlacedCopy>();
  const styles = (style: string) => document.textStyles.get(style) ?? null;
  for (const { handle, footprint } of plan.swap) {
    const copy = byHandle.get(handle);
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
    const copy = changed.get(handle) ?? byHandle.get(handle);
    if (copy === undefined || changed.has(handle)) continue;
    copy.entity.pcb!.part!.padNets = padNetsOf(padNets);
    changed.set(handle, copy);
  }
  if (changed.size > 0) command = joined(command, replaceCommand(name, [...changed.values()]));

  const board = boardOwner(document);
  if (plan.renumbered.size > 0 && board !== null) {
    const copper = [...(await ownerEntities(host, board))].filter(([handle, { entity }]) => !own.has(handle) && !changed.has(handle) && plan.renumbered.has(entity.pcb?.net ?? 0));
    const shapes = await host.readShapes(
      copper.map(([handle, { cell }]) => ({ handle, cell })),
      true,
    );
    for (const { entity } of shapes) if (entity.pcb !== null && entity.pcb !== undefined) entity.pcb.net = plan.renumbered.get(entity.pcb.net) ?? entity.pcb.net;
    if (shapes.length > 0) command = joined(command, replaceCommand(name, shapes));
  }

  if (plan.netsChanged) {
    design.nets = [...plan.nets];
    command = joined(command, headerCommand(name, header, { pcb: recordValueOf(design) }, []));
  }
  return command;
}
