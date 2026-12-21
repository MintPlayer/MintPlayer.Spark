import { PcbConnection, PcbConnectionKind, PcbContact, PcbPlug, PcbStack, PcbStackBoard } from '@mintplayer/mercator-cad';
import { connectorFamily, connectorPins, connectorSize, mate, type Connector, type ConnectorKind, type NumberedPoint } from '@mintplayer/mercator-pcb';

// What joins the boards of an implementation (docs/mercator_multi_board_PRD.md D9, D11, D13, D41): which signal is on which contact of which connection, worked
// out again after every change of the schematic or of where the parts are. A signal that has a contact keeps it, because somebody may have made
// the cable. A connection grows when it is full, and never shrinks by itself.

/** A net as the connections need it. */
export interface CrossingNet {
  /** PcbNet.id. */
  readonly id: number;
  readonly name: string;
  /** The boards that have a pad of it. */
  readonly boards: readonly number[];
  readonly supply: boolean;
  /**
   * Whether a board connection symbol says that it goes to another board (D44). A supply without one goes along on the connections there are, and none is
   * made for it.
   */
  readonly leads: boolean;
  /** The other side of its differential pair; 0 for none. */
  readonly partner: number;
  /** Whether it wants a ground beside it. */
  readonly fast: boolean;
  /** A supply's current in ampere; 0 = not known. */
  readonly current: number;
}

export interface ConnectionsAsk {
  /** The implementation's boards, in its own order. */
  readonly boards: readonly number[];
  readonly connections: readonly PcbConnection[];
  readonly stacks: readonly PcbStack[];
  readonly nets: readonly CrossingNet[];
  /** What each net that is gone became; 0 for none. */
  readonly renumbered: ReadonlyMap<number, number>;
  /** A new id of the design. */
  readonly take: () => number;
  /** The next free name of a connector. */
  readonly designator: () => string;
}

/** What the plan did to a connection, for the message. */
export interface ConnectionNews {
  readonly what: 'made' | 'grown' | 'gone';
  readonly connection: PcbConnection;
}

export interface ConnectionsPlan {
  readonly connections: PcbConnection[];
  readonly stacks: PcbStack[];
  readonly changed: boolean;
  readonly news: readonly ConnectionNews[];
  /** The nets without a contact, because what would carry them is at its largest (D11), by id. */
  readonly waiting: readonly number[];
  /** The boards that need a net of a connection there: they have a pad of it, or another connection takes it on from them. */
  usersOf(connection: PcbConnection, net: number): readonly number[];
}

const copyOf = (connection: PcbConnection): PcbConnection =>
  Object.assign(new PcbConnection(), connection, {
    contacts: connection.contacts.map((contact) => Object.assign(new PcbContact(), contact)),
    plugs: connection.plugs.map((plug) => Object.assign(new PcbPlug(), plug)),
  });

const copyOfStack = (stack: PcbStack): PcbStack => Object.assign(new PcbStack(), stack, { boards: stack.boards.map((board) => Object.assign(new PcbStackBoard(), board)) });

const KINDS: Readonly<Record<PcbConnectionKind, ConnectorKind>> = {
  [PcbConnectionKind.Stacked]: 'stacked',
  [PcbConnectionKind.Ribbon]: 'ribbon',
  [PcbConnectionKind.Cable]: 'cable',
  [PcbConnectionKind.Wires]: 'wires',
  [PcbConnectionKind.Flat]: 'flat',
};

/** A kind of connection as the connector families call it. */
export const connectionKind = (kind: PcbConnectionKind): ConnectorKind => KINDS[kind] ?? 'ribbon';

/** Whether two boards are joined by a cable or wires, and not plugged into each other (D15). */
export const isCable = ({ kind }: Pick<PcbConnection, 'kind'>): boolean => kind !== PcbConnectionKind.Stacked;

/** How many boards a connection can join: a ribbon cable takes a plug anywhere, other cables have two ends. */
export const mostBoards = (kind: PcbConnectionKind): number => (kind === PcbConnectionKind.Stacked || kind === PcbConnectionKind.Ribbon ? Infinity : 2);

/** Whether a supply is a ground, by its name. */
export const isGround = (name: string): boolean => /GND|VSS|GROUND|^0V$/i.test(name);

