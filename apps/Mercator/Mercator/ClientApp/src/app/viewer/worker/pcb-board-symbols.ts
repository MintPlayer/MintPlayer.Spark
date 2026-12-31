import {
  addEntitiesCommand,
  cloneEntity,
  currentLayer,
  eraseCommand,
  layerOfRole,
  Line,
  newEntitiesCommand,
  PcbBoardSignal,
  PcbBoardSymbol,
  PcbLabel,
  PcbLabelKind,
  PcbLayerRole,
  replaceCommand,
  XYZ,
  type BlockRecord,
  type CadDocument,
  type Command,
  type Entity,
  type PcbDesign,
} from '@mintplayer/mercator-cad';
import { Circuit, cutNets, cutRound, SheetLabelKind, symbolPlaces, takesSymbol, wireRuns, type CutPlan, type NameCut, type SymbolPlace, type SymbolState, type WireRun } from '@mintplayer/mercator-pcb';
import { sheetsOf, type SelectedEntity } from '@mintplayer/mercator-snap';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { circuitOf, designSchematic, type DesignSheets } from './pcb-board';
import { copiesOf } from './pcb-board-edits';
import { connectionPoints, isWire, sheetItems, type SheetIndex } from './pcb-sheet';

// Board connection symbols put in the wires of a schematic (docs/mercator_multi_board_PRD.md D44, D49): on wires the user selected, where a
// symbol is not complete yet, and where "Send to board" divides a block. A symbol takes the middle out of each wire and joins the two ends.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The rows of a symbol that joins names, which stands on no wire. */
const ROW = 2.54;
const NAME_HALF = 2.54;
/** How far such a symbol stands below what is on its sheet. */
const BELOW = 12.7;

const LABEL_KINDS: ReadonlyMap<SheetLabelKind, PcbLabelKind> = new Map([
  [SheetLabelKind.Local, PcbLabelKind.Local],
  [SheetLabelKind.Global, PcbLabelKind.Global],
  [SheetLabelKind.Power, PcbLabelKind.Power],
]);

/** A place along a wire: how far from its start. */
interface Gap {
  readonly from: number;
  readonly to: number;
}

const signal = (a: readonly [number, number], b: readonly [number, number], at: XYZ, name: string): PcbBoardSignal =>
  Object.assign(new PcbBoardSignal(), { ax: a[0] - at.x, ay: a[1] - at.y, bx: b[0] - at.x, by: b[1] - at.y, name });

/** A wire without its gaps: the pieces that are left, as start and end points. */
function piecesOf(wire: Line, gaps: readonly Gap[]): [XYZ, XYZ][] {
  const { startPoint: a, endPoint: b } = wire;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const point = (at: number): XYZ => (at <= 0 ? a : at >= length ? b : new XYZ(a.x + ((b.x - a.x) * at) / length, a.y + ((b.y - a.y) * at) / length, a.z));
  const pieces: [XYZ, XYZ][] = [];
  let from = 0;
  for (const gap of [...gaps].sort((p, q) => p.from - q.from)) {
    if (gap.from - from > 1e-6) pieces.push([point(from), point(gap.from)]);
    from = gap.to;
  }
  if (length - from > 1e-6) pieces.push([point(from), b]);
  return pieces;
}

/** The two ends of a run's signal where a symbol stands on it: the lower or left one first. */
function signalAt(place: SymbolPlace, run: WireRun): { a: [number, number]; b: [number, number] } {
  const { x, y, vertical, half } = place;
  return vertical ? { a: [run.x0, y - half], b: [run.x0, y + half] } : { a: [x - half, run.y0], b: [x + half, run.y0] };
}

