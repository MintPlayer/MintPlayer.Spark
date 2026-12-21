import { PcbConnection, PcbConnectionKind, PcbContact, PcbPlug, PcbStack, PcbStackBoard, type PcbDesign, type PcbImplementation } from '@mintplayer/mercator-cad';
import { CONNECTOR_FAMILIES, connectorFamily, connectorSize, type ConnectorFamily } from '@mintplayer/mercator-pcb';
import { connectionKind, isCable, mostBoards, onStackBoard, plugConnector, putContact, sizeConnection, stackOfConnection } from './pcb-connections';

// What the user changes about the connections between boards (docs/mercator_multi_board_PRD.md D11, D13, D17, D41), on the implementation itself. The plan
// (`planConnections`) then works out the rest: the supplies, the connectors each board needs, and which signals still wait.

export type ConnectionChange =
  /** A connection of the user's own, beside those Mercator makes: for so many nets, or as many pins as its kind starts with. */
  | { readonly do: 'new'; readonly boards: readonly [number, number]; readonly kind: PcbConnectionKind; readonly nets?: number }
  /** Without it, its signals go over another connection, or over a new one. */
  | { readonly do: 'delete'; readonly connection: number }
  | { readonly do: 'name'; readonly connection: number; readonly name: string }
  | { readonly do: 'kind'; readonly connection: number; readonly kind: PcbConnectionKind }
  | { readonly do: 'connector'; readonly connection: number; readonly family: string; readonly rows: number }
  | { readonly do: 'pins'; readonly connection: number; readonly pins: number }
  /** What a pin of it carries, in ampere; 0 = its family's careful default. */
  | { readonly do: 'current'; readonly connection: number; readonly current: number }
  /** How long its cable is, in the drawing's unit; 0 = not known. */
  | { readonly do: 'length'; readonly connection: number; readonly length: number }
  /** Whether a flat cable has its contacts on opposite sides at its ends, or on the same side. */
  | { readonly do: 'sides'; readonly connection: number; readonly opposite: boolean }
  /** Two contacts change nets; one of them may be spare. */
  | { readonly do: 'swap'; readonly connection: number; readonly contacts: readonly [number, number] }
  /** A contact that its net has beside another one becomes spare. A supply takes it again when its current needs it. */
  | { readonly do: 'free'; readonly connection: number; readonly contact: number }
  /** A net goes over another connection. */
  | { readonly do: 'carry'; readonly connection: number; readonly net: number; readonly to: number }
  /** Its connectors that the user took off a board are put there again. */
  | { readonly do: 'again'; readonly connection: number }
  /** The boards of a stack, from the bottom up. */
  | { readonly do: 'order'; readonly stack: number; readonly boards: readonly number[] }
  /** A board of a stack the other way up. */
  | { readonly do: 'flip'; readonly stack: number; readonly board: number };

/**
 * Why a change is not made: it is about something that is gone; the connector has too few pins; each board is in a stack of its own; or the cable has two ends
 * and the connection is on more boards.
 */
export type ConnectionRefusal = 'unknown' | 'full' | 'twoStacks' | 'twoEnds';

/** How many pins a connection of the user's own starts with, when nobody knows yet: a cable that is made by hand has few wires. */
const startPins = (kind: PcbConnectionKind): number => (kind === PcbConnectionKind.Cable || kind === PcbConnectionKind.Wires ? 4 : 10);

const familyOf = (kind: PcbConnectionKind): ConnectorFamily => CONNECTOR_FAMILIES.find((family) => family.kind === connectionKind(kind))!;
/** Two rows where there are. */
const rowsOf = ({ rows }: ConnectorFamily): number => Math.max(...rows);

/** The names of the connectors between boards, which no part of the schematic gets (D9). */
export const connectorNames = (design: PcbDesign): string[] => design.implementations.flatMap(({ connections }) => connections.flatMap(({ plugs }) => plugs.map(({ designator }) => designator)));