/** What a pin of a connection carries, in ampere (D14). */
export const pinCurrent = (connection: Pick<PcbConnection, 'family' | 'pinCurrent'>): number => (connection.pinCurrent > 0 ? connection.pinCurrent : connectorFamily(connection.family).current);

/** How many contacts a supply needs on a connection (D13). */
export const supplyPins = (connection: Pick<PcbConnection, 'family' | 'pinCurrent'>, current: number): number => Math.max(1, Math.ceil(current / pinCurrent(connection) - 1e-9));

/**
 * The nets of a new connection in the order of its contacts (D13): the supplies first, then each pair with its sides beside each other and a ground after it, each
 * fast signal with a ground, and the others. A net stands in it once for each contact it gets.
 */
export function contactOrder(nets: readonly CrossingNet[], connection: Pick<PcbConnection, 'family' | 'pinCurrent'>): number[] {
  const supplies = nets.filter(({ supply }) => supply);
  const ground = supplies.find(({ name }) => isGround(name));
  const times = (net: CrossingNet): number[] => Array.from({ length: supplyPins(connection, net.current) }, () => net.id);
  const beside = ground === undefined ? [] : [ground.id];
  const signals = nets.filter(({ supply }) => !supply);
  const order = [...supplies.filter((net) => net !== ground).flatMap(times), ...(ground === undefined ? [] : times(ground))];
  const done = new Set<number>();
  for (const net of signals) {
    const partner = signals.find(({ id }) => id === net.partner);
    if (done.has(net.id) || partner === undefined) continue;
    order.push(net.id, partner.id, ...beside);
    done.add(net.id).add(partner.id);
  }
  for (const { id, fast } of signals) if (fast && !done.has(id)) order.push(...[id, ...beside]), done.add(id);
  return [...order, ...signals.filter(({ id }) => !done.has(id)).map(({ id }) => id)];
}

/** Gives a net the first free contact; the connector grows for it when it is full (D11). False when it is at its largest. */
export function putContact(connection: PcbConnection, net: number): boolean {
  const taken = new Set(connection.contacts.map(({ number }) => number));
  let number = 1;
  while (taken.has(number)) number++;
  const pins = number <= connection.pins ? connection.pins : connectorSize(connectorFamily(connection.family), connection.rows, number);
  if (number > pins) return false;
  connection.pins = pins;
  connection.contacts.push(Object.assign(new PcbContact(), { number, net }));
  connection.contacts.sort((a, b) => a.number - b.number);
  return true;
}

/** Up to this many contacts stand in a single row. */
const ONE_ROW = 4;

/** The size of a new connection that so many contacts go over: about one spare in ten, and one row as long as it is short. */
export function sizeConnection(connection: PcbConnection, contacts: number): void {
  const family = connectorFamily(connection.family);
  const pins = contacts + Math.max(1, Math.ceil(contacts / 10));
  connection.rows = family.rows.includes(2) && (pins > ONE_ROW || !family.rows.includes(1)) ? 2 : 1;
  connection.pins = connectorSize(family, connection.rows, pins);
}

/** The connections of an implementation as they change, with what each question needs of them. */
class Wiring {
  readonly stacks: PcbStack[];
  connections: PcbConnection[];
  /** The connections made now: their nets in the order they came, which get their contacts at the end. */
  readonly made = new Map<PcbConnection, Set<number>>();

  constructor(private readonly ask: ConnectionsAsk) {
    const known = new Set(ask.boards);
    this.stacks = ask.stacks.map(copyOfStack);
    for (const stack of this.stacks) stack.boards = stack.boards.filter(({ board }) => known.has(board));
    this.connections = ask.connections.map(copyOf);
    for (const connection of this.connections) connection.plugs = connection.plugs.filter(({ board }) => known.has(board));
    this.connections = this.connections.filter((connection) => this.reach(connection).length > 1);
  }

  stackOf(connection: PcbConnection): PcbStack | undefined {
    return isCable(connection) ? undefined : this.stacks.find(({ id }) => id === connection.stack);
  }