/** The command that cuts the schematic as a plan says, with how many symbols it made. */
export async function cutCommand(
  host: StylesHost,
  document: CadDocument,
  name: string,
  { schematic, index, sheets }: DesignSheets,
  circuit: Circuit,
  { runs, names }: Pick<CutPlan, 'runs' | 'names'>,
): Promise<{ readonly command: Command; readonly symbols: number }> {
  const places = symbolPlaces(runs);
  const layer = layerOfRole(document, PcbLayerRole.Schematic) ?? currentLayer(document);
  const spaceOf = (sheet: number): BlockRecord => sheets[sheet - 1].associatedBlock!;
  const nameOf = new Map(circuit.nets.flatMap((net) => net.wires.map((wire) => [wire, net.named ? net.name : ''] as const)));
  let command = emptyCommand(name);
  const add = (space: BlockRecord, entities: readonly Entity[]): void => {
    const added = newEntitiesCommand(name, entities);
    host.placeNew(hex(space.handle), document, entities, added.operations);
    command = joined(command, added);
  };

  const symbolsOn = new Map<number, PcbBoardSymbol[]>();
  const gaps = new Map<string, Gap[]>();
  for (const place of places) {
    const at = new XYZ(place.x, place.y, 0);
    const symbol = Object.assign(new PcbBoardSymbol(), { location: at });
    for (const run of place.runs) {
      const { a, b } = signalAt(place, run);
      symbol.signals.push(signal(a, b, at, nameOf.get(run.wire) ?? ''));
      const wire = schematic.wires.find(({ id }) => id === run.wire)!;
      const [p, q] = [a, b].map(([x, y]) => Math.hypot(x - wire.x0, y - wire.y0));
      const handle = index.handles.get(run.wire)!;
      gaps.set(handle, [...(gaps.get(handle) ?? []), { from: Math.min(p, q), to: Math.max(p, q) }]);
    }
    symbolsOn.set(place.sheet, [...(symbolsOn.get(place.sheet) ?? []), symbol]);
  }

  // Where each shape is, to read the ones that change.
  const touched = new Set([...places.map(({ sheet }) => sheet), ...names.flatMap(({ labels }) => labels.map((id) => schematic.labels.find((label) => label.id === id)!.sheet))]);
  const items = new Map<number, Awaited<ReturnType<typeof sheetItems>>>();
  for (const sheet of touched) items.set(sheet, await sheetItems(host, hex(spaceOf(sheet).handle)));
  const cells = new Map([...items.values()].flatMap((all) => [...all].map(([handle, { cell }]) => [handle, cell] as const)));
  const copies = (handles: Iterable<string>) => copiesOf(host, [...handles].map((handle): SelectedEntity => ({ handle, cell: cells.get(handle) ?? null })));

  // Each wire keeps its first piece; the others are wires like it.
  const wires = (await copies(gaps.keys())).filter(({ entity }) => isWire(entity));
  const kept: typeof wires = [];
  const gone: typeof wires = [];
  for (const copy of wires) {
    const wire = copy.entity as Line;
    const [first, ...others] = piecesOf(wire, gaps.get(copy.records[0][0])!);
    if (first === undefined) {
      gone.push(copy);
      continue;
    }
    const space = document.blockRecords.entries().find(({ handle }) => handle === wire.owner?.handle)!;
    const made = others.map(([startPoint, endPoint]) => Object.assign(cloneEntity(wire), { startPoint, endPoint }));
    [wire.startPoint, wire.endPoint] = first;
    kept.push(copy);
    if (made.length === 0) continue;
    addEntitiesCommand(name, made, space, wire.layer, host.view.seed);
    add(space, made);
  }
  if (kept.length > 0) command = joined(command, replaceCommand(name, kept));
  if (gone.length > 0) command = joined(command, eraseCommand(name, gone.map(({ records }) => records)));

  // A name that joins two sides becomes two names, and a symbol beside the sheet's drawing joins them.
  const renamed = new Map(names.flatMap(({ other, labels }) => labels.map((id) => [index.handles.get(id)!, other] as const)));
  const labels = (await copies(renamed.keys())).filter(({ records, entity }) => {
    if (!(entity instanceof PcbLabel)) return false;
    entity.name = renamed.get(records[0][0])!;
    return true;
  });
  if (labels.length > 0) command = joined(command, replaceCommand(name, labels));
  const onSheet = new Map<number, NameCut[]>();
  for (const cut of names) onSheet.set(cut.sheet, [...(onSheet.get(cut.sheet) ?? []), cut]);
  for (const [sheet, cuts] of onSheet) {
    const points = [...items.get(sheet)!.values()].flatMap(({ entity }) => connectionPoints(entity));
    const [left, low] = points.length === 0 ? [0, 0] : [Math.min(...points.map(([x]) => x)), Math.min(...points.map(([, y]) => y))];
    const at = new XYZ(Math.round((left + BELOW) / 1.27) * 1.27, Math.round((low - BELOW) / 1.27) * 1.27 - (ROW * (cuts.length - 1)) / 2, 0);
    const symbol = Object.assign(new PcbBoardSymbol(), { location: at });
    const ends: PcbLabel[] = [];
    cuts.forEach((cut, row) => {
      // The glyph of the port that is cut: without it a supply's new ports would be drawn as ground, and count as ground.
      const old = items.get(cut.sheet)!.get(index.handles.get(cut.labels[0])!)?.entity;
      const style = old instanceof PcbLabel ? old.style : new PcbLabel().style;
      const y = at.y + (ROW * (cuts.length - 1)) / 2 - ROW * row;
      const [a, b]: [number, number][] = [[at.x - NAME_HALF, y], [at.x + NAME_HALF, y]];
      symbol.signals.push(signal(a, b, at, cut.name));
      for (const [[x, atY], label, rotation] of [[a, cut.name, Math.PI], [b, cut.other, 0]] as const) {
        ends.push(Object.assign(new PcbLabel(), { name: label, kind: LABEL_KINDS.get(cut.kind) ?? PcbLabelKind.Local, style, location: new XYZ(x, atY, 0), rotation }));
      }
    });
    symbolsOn.set(sheet, [...(symbolsOn.get(sheet) ?? []), symbol]);
    addEntitiesCommand(name, ends, spaceOf(sheet), layer, host.view.seed);
    add(spaceOf(sheet), ends);
  }

  for (const [sheet, symbols] of symbolsOn) {
    addEntitiesCommand(name, symbols, spaceOf(sheet), layer, host.view.seed);
    add(spaceOf(sheet), symbols);
  }
  return { command, symbols: [...symbolsOn.values()].flat().length };
}