const highest = (connection: PcbConnection): number => Math.max(0, ...connection.contacts.map(({ number }) => number));

/** The stack that has these boards in it, made or added to; null when they are in two. */
function stackFor(implementation: PcbImplementation, boards: readonly number[], take: () => number): PcbStack | null {
  const found = implementation.stacks.filter((stack) => stack.boards.some(({ board }) => boards.includes(board)));
  if (found.length > 1) return null;
  const [stack = Object.assign(new PcbStack(), { id: take() })] = found;
  if (found.length === 0) implementation.stacks.push(stack);
  for (const board of implementation.boards) {
    if (boards.includes(board) && !stack.boards.some((one) => one.board === board)) stack.boards.push(Object.assign(new PcbStackBoard(), { board }));
  }
  return stack;
}

/** A connector that stands elsewhere, and maybe on the other side, from now on: a part of its own, which looks for a place. */
const anew = (plug: PcbPlug, take: () => number): PcbPlug => Object.assign(new PcbPlug(), plug, { part: take(), placed: false });

/** Makes the change, on the implementation in place. Null when it is made. `take`: a new id of the design. */
export function changeConnection(implementation: PcbImplementation, change: ConnectionChange, take: () => number): ConnectionRefusal | null {
  if (change.do === 'new') {
    const [a, b] = change.boards;
    if (a === b || !change.boards.every((board) => implementation.boards.includes(board))) return 'unknown';
    const stacked = change.kind === PcbConnectionKind.Stacked;
    const stack = stacked ? stackFor(implementation, change.boards, take) : null;
    if (stacked && stack === null) return 'twoStacks';
    const family = familyOf(change.kind);
    const rows = rowsOf(family);
    const plugs = change.boards.map((board) => Object.assign(new PcbPlug(), { part: take(), board }));
    const made = Object.assign(new PcbConnection(), { id: take(), kind: change.kind, family: family.key, rows, pins: connectorSize(family, rows, startPins(change.kind)), plugs, stack: stack?.id ?? 0, own: true });
    if (change.nets !== undefined) sizeConnection(made, change.nets);
    implementation.connections.push(made);
    return null;
  }
  if (change.do === 'order' || change.do === 'flip') {
    const stack = implementation.stacks.find(({ id }) => id === change.stack);
    if (stack === undefined) return 'unknown';
    if (change.do === 'flip') {
      const at = stack.boards.find(({ board }) => board === change.board);
      return at === undefined ? 'unknown' : (turnOver(implementation, stack, at), null);
    }
    const boards = change.boards.flatMap((board) => stack.boards.find((one) => one.board === board) ?? []);
    if (new Set(boards).size !== stack.boards.length) return 'unknown';
    stack.boards = boards;
    return null;
  }

  const connection = implementation.connections.find(({ id }) => id === change.connection);
  if (connection === undefined) return 'unknown';
  if (change.do === 'delete') implementation.connections = implementation.connections.filter((one) => one !== connection);
  else if (change.do === 'name') connection.name = change.name.trim();
  else if (change.do === 'current') connection.pinCurrent = Number.isFinite(change.current) ? Math.max(0, change.current) : 0;
  else if (change.do === 'length') connection.length = Number.isFinite(change.length) ? Math.max(0, change.length) : 0;
  else if (change.do === 'sides') connection.oppositeSides = change.opposite;
  else if (change.do === 'again') for (const plug of connection.plugs) plug.placed = false;
  else if (change.do === 'kind') return otherKind(implementation, connection, change.kind, take);
  else if (change.do === 'connector') {
    const family = CONNECTOR_FAMILIES.find(({ key }) => key === change.family);
    if (family === undefined || family.kind !== connectorFamily(connection.family).kind || !family.rows.includes(change.rows)) return 'unknown';
    return sized(connection, family.key, change.rows);
  } else if (change.do === 'pins') {
    if (!connectorFamily(connection.family).sizes(connection.rows).includes(change.pins)) return 'unknown';
    if (change.pins < highest(connection)) return 'full';
    connection.pins = change.pins;
  } else if (change.do === 'swap') {
    const [a, b] = change.contacts;
    if (![a, b].every((number) => number >= 1 && number <= connection.pins)) return 'unknown';
    for (const contact of connection.contacts) contact.number = contact.number === a ? b : contact.number === b ? a : contact.number;
    connection.contacts.sort((one, other) => one.number - other.number);
  } else if (change.do === 'free') {
    const net = contactNet(connection.contacts, change.contact);
    if (net === 0 || connection.contacts.filter((contact) => contact.net === net).length < 2) return 'unknown';
    connection.contacts = connection.contacts.filter(({ number }) => number !== change.contact);
  } else {
    const to = implementation.connections.find(({ id }) => id === change.to);
    if (to === undefined || to === connection || !connection.contacts.some(({ net }) => net === change.net)) return 'unknown';
    if (!to.contacts.some(({ net }) => net === change.net) && !putContact(to, change.net)) return 'full';
    connection.contacts = connection.contacts.filter(({ net }) => net !== change.net);
  }
  return null;
}

