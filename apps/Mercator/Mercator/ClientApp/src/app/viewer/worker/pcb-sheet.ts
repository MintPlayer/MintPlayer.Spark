import { boardSignalEnds, instrumentTerminals, instrumentWays, Insert, Line, PcbBoardSymbol, PcbInstrument, PcbJunction, PcbLabel, PcbLabelKind, PcbNoConnect, PcbPin, PcbPowerStyle, PcbSheetSymbol, XYZ, type Entity } from '@mintplayer/mercator-cad';
import {
  Schematic,
  SheetBus,
  SheetBusSegment,
  SheetJunction,
  SheetLabel,
  SheetLabelKind,
  SheetNoConnect,
  SheetPin,
  SheetSymbol,
  SheetSymbolPin,
  SheetTerminal,
  SheetWire,
} from '@mintplayer/mercator-pcb';
import { insertSimilarity, pinEnd } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../styles/styles-host';

// A schematic sheet's electrical items as the netlist reads them (docs/mercator_pcb_PRD.md §5.5 C4, C5): its wires, its placed
// gates' pin ends, its junctions, labels and no-connect flags. The followers (pcb-followers.ts) and the page's ERC both read a sheet so.

/** A point on a sheet, in drawing units. */
export type SheetPoint = readonly [number, number];

/** Whether a LINE is a wire of the schematic. */
export const isWire = (entity: Entity): entity is Line => entity instanceof Line && entity.pcb?.wire === true;

/** Whether a LINE is a bus of the schematic (§5.9 A9): it joins nothing, its labels name its members. */
export const isBus = (entity: Entity): entity is Line => entity instanceof Line && entity.pcb?.bus === true;

/** A sheet symbol's ports where the parent sheet has them (§5.9 A9), each with its name. */
export const sheetSymbolPorts = (symbol: PcbSheetSymbol): { name: string; at: SheetPoint }[] =>
  symbol.ports.map((port) => ({ name: port.name, at: [symbol.location.x + port.x, symbol.location.y + port.y] as const }));

/** The pin number a part's pin swaps put at this pin's place (§5.9 A9): the other pin of its pair, or its own. */
export function swappedNumber(insert: Insert, number: string): string {
  for (const swap of insert.pcb?.part?.pinSwaps ?? []) {
    if (swap.a === number) return swap.b;
    if (swap.b === number) return swap.a;
  }
  return number;
}

/** Whether an INSERT is a placed gate. */
export const isPlacedGate = (entity: Entity): entity is Insert => entity instanceof Insert && entity.pcb?.part !== null && entity.pcb?.part !== undefined;

/** A placed gate's pins as its block holds them, each with its free end where the insert draws it, and the way that end points. */
export function placedPins(insert: Insert): { pin: PcbPin; at: SheetPoint; away: number }[] {
  const block = insert.block;
  if (block === null) return [];
  const m = insertSimilarity(insert, block.begin.basePoint ?? new XYZ(0, 0, 0));
  return block.entities.filter((entity): entity is PcbPin => entity instanceof PcbPin).map((pin) => {
    const placed = (length: number): SheetPoint => {
      const [x, y] = pinEnd([pin.location.x, pin.location.y], pin.rotation, length);
      return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    };
    const [at, beyond] = [placed(pin.length), placed(pin.length + 1)];
    return { pin, at, away: Math.atan2(beyond[1] - at[1], beyond[0] - at[0]) };
  });
}

/**
 * Where an entity joins the wires: a placed gate at its pins' free ends, a junction, a label or a flag at its point; a wire at its
 * ends, a board connection symbol at those of its signals, and an instrument at its terminals. Empty for anything else.
 */
export function connectionPoints(entity: Entity): SheetPoint[] {
  if (isPlacedGate(entity)) return placedPins(entity).map(({ at }) => at);
  if (entity instanceof PcbJunction || entity instanceof PcbLabel || entity instanceof PcbNoConnect) return [[entity.location.x, entity.location.y]];
  if (entity instanceof PcbSheetSymbol) return sheetSymbolPorts(entity).map(({ at }) => at);
  if (entity instanceof PcbInstrument) return instrumentTerminals(entity).map(({ at }) => at);
  if (entity instanceof PcbBoardSymbol) return boardSignalEnds(entity).flatMap(({ a, b }) => [a, b]);
  if (isWire(entity)) return [[entity.startPoint.x, entity.startPoint.y], [entity.endPoint.x, entity.endPoint.y]];
  return [];
}