const longest = (runs: readonly WireRun[]): WireRun | undefined =>
  runs.filter(takesSymbol).sort((a, b) => Math.hypot(b.x1 - b.x0, b.y1 - b.y0) - Math.hypot(a.x1 - a.x0, a.y1 - a.y0))[0];

/** The symbol on the wires the user selected (D44): on each one's longest straight piece. `short` is how many had no room for it. */
export async function boardSymbolCommand(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  name: string,
  selected: ReadonlySet<string>,
): Promise<{ readonly command: Command; readonly symbols: number; readonly short: number }> {
  const read = await designSchematic(host, document);
  const circuit = circuitOf(read, design);
  const signals = new Set([...read.index.symbols.values()].flat());
  const picked = new Set(read.schematic.wires.filter(({ id }) => !signals.has(id) && selected.has(read.index.handles.get(id)!)).map(({ id }) => id));
  const runs = circuit.pieces.flatMap(({ net }) => {
    const own = net.wires.filter((wire) => picked.has(wire));
    if (own.length === 0) return [];
    const all = wireRuns(read.schematic, net);
    return own.map((wire) => longest(all.filter((run) => run.wire === wire)));
  });
  const found = runs.filter((run) => run !== undefined);
  const { command, symbols } = await cutCommand(host, document, name, read, circuit, { runs: found, names: [] });
  return { command, symbols, short: runs.length - found.length };
}

