import {
  footprintOfPart,
  implementationOf,
  ON_NO_BOARD,
  PcbConnectionKind,
  PcbImplementation,
  PcbPartFootprint,
  sendParts,
  type CadDocument,
  type Command,
  type PcbBoard,
  type PcbDesign,
} from '@mintplayer/mercator-cad';
import { Arranger, boardRoom, connectorBox, cutApart, partRoom, splitCircuit, type Circuit, type CircuitSplit, type SchematicNet } from '@mintplayer/mercator-pcb';
import { footprintPadNets, inTheWay, placementsOf, planConnections, plugConnector, stackOfConnection, type BoardPlacement, type BoardsChange, type ConnectionsPlan } from '@mintplayer/mercator-snap';
import type { PcbSplitAsk, PcbSplitFacts } from '../annotate/annotation.protocol';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { arrangeFacts } from './pcb-arrange';
import { circuitOf, designPlan, designSchematic, netFacts, padNumbers, partFacts, type DesignPlan, type DesignSheets, type ImplementationPlan } from './pcb-board';
import { footprintBoxes } from './pcb-board-items';
import { outlineCommand } from './pcb-board-setup';
import { cutCommand } from './pcb-board-symbols';
import { crossingNets } from './pcb-wiring';

// "Suggest a split" (docs/mercator_multi_board_PRD.md D18, D19): which parts could go on which board, with the connectors that takes, and the
// implementation that comes of it. The connections are those the design would get: they are planned by what plans them afterwards.

/** Place all still finds room for parts that take this share of a board with an edge (S10): one in 1.4. */
const PACKED = 1.4;
/** The connectors are only known once the parts are divided, and take room themselves: so often the division is made again with their room kept free. */
const ROUNDS = 4;
/** A board whose size follows from its parts is at least this wide and high, in mm. */
const LEAST = 10;
/** How long the parts of a board are arranged at most, in ms. */
const ARRANGING = 1500;

const inOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** The design with the footprints its parts have in one implementation, and the room each takes; a part without a footprint takes none. */
function partRooms(document: CadDocument, all: DesignPlan, { implementation, plan, places }: ImplementationPlan): Map<number, readonly [number, number]> {
  const boxOf = footprintBoxes(document);
  const rooms = new Map<number, readonly [number, number]>();
  for (const { id, footprint } of all.parts.values()) {
    // One for no board at all stays out of it.
    if (places.of(id) === ON_NO_BOARD) continue;
    const name = footprintOfPart(implementation, id, footprint);
    const block = document.blockRecords.get(name);
    const box = block === null ? null : boxOf(name);
    const pads = block === null ? [] : footprintPadNets(plan, id, padNumbers(block)).map(([, net]) => ({ x: 0, y: 0, net }));
    rooms.set(id, box === null ? [0, 0] : partRoom({ box, pads }));
  }
  return rooms;
}

/** The connections a division would get (D9): between its boards, numbered from 1. */
function connectionsFor(design: PcbDesign, all: DesignPlan, { implementation }: ImplementationPlan, boards: number, { boardOf }: CircuitSplit): ConnectionsPlan {
  const divided = Object.assign(new PcbImplementation(), { boards: Array.from({ length: boards }, (_, at) => at + 1) });
  const parts = [...partFacts(all.parts).values()].map((part) => ({ ...part, footprint: footprintOfPart(implementation, part.id, part.footprint) }));
  const of = (part: number): number | null => (boardOf.has(part) ? boardOf.get(part)! + 1 : null);
  const nets = crossingNets(design, divided, all.nets, netFacts(all.schematic, all.circuit.nets), parts, all.circuit, { of });
  let [id, name] = [0, 0];
  return planConnections({
    boards: divided.boards,
    connections: [],
    stacks: [],
    // Each signal that leads to another board gets its symbol with the proposal.
    nets: nets.map((net) => ({ ...net, leads: net.leads || (!net.supply && net.boards.length > 1) })),
    renumbered: new Map(),
    take: () => ++id,
    designator: () => `J${++name}`,
  });
}

/** The connectors on each board, with the room they take. */
function connectorRooms({ connections, stacks }: ConnectionsPlan, boards: number): (readonly [number, number])[][] {
  const rooms: (readonly [number, number])[][] = Array.from({ length: boards }, () => []);
  for (const connection of connections) {
    for (const { board } of connection.plugs) {
      const { connector } = plugConnector(connection, stackOfConnection(stacks, connection), board);
      rooms[board - 1].push(partRoom({ box: connectorBox(connector), pads: connection.contacts.map(({ net }) => ({ x: 0, y: 0, net })) }));
    }
  }
  return rooms;
}