  /** The boards it joins, or can: a cable's plugs, or all of its stack. */
  reach(connection: PcbConnection): number[] {
    return isCable(connection) ? connection.plugs.map(({ board }) => board) : (this.stackOf(connection)?.boards.map(({ board }) => board) ?? []);
  }

  carries(connection: PcbConnection, net: number): boolean {
    return this.made.get(connection)?.has(net) ?? connection.contacts.some((contact) => contact.net === net);
  }

  /** The boards that use a net here: those with a pad of it, and those from where another connection takes it on. */
  users(connection: PcbConnection, net: CrossingNet): number[] {
    const others = this.connections.filter((other) => other !== connection && (isCable(other) || isCable(connection)) && this.carries(other, net.id));
    return this.reach(connection).filter((board) => net.boards.includes(board) || others.some((other) => this.reach(other).includes(board)));
  }

  drop(connection: PcbConnection, net: number): void {
    this.made.get(connection)?.delete(net);
    connection.contacts = connection.contacts.filter((contact) => contact.net !== net);
  }

  private most(connection: PcbConnection): number {
    return connectorSize(connectorFamily(connection.family), connection.rows, Infinity);
  }

  /** 0 = a free contact, 1 = it has to grow, null = it is full and at its largest. */
  room(connection: PcbConnection): 0 | 1 | null {
    const made = this.made.get(connection);
    if (made !== undefined) return made.size < this.most(connection) - 1 ? 0 : null;
    if (connection.contacts.length < connection.pins) return 0;
    return connection.pins < this.most(connection) ? 1 : null;
  }

  /** Gives a net the first free contact, on a connection with room. */
  put(connection: PcbConnection, net: number): void {
    const made = this.made.get(connection);
    if (made === undefined) putContact(connection, net);
    else made.add(net);
  }

  /** The boards a net is on already, from its first one over the connections that carry it. */
  joined(net: CrossingNet): Set<number> {
    const at = new Set([net.boards[0]]);
    const carriers = this.connections.filter((connection) => this.carries(connection, net.id));
    for (let grew = true; grew; ) {
      grew = false;
      for (const connection of carriers) {
        const reach = this.reach(connection);
        if (!reach.some((board) => at.has(board)) || reach.every((board) => at.has(board))) continue;
        reach.forEach((board) => at.add(board));
        grew = true;
      }
    }
    return at;
  }

  /** The fewest connections that lead from `at` to one of `to`; null when there is no way. */
  way(at: ReadonlySet<number>, to: ReadonlySet<number>, usable: (connection: PcbConnection) => boolean): PcbConnection[] | null {
    const from = new Map<number, readonly PcbConnection[]>([...at].map((board) => [board, []]));
    const queue = [...at];
    const ordered = this.connections.filter(usable).sort((a, b) => (this.room(a) ?? 2) - (this.room(b) ?? 2));
    for (let board = queue.shift(); board !== undefined; board = queue.shift()) {
      const way = from.get(board)!;
      if (to.has(board)) return [...way];
      for (const connection of ordered) {
        const reach = this.reach(connection);
        if (!reach.includes(board)) continue;
        for (const next of reach) {
          if (from.has(next)) continue;
          from.set(next, [...way, connection]);
          queue.push(next);
        }
      }
    }
    return null;
  }

  /**
   * Joins two boards that nothing joins: plugged into each other, on top of the stack one of them is in, or by a cable between two stacks (a board is
   * in one stack only).
   */
  join(a: number, b: number): void {
    const stackWith = (board: number): PcbStack | undefined => this.stacks.find(({ boards }) => boards.some((one) => one.board === board));
    const [of, other] = [stackWith(a), stackWith(b)];
    if (of !== undefined && other !== undefined && of !== other) {
      this.add({ kind: PcbConnectionKind.Ribbon, family: 'idc254', stack: 0 }, [a, b]);
      return;
    }
    let stack = of ?? other;
    if (stack === undefined) {
      stack = Object.assign(new PcbStack(), { id: this.ask.take() });
      this.stacks.push(stack);
    }
    for (const board of this.ask.boards) {
      if ((board === a || board === b) && !stack.boards.some((one) => one.board === board)) stack.boards.push(Object.assign(new PcbStackBoard(), { board }));
    }
    if (!this.connections.some((connection) => this.stackOf(connection) === stack)) this.add({ kind: PcbConnectionKind.Stacked, family: 'p254', stack: stack.id }, []);
  }