const LABEL_KINDS: Record<PcbLabelKind, SheetLabelKind> = {
  [PcbLabelKind.Local]: SheetLabelKind.Local,
  [PcbLabelKind.Global]: SheetLabelKind.Global,
  [PcbLabelKind.Power]: SheetLabelKind.Power,
  [PcbLabelKind.Hierarchical]: SheetLabelKind.Hierarchical,
};

/** Which entity each netlist id stands for, and which gate a pin is of. */
export interface SheetIndex {
  readonly handles: Map<number, string>;
  /** The board connection symbols (multi-board PRD D44), each with the netlist's wire for each of its signals, in its own order. */
  readonly symbols: Map<string, number[]>;
  /** The instruments, only when the sheets are read for the simulation: each with the netlist's junction for each of its terminals, in their order. */
  readonly instruments: Map<string, { readonly entity: PcbInstrument; readonly terminals: readonly number[] }>;
}

export const newSheetIndex = (): SheetIndex => ({ handles: new Map(), symbols: new Map(), instruments: new Map() });

/**
 * Adds a sheet's items to `schematic` as sheet `sheet`, each with an id of its own (counting on from the schematic's last), and notes
 * which handle each id is. `designatorOf` gives a placed gate's designator as the netlist names its pins (U1A: U1). `sheetOf` gives
 * the number of a sheet by its layout's name, for a sheet symbol's child (§5.9 A9); a symbol whose child is no sheet is left out.
 * A part's pin swaps put the other pin's number at a swapped pin's place, so its net reaches the other pin's pads.
 *
 * An instrument is nothing for the board (docs/mercator_simulation_PRD.md D3, D4): a wire may end on its terminals, and where it measures a current it
 * is a wire. With `simulate` its terminals join the circuit instead, and it is a wire nowhere.
 */
export function addSheet(
  schematic: Schematic,
  sheet: number,
  entities: readonly (readonly [string, Entity])[],
  index: SheetIndex,
  designatorOf: (insert: Insert) => string = (insert) => insert.pcb?.part?.designator ?? '',
  sheetOf: (name: string) => number | null = () => null,
  simulate = false,
): void {
  let id = Math.max(0, ...index.handles.keys());
  const take = (handle: string): number => {
    id += 1;
    index.handles.set(id, handle);
    return id;
  };
  for (const [handle, entity] of entities) {
    if (isWire(entity)) {
      const wire = new SheetWire();
      Object.assign(wire, {
        id: take(handle),
        sheet,
        x0: entity.startPoint.x,
        y0: entity.startPoint.y,
        x1: entity.endPoint.x,
        y1: entity.endPoint.y,
      });
      schematic.wires.push(wire);
    } else if (entity instanceof PcbInstrument) {
      const ends = instrumentTerminals(entity).map(({ at }) => at);
      if (simulate) {
        const terminals = ends.map(([x, y]) => Object.assign(new SheetJunction(), { id: take(handle), sheet, x, y }));
        schematic.junctions.push(...terminals);
        index.instruments.set(handle, { entity, terminals: terminals.map((terminal) => terminal.id) });
        continue;
      }
      schematic.terminals.push(...ends.map(([x, y]) => Object.assign(new SheetTerminal(), { sheet, x, y })));
      for (const [a, b] of instrumentWays(entity)) schematic.wires.push(Object.assign(new SheetWire(), { id: take(handle), sheet, x0: ends[a][0], y0: ends[a][1], x1: ends[b][0], y1: ends[b][1], through: true }));
    } else if (entity instanceof PcbBoardSymbol) {
      // Each of its signals joins its two ends as a wire does, so the circuit is the same with the symbol and without it (D49).
      const wires = boardSignalEnds(entity).map(({ a, b }) => Object.assign(new SheetWire(), { id: take(handle), sheet, x0: a[0], y0: a[1], x1: b[0], y1: b[1] }));
      schematic.wires.push(...wires);
      index.symbols.set(handle, wires.map((wire) => wire.id));
    } else if (isPlacedGate(entity)) {
      const part = entity.pcb!.part!;
      for (const { pin, at } of placedPins(entity)) {
        const item = new SheetPin();
        const number = swappedNumber(entity, pin.number);
        Object.assign(item, { id: take(handle), sheet, x: at[0], y: at[1], part: part.id, designator: designatorOf(entity), gate: part.gate, number, name: pin.name, pinType: pin.pinType });
        schematic.pins.push(item);
      }
    } else if (isBus(entity)) {
      const bus = new SheetBus();
      const segment = Object.assign(new SheetBusSegment(), { x0: entity.startPoint.x, y0: entity.startPoint.y, x1: entity.endPoint.x, y1: entity.endPoint.y });
      Object.assign(bus, { id: take(handle), sheet, segments: [segment] });
      schematic.buses.push(bus);
    } else if (entity instanceof PcbSheetSymbol) {
      const child = sheetOf(entity.sheet);
      if (child === null || child === sheet) continue;
      const symbol = new SheetSymbol();
      const pins = sheetSymbolPorts(entity).map(({ name, at }) => Object.assign(new SheetSymbolPin(), { id: take(handle), name, x: at[0], y: at[1] }));
      Object.assign(symbol, { id: take(handle), sheet, child, x: entity.location.x, y: entity.location.y, pins });
      schematic.symbols.push(symbol);
    } else if (entity instanceof PcbJunction) {
      const item = new SheetJunction();
      Object.assign(item, { id: take(handle), sheet, x: entity.location.x, y: entity.location.y });
      schematic.junctions.push(item);
    } else if (entity instanceof PcbLabel) {
      const item = new SheetLabel();
      const kind = LABEL_KINDS[entity.kind] ?? SheetLabelKind.Local;
      // The other kinds have a style too, which means nothing there.
      const ground = kind === SheetLabelKind.Power && entity.style === PcbPowerStyle.Ground;
      Object.assign(item, { id: take(handle), sheet, x: entity.location.x, y: entity.location.y, name: entity.name, kind, ground });
      schematic.labels.push(item);
    } else if (entity instanceof PcbNoConnect) {
      const item = new SheetNoConnect();
      Object.assign(item, { id: take(handle), sheet, x: entity.location.x, y: entity.location.y });
      schematic.noConnects.push(item);
    }
  }
}