/** Another connector with at least as many pins, when there is one with room for every net it has. */
function sized(connection: PcbConnection, family: string, rows: number): ConnectionRefusal | null {
  const pins = connectorSize(connectorFamily(family), rows, Math.max(connection.pins, highest(connection)));
  if (pins < highest(connection)) return 'full';
  Object.assign(connection, { family, rows, pins });
  return null;
}

/** Plugged into each other, or over a cable (D15). The nets keep their contacts. */
function otherKind(implementation: PcbImplementation, connection: PcbConnection, kind: PcbConnectionKind, take: () => number): ConnectionRefusal | null {
  if (connection.kind === kind) return null;
  if (connection.plugs.length > mostBoards(kind)) return 'twoEnds';
  const cable = isCable({ kind });
  const family = familyOf(kind);
  const [was, stack] = [stackOfConnection(implementation.stacks, connection), cable ? null : stackFor(implementation, connection.plugs.map(({ board }) => board), take)];
  if (!cable && stack === null) return 'twoStacks';
  // A connector on the side that is up has the same pins at the same places as the one for a ribbon cable: it stays, with its tracks.
  const stays = new Set(connection.plugs.filter(({ board }) => kind === PcbConnectionKind.Ribbon && was !== null && !plugConnector(connection, was, board).bottom && !was.boards.some((one) => one.board === board && one.flipped)));
  const refused = sized(connection, family.key, family.rows.includes(connection.rows) ? connection.rows : family.rows[0]);
  if (refused !== null) return refused;
  Object.assign(connection, { kind, stack: stack?.id ?? 0, plugs: connection.plugs.map((plug) => (stays.has(plug) ? plug : anew(plug, take))) });
  return null;
}

/** A board lies the other way up, with its first connector where it is: the board turns about it, as a page of a book does. */
function turnOver(implementation: PcbImplementation, stack: PcbStack, at: PcbStackBoard): void {
  const connection = implementation.connections.find((one) => stackOfConnection(implementation.stacks, one) === stack && one.plugs.some(({ board }) => board === at.board));
  const x = connection === undefined ? 0 : connection.x;
  const [on] = onStackBoard(at, [x, 0]);
  at.flipped = !at.flipped;
  at.dx = at.flipped ? on + x : on - x;
}

/** The nets of a stack as `suggestedOrders` wants them: the boards that use each contact. */
export const stackNets = (connections: readonly { readonly contacts: readonly { readonly users: readonly number[] }[] }[]): (readonly number[])[] =>
  connections.flatMap(({ contacts }) => contacts.map(({ users }) => users).filter((users) => users.length > 1));

/** A contact as it is called in a connection's plan; spare without a net. */
export const contactNet = (contacts: readonly PcbContact[], number: number): number => contacts.find((contact) => contact.number === number)?.net ?? 0;