  private add(over: Pick<PcbConnection, 'kind' | 'family' | 'stack'>, plugs: readonly number[]): void {
    const connection = Object.assign(new PcbConnection(), { id: this.ask.take(), rows: 2, pins: 0 }, over);
    connection.plugs = plugs.map((board) => this.plug(board));
    this.connections.push(connection);
    this.made.set(connection, new Set());
  }

  plug(board: number): PcbPlug {
    return Object.assign(new PcbPlug(), { part: this.ask.take(), board, designator: this.ask.designator() });
  }
}

/** The boards of a stack from the lowest of `used` to the highest, from the bottom up. */
export function spanOf(stack: PcbStack, used: readonly number[]): number[] {
  const at = stack.boards.flatMap(({ board }, place) => (used.includes(board) ? [place] : []));
  return at.length === 0 ? [] : stack.boards.slice(Math.min(...at), Math.max(...at) + 1).map(({ board }) => board);
}

/** The connections of an implementation as they have to be now (D11, D41). What it is given is only read. */
export function planConnections(ask: ConnectionsAsk): ConnectionsPlan {
  const wiring = new Wiring(ask);
  const netOf = new Map(ask.nets.map((net) => [net.id, { ...net, boards: net.boards.filter((board) => ask.boards.includes(board)) }]));
  const waiting: number[] = [];

  // The nets as they are called now. One that is on a single board, or gone, gives its contacts back.
  for (const connection of wiring.connections) {
    connection.contacts = connection.contacts
      .map((contact) => Object.assign(contact, { net: ask.renumbered.get(contact.net) ?? contact.net }))
      .filter(({ net }) => (netOf.get(net)?.boards.length ?? 0) > 1);
  }
  // What a connection is for: the signals, and a supply that has a symbol.
  const asking = [...netOf.values()].filter(({ supply, leads }) => !supply || leads);
  for (let gone = true; gone; ) {
    gone = false;
    for (const connection of wiring.connections) {
      for (const net of asking) {
        if (!wiring.carries(connection, net.id) || wiring.users(connection, net).length > 1) continue;
        wiring.drop(connection, net.id);
        gone = true;
      }
    }
  }

  // Each of them that goes to another board, and the ways it still needs.
  for (const net of asking) {
    if (net.boards.length < 2 || (!net.leads && !wiring.connections.some((connection) => wiring.carries(connection, net.id)))) continue;
    for (;;) {
      const at = wiring.joined(net);
      const missing = new Set(net.boards.filter((board) => !at.has(board)));
      if (missing.size === 0) break;
      const way = wiring.way(at, missing, (connection) => wiring.room(connection) !== null);
      if (way !== null) {
        for (const connection of way) if (!wiring.carries(connection, net.id)) wiring.put(connection, net.id);
        continue;
      }
      if (wiring.way(at, missing, () => true) !== null) {
        waiting.push(net.id);
        break;
      }
      wiring.join(net.boards.find((board) => at.has(board))!, [...missing][0]);
    }
  }
  wiring.connections = wiring.connections.filter((connection) => connection.own || asking.some((net) => wiring.carries(connection, net.id)));

  // The boards each has a connector on, and the supplies those boards share.
  const supplies = [...netOf.values()].filter(({ supply }) => supply);
  for (const connection of wiring.connections) {
    const stack = wiring.stackOf(connection);
    const used = asking.flatMap((net) => (wiring.carries(connection, net.id) ? wiring.users(connection, net) : []));
    const boards = stack === undefined ? wiring.reach(connection) : spanOf(stack, used.length > 0 ? used : connection.plugs.map(({ board }) => board));
    connection.plugs = boards.map((board) => connection.plugs.find((plug) => plug.board === board) ?? wiring.plug(board));
    for (const net of supplies) {
      const passes = net.leads && wiring.carries(connection, net.id);
      if (!passes && net.boards.filter((board) => boards.includes(board)).length < 2) {
        wiring.drop(connection, net.id);
        continue;
      }
      const wanted = wiring.made.has(connection) ? 1 : supplyPins(connection, net.current);
      for (let have = connection.contacts.filter((contact) => contact.net === net.id).length; have < wanted; have++) {
        if (wiring.room(connection) === null) {
          waiting.push(net.id);
          break;
        }
        wiring.put(connection, net.id);
      }
    }
  }
  wiring.stacks.splice(0, wiring.stacks.length, ...wiring.stacks.filter((stack) => wiring.connections.some((connection) => wiring.stackOf(connection) === stack)));

  // A new connection gets its contacts in order, and its size with about one spare in ten.
  for (const [connection, nets] of wiring.made) {
    if (!wiring.connections.includes(connection)) continue;
    const order = contactOrder([...nets].map((id) => netOf.get(id)!), connection);
    sizeConnection(connection, order.length);
    connection.contacts = order.slice(0, connection.pins).map((net, at) => Object.assign(new PcbContact(), { number: at + 1, net }));
  }

  const was = new Map(ask.connections.map((connection) => [connection.id, connection]));
  const now = new Set(wiring.connections.map(({ id }) => id));
  const news: ConnectionNews[] = [
    ...wiring.connections.flatMap((connection): ConnectionNews[] => {
      const old = was.get(connection.id);
      return old === undefined ? [{ what: 'made', connection }] : connection.pins > old.pins ? [{ what: 'grown', connection }] : [];
    }),
    ...ask.connections.filter(({ id }) => !now.has(id)).map((connection): ConnectionNews => ({ what: 'gone', connection })),
  ];
  const changed = JSON.stringify([wiring.connections, wiring.stacks]) !== JSON.stringify([ask.connections, ask.stacks]);
  const usersOf = (connection: PcbConnection, id: number): readonly number[] => {
    const net = netOf.get(id);
    return net === undefined ? [] : wiring.users(connection, net);
  };
  return { connections: wiring.connections, stacks: wiring.stacks, changed, news, waiting: [...new Set(waiting)], usersOf };
}