/** The size of a board that is as large as its parts need, in mm; a width or a height that the user gave stays. */
function sizeFor(rooms: readonly (readonly [number, number])[], width: number, height: number): [number, number] {
  const [w, h] = boardRoom(rooms).map((length) => Math.max(LEAST, length));
  const given = Math.max(width, height);
  if (given <= 0) return [w, h];
  const other = Math.max(LEAST, Math.ceil((w * h) / given / 5) * 5);
  return width > 0 ? [width, other] : [other, height];
}

const areaOf = (rooms: readonly (readonly [number, number])[]): number => rooms.reduce((sum, [w, h]) => sum + w * h, 0);

/** A proposal (D18): the parts per board, the connections between them, and how full each board is. Null for a design without parts. */
export async function splitFacts(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, ask: Omit<PcbSplitAsk, 'q'>): Promise<PcbSplitFacts | null> {
  const implementation = implementationOf(design, board);
  if (implementation === null || ask.boards.length === 0) return null;
  const all = await designPlan(host, document, design);
  const own = all.implementations.find((plan) => plan.implementation === implementation)!;
  const { circuit } = all;
  const rooms = partRooms(document, all, own);
  if (rooms.size === 0) return null;
  const marked = new Set(ask.kept ?? design.nets.filter(({ keep }) => keep).map(({ name }) => name));
  const edge = 2 * board.rules.copperToEdge;
  /** What fits between the edges of a board of this size. */
  const held = (width: number, height: number): number => (Math.max(0, width - edge) * Math.max(0, height - edge)) / PACKED;

  let connectors: (readonly [number, number])[][] = ask.boards.map(() => []);
  let split: CircuitSplit;
  let plan: ConnectionsPlan;
  for (let round = 1; ; round++) {
    split = splitCircuit(circuit, all.schematic, {
      boards: ask.boards.map(({ width, height, closed }, at) => ({ room: width > 0 && height > 0 ? Math.max(0, held(width, height) - areaOf(connectors[at])) : null, closed })),
      balance: ask.balance,
      areas: new Map([...rooms].map(([part, [w, h]]) => [part, w * h])),
      fixed: new Map(ask.fixed.filter(({ part }) => rooms.has(part)).map(({ part, board: at }) => [part, at])),
      kept: new Set([...marked, ...circuit.together]),
    });
    plan = connectionsFor(design, all, own, ask.boards.length, split);
    const now = connectorRooms(plan, ask.boards.length);
    const kept = now.every((each, at) => areaOf(each) <= areaOf(connectors[at]) + 1e-6);
    if (kept || round === ROUNDS || ask.boards.every(({ width, height }) => !(width > 0 && height > 0))) {
      connectors = now;
      break;
    }
    connectors = now.map((each, at) => (areaOf(each) > areaOf(connectors[at]) ? each : connectors[at]));
  }

  const nameOf = new Map(all.nets.nets.map(({ id, name }) => [id, name]));
  const supplies = new Set(circuit.pieces.filter(({ supply }) => supply).map(({ name }) => name));
  const named = (part: number) => ({ part, designator: all.parts.get(part)?.designator ?? '' });
  const partsOn = ask.boards.map((_, at) => [...split.boardOf].filter(([, on]) => on === at).map(([part]) => part));
  const boardsOf = (parts: readonly number[]): number => new Set(parts.flatMap((part) => split.boardOf.get(part) ?? [])).size;
  const sheets = new Map<string, number[]>();
  for (const [part, on] of all.partSheets) for (const sheet of rooms.has(part) ? on : []) sheets.set(sheet, [...(sheets.get(sheet) ?? []), part]);
  return {
    boards: ask.boards.map(({ width, height }, at) => {
      const taken = [...partsOn[at].map((part) => rooms.get(part)!), ...connectors[at]];
      const sized = width > 0 && height > 0;
      const [w, h] = sized ? [width, height] : sizeFor(taken, width, height);
      return { parts: partsOn[at].map(named).sort((a, b) => inOrder.compare(a.designator, b.designator)), width: w, height: h, full: held(w, h) > 0 ? areaOf(taken) / held(w, h) : Infinity };
    }),
    units: split.units.filter((parts) => parts.length > 1),
    links: plan.connections.map(({ kind, family, rows, pins, contacts, plugs }) => {
      const names = [...new Set(contacts.map(({ net }) => nameOf.get(net) ?? ''))];
      return { kind: kind === PcbConnectionKind.Ribbon ? ('ribbon' as const) : ('stacked' as const), family, rows, pins, used: contacts.length, boards: plugs.map(({ board: at }) => at - 1), signals: names.filter((name) => !supplies.has(name)), supplies: names.filter((name) => supplies.has(name)) };
    }),
    waiting: plan.waiting.map((net) => nameOf.get(net) ?? ''),
    symbols: circuit.pieces.filter(({ supply, parts }) => !supply && boardsOf(parts) > 1).map(({ name }) => name),
    kept: [...marked].sort(inOrder.compare),
    together: [...circuit.together].sort(inOrder.compare),
    sheets: [...sheets].map(([name, parts]) => ({ name, parts })),
  };
}