/** The nets that still join a symbol's sides cut as well (D44, "One click adds that wire"). `failed` are those that can't be cut where they are drawn. */
export async function completeSymbolCommand(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  name: string,
  handle: string,
): Promise<{ readonly command: Command; readonly symbols: number; readonly failed: readonly string[] } | string> {
  const read = await designSchematic(host, document);
  if (!read.index.symbols.has(handle)) return 'pcbCompleteSymbolNone';
  const circuit = circuitOf(read, design);
  const state = circuit.symbolState(handle);
  if (state.complete) return 'pcbCompleteSymbolDone';
  if (state.samePart !== null && state.round.length === 0) return `pcbBoardSymbolSamePart:${read.parts.get(state.samePart)?.designator ?? ''}`;
  const round = state.round.map((wire) => cutRound(read.schematic, circuit.sidesOf(wire)![0].net, wire));
  const going = new Set(state.going);
  // A net that goes round the symbol itself is cut by `cutRound`.
  const around = new Set(state.round.map((wire) => circuit.sidesOf(wire)![0]));
  const between = state.joins.map(({ piece }) => circuit.pieces[piece]).filter((piece) => !around.has(piece));
  const plans = [...round, going.size === 0 ? { runs: [], names: [], failed: between.map(({ name: net }) => net) } : cutNets(read.schematic, between.map(({ net }) => net), going)];
  const { command, symbols } = await cutCommand(host, document, name, read, circuit, { runs: plans.flatMap(({ runs }) => runs), names: plans.flatMap(({ names }) => names) });
  return { command, symbols, failed: plans.flatMap(({ failed }) => failed) };
}

/** A symbol that does not part the circuit, as the page says it. */
export interface OpenSymbol {
  readonly handle: string;
  readonly state: SymbolState;
}

/** The design's symbols that are not complete (D44). */
export const openSymbols = (circuit: Circuit, index: SheetIndex): OpenSymbol[] =>
  [...index.symbols.keys()].map((handle) => ({ handle, state: circuit.symbolState(handle) })).filter(({ state }) => !state.complete);

/**
 * The names beside the signals of every symbol, which follow the labels of their nets (D45): the command that brings them up to date, as `circuit`
 * has the nets. Symbols the user's own command changes (`own`) have theirs from it.
 */
export async function symbolNamesCommand(host: StylesHost, document: CadDocument, name: string, circuit: Circuit, index: SheetIndex, own: ReadonlySet<string>): Promise<Command> {
  const nameOf = new Map(circuit.nets.flatMap((net) => net.wires.map((wire) => [wire, net.named ? net.name : ''] as const)));
  const stale = new Map<string, string[]>();
  if (index.symbols.size === 0) return emptyCommand(name);
  const cells = new Map<string, number | null>();
  for (const layout of sheetsOf(document)) {
    if (layout.associatedBlock === null) continue;
    for (const [handle, { entity, cell }] of await sheetItems(host, hex(layout.associatedBlock.handle))) {
      const wires = entity instanceof PcbBoardSymbol && !own.has(handle) ? index.symbols.get(handle) : undefined;
      if (wires === undefined) continue;
      const names = wires.map((wire) => nameOf.get(wire) ?? '');
      if (names.length !== (entity as PcbBoardSymbol).signals.length || names.every((now, at) => now === (entity as PcbBoardSymbol).signals[at].name)) continue;
      stale.set(handle, names);
      cells.set(handle, cell);
    }
  }
  if (stale.size === 0) return emptyCommand(name);
  const copies = await copiesOf(host, [...stale.keys()].map((handle) => ({ handle, cell: cells.get(handle) ?? null })));
  for (const { records, entity } of copies) {
    const names = stale.get(records[0][0])!;
    (entity as PcbBoardSymbol).signals.forEach((each, at) => (each.name = names[at]));
  }
  return replaceCommand(name, copies);
}