// ---- A connection on one of its boards

/** The boards of a net that no connection joins to its first one. */
export function boardsApart(connections: readonly PcbConnection[], { id, boards }: Pick<CrossingNet, 'id' | 'boards'>): number[] {
  const at = new Set(boards.slice(0, 1));
  const carriers = connections.filter(({ contacts }) => contacts.some(({ net }) => net === id)).map(({ plugs }) => plugs.map(({ board }) => board));
  for (let grew = true; grew; ) {
    grew = false;
    for (const reach of carriers) {
      if (!reach.some((board) => at.has(board)) || reach.every((board) => at.has(board))) continue;
      reach.forEach((board) => at.add(board));
      grew = true;
    }
  }
  return boards.filter((board) => !at.has(board));
}

export const stackOfConnection = (stacks: readonly PcbStack[], connection: PcbConnection): PcbStack | null =>
  isCable(connection) ? null : (stacks.find(({ id }) => id === connection.stack) ?? null);

/** The connector on a board, and whether it is on the bottom as that board is drawn. */
export interface PlugConnector {
  readonly connector: Connector;
  readonly bottom: boolean;
}

/**
 * Which connector a board gets. In a stack the lowest has a socket that looks up, the highest has pins that look down, and those between have a socket whose
 * pins go on through the board. A cable goes into what its family has for it.
 */
export function plugConnector(connection: PcbConnection, stack: PcbStack | null, board: number): PlugConnector {
  const size = { family: connection.family, rows: connection.rows, pins: connection.pins };
  if (stack === null) return { connector: { ...size, mount: 'cable' }, bottom: false };
  const standing = stack.boards.filter((one) => connection.plugs.some((plug) => plug.board === one.board));
  const at = standing.findIndex((one) => one.board === board);
  const highest = at === standing.length - 1;
  // What looks down on a board that lies upside down is on its top, as it is drawn.
  return { connector: { ...size, mount: at === 0 ? 'socket' : highest ? 'pins' : 'through' }, bottom: highest !== (standing[at]?.flipped ?? false) };
}

/** A footprint's place: where its pin 1 is, its turn, and whether it is on the bottom. */
export interface PlugPlace {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly bottom: boolean;
}