/**
 * A sheet's electrical items as they stand, read only: its cells' (without the records the edit layer stands for) and the edit layer's,
 * each with the number of the cell it is in (null: the edit layer), which `readShapes` takes to change one.
 */
export async function sheetItems(host: StylesHost, owner: string): Promise<Map<string, { entity: Entity; cell: number | null }>> {
  const { view } = host;
  const cells = view.cells.map((cell, number) => ({ cell, number })).filter(({ cell }) => cell.owner === owner && view.cellVersions.has(cell.name));
  const keyed = await Promise.all(cells.map(async ({ cell }) => ({ key: cell.name, records: await host.cellRecords(cell.name) })));
  const items = new Map<string, { entity: Entity; cell: number | null }>();
  view.builder.entities(keyed).entities.forEach((list, at) =>
    list.forEach(([handle, entity]) => {
      if (isSchematicItem(entity)) items.set(handle, { entity, cell: cells[at].number });
    }),
  );
  for (const [handle, entity] of view.builder.editEntities(owner).entities) if (isSchematicItem(entity)) items.set(handle, { entity, cell: null });
  return items;
}

/** Whether an entity is one the netlist reads: a wire, a placed gate, a junction, a label, a no-connect flag, an instrument, or a symbol of a sheet or a board connection. */
export const isSchematicItem = (entity: Entity): boolean =>
  isWire(entity) ||
  isBus(entity) ||
  isPlacedGate(entity) ||
  entity instanceof PcbJunction ||
  entity instanceof PcbLabel ||
  entity instanceof PcbNoConnect ||
  entity instanceof PcbSheetSymbol ||
  entity instanceof PcbInstrument ||
  entity instanceof PcbBoardSymbol;

/** Whether two points are one, within the netlist's tolerance (in drawing units: mm). */
export const samePoint = (a: SheetPoint, b: SheetPoint, tolerance = 1e-6): boolean => Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance;

/** A point as a map key, rounded to the netlist's tolerance. */
export const pointKey = (point: SheetPoint): string => `${Math.round(point[0] * 1e6)},${Math.round(point[1] * 1e6)}`;