type SplitChange = Extract<BoardsChange, { do: 'split' }>;

const crossing = (circuit: Circuit, of: (part: number) => number | null): SchematicNet[] =>
  circuit.pieces.filter(({ supply, parts }) => !supply && new Set(parts.flatMap((part) => of(part) ?? [])).size > 1).map(({ net }) => net);

/** Where the parts of an accepted proposal go, and where the schematic is cut for it; the message when the design is no longer the one it was made of. */
function cutFor(read: DesignSheets, circuit: Circuit, { boards }: SplitChange) {
  const boardOf = new Map(boards.flatMap(({ parts }, at) => parts.map((part) => [part, at] as const)));
  const of = (part: number): number | null => boardOf.get(part) ?? null;
  const cuts = cutApart(read.schematic, crossing(circuit, of), of);
  if ([...boardOf.keys()].some((part) => !read.parts.has(part))) return 'pcbSplitStale';
  return cuts.failed.length > 0 ? `pcbSendNotCut:${[...new Set(cuts.failed)].join(', ')}` : cuts;
}

/** Why a proposal can't be taken over now, or null: asked before anything is made. */
export async function splitRefusal(host: StylesHost, document: CadDocument, design: PcbDesign, shown: PcbBoard, change: SplitChange): Promise<string | null> {
  const implementation = implementationOf(design, shown);
  if (implementation === null || change.boards.length === 0) return 'pcbBoardUnknown';
  if (change.boards.some(({ width, height }) => !(width > 0 && height > 0))) return 'pcbBoardInvalid';
  const all = await designPlan(host, document, design);
  const { places } = all.implementations.find((plan) => plan.implementation === implementation)!;
  const known = new Set(change.boards.flatMap(({ parts }) => parts));
  // Somebody drew another part meanwhile.
  if ([...all.parts.keys()].some((part) => !known.has(part) && places.of(part) !== ON_NO_BOARD)) return 'pcbSplitStale';
  const read = await designSchematic(host, document);
  const cuts = cutFor(read, circuitOf(read, design), change);
  return typeof cuts === 'string' ? cuts : null;
}

/** The edges of the boards that were made for a proposal, each a rectangle of the size it says. */
export function splitEdges(host: StylesHost, document: CadDocument, made: readonly PcbBoard[], { boards }: SplitChange, name: string): Command {
  return made.reduce((command, board, at) => {
    const { width, height } = boards[at];
    return joined(command, outlineCommand(host, document, board, [[0, 0, 0], [width, 0, 0], [width, height, 0], [0, height, 0]], name));
  }, emptyCommand(name));
}

/** The parts sent to their boards and the schematic cut for it, on the new implementation in place; the caller stores the design with the command. */
export async function splitCommand(host: StylesHost, document: CadDocument, design: PcbDesign, made: PcbImplementation, like: PcbImplementation, change: SplitChange, name: string): Promise<Command | string> {
  const read = await designSchematic(host, document);
  const circuit = circuitOf(read, design);
  const cuts = cutFor(read, circuit, change);
  if (typeof cuts === 'string') return cuts;
  const { command } = await cutCommand(host, document, name, read, circuit, cuts);
  const none = like.parts.filter(({ board }) => board === ON_NO_BOARD).map(({ part }) => part);
  if (none.length > 0) sendParts(made, none, ON_NO_BOARD);
  change.boards.forEach(({ parts }, at) => sendParts(made, [...parts], made.boards[at]));
  made.footprints = like.footprints.map(({ part, footprint }) => Object.assign(new PcbPartFootprint(), { part, footprint }));
  const kept = new Set(change.kept);
  for (const net of design.nets) net.keep = kept.has(net.name);
  return command;
}

/** Where the parts that wait for a board go on it, as Place all has it, and how many found no room. */
export async function arrangedParts(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard): Promise<{ readonly place: BoardPlacement[]; readonly left: number }> {
  const facts = await arrangeFacts(host, document, design, board, []);
  if (facts.parts.length === 0) return { place: [], left: 0 };
  const arranger = new Arranger({ ...facts, fixed: inTheWay(facts.parts, facts.fixed), seed: 0 });
  const until = performance.now() + ARRANGING;
  while (performance.now() < until && arranger.step(100));
  const { placed, left } = arranger.result();
  return { place: placementsOf(facts.parts, placed).place, left: left.length };
}