/** A point of a stack's frame on one of its boards; the same the other way round. */
export const onStackBoard = ({ flipped, dx, dy }: PcbStackBoard, [x, y]: readonly [number, number]): [number, number] => [flipped ? dx - x : x + dx, y + dy];
export const offStackBoard = ({ flipped, dx, dy }: PcbStackBoard, [x, y]: readonly [number, number]): [number, number] => [flipped ? dx - x : x - dx, y - dy];

const turnedPoint = (x: number, y: number, angle: number): [number, number] => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];

/** The least pins two rows are compared with: two by two fit on each other in more ways than one, and a third pair says which is meant. */
const CLEAR = 6;
const compared = ({ family, rows, pins }: PcbConnection): NumberedPoint[] => connectorPins({ family, rows, pins: rows === 2 ? Math.max(pins, CLEAR) : pins });

/** Which pin is at each contact, for a connector on this side of a board that lies this way up. */
const pinsAt = (connection: PcbConnection, flipped: boolean, bottom: boolean): ReadonlyMap<number, number> => {
  const pins = compared(connection);
  return mate(flipped ? pins.map((pin) => ({ ...pin, x: -pin.x })) : pins, pins, bottom)!.pinAt;
};

/** Where each contact is on a board when the connector stands there. */
export function contactPoints(connection: PcbConnection, flipped: boolean, place: PlugPlace): ReadonlyMap<number, readonly [number, number]> {
  const pins = connectorPins(connection);
  return new Map(
    [...pinsAt(connection, flipped, place.bottom)].flatMap(([contact, number]) => {
      const pin = pins[number - 1];
      if (pin === undefined || contact > connection.pins) return [];
      const [x, y] = turnedPoint(place.bottom ? -pin.x : pin.x, pin.y, place.rotation);
      return [[contact, [place.x + x, place.y + y] as const] as const];
    }),
  );
}

/** The turn and the shift that take some points to others, as a matrix; null when nothing but a mirror or a stretch would. */
export function motionBetween(from: ReadonlyMap<number, readonly [number, number]>, to: ReadonlyMap<number, readonly [number, number]>): [number, number, number, number, number, number] | null {
  const both = [...from.keys()].filter((key) => to.has(key)).sort((a, b) => a - b);
  if (both.length < 2) return null;
  const [a, b] = [from.get(both[0])!, from.get(both[both.length - 1])!];
  const [c, d] = [to.get(both[0])!, to.get(both[both.length - 1])!];
  const angle = Math.atan2(d[1] - c[1], d[0] - c[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)].map((value) => Math.round(value * 1e12) / 1e12);
  const motion: [number, number, number, number, number, number] = [cos, sin, -sin, cos, c[0] - (a[0] * cos - a[1] * sin), c[1] - (a[0] * sin + a[1] * cos)];
  const fits = both.every((key) => {
    const [x, y] = from.get(key)!;
    const [u, v] = to.get(key)!;
    return Math.abs(motion[0] * x + motion[2] * y + motion[4] - u) < 1e-4 && Math.abs(motion[1] * x + motion[3] * y + motion[5] - v) < 1e-4;
  });
  return fits ? motion : null;
}

/** Where a connector has to stand on a board of its stack, and the pin at each contact (D12, D37); null for a board that is not in it. */
export function plugPlace(connection: PcbConnection, stack: PcbStack, board: number): (PlugPlace & { readonly pinAt: ReadonlyMap<number, number> }) | null {
  const at = stack.boards.find((one) => one.board === board);
  if (at === undefined) return null;
  const { bottom } = plugConnector(connection, stack, board);
  const pins = compared(connection);
  const contacts = pins.map((pin) => {
    const [px, py] = turnedPoint(pin.x, pin.y, connection.rotation);
    const [x, y] = onStackBoard(at, [connection.x + px, connection.y + py]);
    return { number: pin.number, x, y };
  });
  const found = mate(contacts, pins, bottom);
  return found === null ? null : { x: found.x, y: found.y, rotation: found.rotation, bottom, pinAt: found.pinAt };
}

/** Whether a connector counts from the other end: the second one of a flat cable with its contacts on the same side at both ends, as the two face each other. */
export const countsBack = ({ kind, oppositeSides, plugs }: Pick<PcbConnection, 'kind' | 'oppositeSides' | 'plugs'>, board: number): boolean =>
  kind === PcbConnectionKind.Flat && !oppositeSides && plugs.findIndex((plug) => plug.board === board) === 1;

/** The pad at each contact of a connection on one board, by the contact's number. On a cable, pin n of a plug is conductor n, unless it counts back. */
export function plugPads(connection: PcbConnection, stack: PcbStack | null, board: number): ReadonlyMap<number, string> {
  const { pins } = connection;
  const pinAt = stack === null ? null : (plugPlace(connection, stack, board)?.pinAt ?? null);
  const back = countsBack(connection, board);
  return new Map(Array.from({ length: pins }, (_, at) => [at + 1, String(pinAt?.get(at + 1) ?? (back ? pins - at : at + 1))]));
}

/** Where a connection is in its stack's frame when its connector stands here on a board (D37); null when it is on the wrong side. */
export function connectionFrom(connection: PcbConnection, stack: PcbStack, board: number, place: PlugPlace): Pick<PcbConnection, 'x' | 'y' | 'rotation'> | null {
  const at = stack.boards.find((one) => one.board === board);
  if (at === undefined || plugConnector(connection, stack, board).bottom !== place.bottom) return null;
  const points = contactPoints(connection, at.flipped, place);
  const [first, last] = [offStackBoard(at, points.get(1)!), offStackBoard(at, points.get(connection.pins)!)];
  const own = connectorPins(connection)[connection.pins - 1];
  const rotation = Math.atan2(last[1] - first[1], last[0] - first[0]) - Math.atan2(own.y, own.x);
  return { x: first[0], y: first[1], rotation: ((rotation % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) };
}

/** What a board does with a contact: it uses the net, the net only passes through, or the pin is there for nothing. */
export type ContactUse = 'used' | 'passes' | 'idle';

/** What each board does with a contact (D41), by the boards that have a connector. `users` are the boards that need its net here. */
export function contactUse(connection: PcbConnection, stack: PcbStack | null, users: readonly number[]): ReadonlyMap<number, ContactUse> {
  const between = stack === null ? users : spanOf(stack, users);
  return new Map(connection.plugs.map(({ board }) => [board, users.includes(board) ? 'used' : between.includes(board) ? 'passes' : 'idle']));
}

/** A stack's order, from the bottom up, with how many pins pass through a board that does not use them. */
export interface StackOrder {
  readonly boards: readonly number[];
  readonly passes: number;
}

/** How many pins pass through a board for nothing, for an order. `nets`: the boards each net on the stack's connectors is used on. */
export const passesOf = (order: readonly number[], nets: readonly (readonly number[])[]): number =>
  nets.reduce((all, boards) => {
    const at = boards.map((board) => order.indexOf(board)).filter((place) => place >= 0);
    return at.length < 2 ? all : all + Math.max(...at) - Math.min(...at) + 1 - at.length;
  }, 0);

/** The most boards all orders are tried of: six have 720. */
const MOST_BOARDS = 7;

/**
 * The three orders with the fewest pins that only pass (D41). `ends` are boards that have to be at the bottom or at the top, such as a display. An order and
 * the same one upside down are as good as each other: the one nearest to the order now is given.
 */
export function suggestedOrders(now: readonly number[], nets: readonly (readonly number[])[], ends: { readonly bottom?: number; readonly top?: number } = {}): StackOrder[] {
  if (now.length > MOST_BOARDS) return [];
  const orders: number[][] = [];
  const place = (order: number[], rest: readonly number[]): void => {
    if (rest.length === 0) orders.push(order);
    for (const board of rest) place([...order, board], rest.filter((other) => other !== board));
  };
  place([], now);
  const moved = (order: readonly number[]): number => order.filter((board, at) => now[at] !== board).length;
  return orders
    .filter((order) => (ends.bottom === undefined || order[0] === ends.bottom) && (ends.top === undefined || order[order.length - 1] === ends.top))
    .map((boards) => ({ boards, passes: passesOf(boards, nets) }))
    .sort((a, b) => a.passes - b.passes || moved(a.boards) - moved(b.boards))
    .slice(0, 3);
}
