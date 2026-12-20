import { boardById, boardSpace, type CadDocument, type Insert, type PcbBoard, type PcbDesign } from '@mintplayer/mercator-cad';
import { boardsApart, connectionKind, contactUse, pinCurrent, supplyPins, type CrossingNet } from '@mintplayer/mercator-snap';
import type { PcbConnectionsState, PcbMarker, PcbNetAbout, PcbNetRow, PcbPlugRow } from '../annotate/annotation.protocol';
import { boardRef, inImplementation } from '../pcb/board-refs';
import type { DesignPlan, ImplementationPlan } from './pcb-board';
import { isOffPlace, type PlugPart, type Wiring } from './pcb-wiring';

// The connections between boards as the page shows them and the checks read them (docs/mercator_multi_board_PRD.md D16, D17, D45, D46).

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The connectors of an implementation as they stand: on their board, not as their connection has them (a frozen board waits), or on no board. */
function plugRows({ wiring, footprints, plan }: ImplementationPlan): Map<number, PcbPlugRow & { readonly at: Insert | null }> {
  const standing = new Map([...footprints].map(([handle, { copy }]) => [copy.entity.pcb!.part!.id, { handle, insert: copy.entity as Insert }]));
  const waits = new Set([...plan.remove, ...plan.swap.map(({ handle }) => handle), ...plan.padNets.map(({ handle }) => handle)]);
  return new Map(
    [...(wiring?.plugs ?? [])].map(([part, plug]) => {
      const here = standing.get(part);
      const state = here === undefined ? 'missing' : waits.has(here.handle) || isOffPlace(plug, here.insert) ? 'differs' : 'placed';
      return [part, { part, board: plug.plug.board, designator: plug.plug.designator, connector: plug.part.footprint, state, at: here?.insert ?? null }];
    }),
  );
}

/** The supplies that stand on boards which no connection joins: each with its first board and one it does not reach. */
const apartSupplies = ({ plan, nets }: Wiring): { readonly net: CrossingNet; readonly boards: readonly [number, number] }[] =>
  nets.flatMap((net) => {
    const [other] = net.supply ? boardsApart(plan.connections, net) : [];
    return other === undefined ? [] : [{ net, boards: [net.boards[0], other] as const }];
  });

/** The design's nets, with what makes one a supply (D44, D13). */
function netRows({ nets, circuit }: DesignPlan): PcbNetRow[] {
  const supplies = new Set(circuit.pieces.filter(({ supply }) => supply).map(({ name }) => name));
  return nets.nets.map(({ id, name, supply, current }) => ({ id, name, supply: supply || supplies.has(name), marked: supply, current }));
}

/** What the Connections window shows of an implementation. */
export function connectionsState(all: DesignPlan, own: ImplementationPlan | undefined): PcbConnectionsState {
  const nets = netRows(all);
  const wiring = own?.wiring ?? null;
  if (own === undefined || wiring === null) return { connections: [], stacks: [], waiting: [], apart: [], nets };
  const names = new Map(nets.map((net) => [net.id, net]));
  const rows = plugRows(own);
  const { plan } = wiring;
  return {
    connections: plan.connections.map((connection) => {
      const plugs = connection.plugs.map(({ part }) => wiring.plugs.get(part)!);
      return {
        id: connection.id,
        name: connection.name,
        kind: connectionKind(connection.kind),
        family: connection.family,
        rows: connection.rows,
        pins: connection.pins,
        current: pinCurrent(connection),
        ownCurrent: connection.pinCurrent > 0,
        length: connection.length,
        oppositeSides: connection.oppositeSides,
        stack: plugs[0]?.stack?.id ?? null,
        own: connection.own,
        plugs: connection.plugs.map(({ part: id }) => {
          const { part, board, designator, connector, state } = rows.get(id)!;
          return { part, board, designator, connector, state };
        }),
        contacts: Array.from({ length: connection.pins }, (_, at) => {
          const net = names.get(connection.contacts.find(({ number }) => number === at + 1)?.net ?? 0);
          const users = net === undefined ? [] : plan.usersOf(connection, net.id);
          const uses = contactUse(connection, plugs[0]?.stack ?? null, users);
          const needed = net?.supply ? supplyPins(connection, net.current) : 1;
          return {
            number: at + 1,
            net: net?.id ?? 0,
            name: net?.name ?? '',
            supply: net?.supply ?? false,
            extra: net !== undefined && connection.contacts.filter((contact) => contact.net === net.id).length > needed,
            users,
            pads: plugs.map(({ pads }) => pads.get(at + 1) ?? ''),
            uses: plugs.map(({ plug }) => uses.get(plug.board) ?? 'idle'),
          };
        }),
      };
    }),
    stacks: plan.stacks.map(({ id, boards }) => ({ id, boards: boards.map(({ board, flipped }) => ({ board, flipped })) })),
    waiting: plan.waiting.flatMap((id) => names.get(id)?.name ?? []),
    apart: apartSupplies(wiring).map(({ net, boards }) => ({ name: net.name, boards })),
    nets,
  };
}

/** What a net joins, by the boards of an implementation (D45): the parts' pins, and the connectors it goes through. */
export function netAbout(all: DesignPlan, own: ImplementationPlan | undefined, name: string): PcbNetAbout {
  const id = all.nets.nets.find((net) => net.name === name)?.id ?? 0;
  const net = all.circuit.nets.find((one) => one.name === name);
  const pins = new Map(all.schematic.pins.map((pin) => [pin.id, pin]));
  const parts = (net?.pins ?? []).flatMap((pin) => {
    const { part, number } = pins.get(pin)!;
    const known = all.parts.get(part);
    return known === undefined ? [] : [{ name: `${known.designator}.${number}`, board: own?.places.of(part) ?? null, connector: false }];
  });
  const through = (plug: PlugPart) =>
    plug.connection.contacts
      .filter((contact) => contact.net === id && id !== 0)
      .map(({ number }) => ({ name: `${plug.plug.designator}.${plug.pads.get(number) ?? number}`, board: plug.plug.board, connector: true }));
  return { net: name, ends: [...parts, ...[...(own?.wiring?.plugs.values() ?? [])].flatMap(through)] };
}

/**
 * What is not right about the connections of the design (D16): a net that found no room, a supply that no connection takes to a board, a connector that
 * is on no board, and one on a frozen board that is not as its connection is now.
 */
export function connectionMarkers(document: CadDocument, design: PcbDesign, all: DesignPlan, keyOf: (code: string, place: string, args: readonly string[]) => string): Omit<PcbMarker, 'excluded'>[] {
  return all.implementations.flatMap((part) => {
    const { wiring, implementation } = part;
    if (wiring === null) return [];
    // After the argument `of`.
    const own = inImplementation(design, implementation.id);
    const marker = (code: string, severity: PcbMarker['severity'], board: PcbBoard | null, at: Insert | null, args: readonly string[], of: number): Omit<PcbMarker, 'excluded'> => {
      const space = board === null ? null : boardSpace(document, board);
      return {
        code,
        severity,
        board: null,
        sheet: '',
        owner: space === null ? null : hex(space.handle),
        x: at?.insertPoint.x ?? 0,
        y: at?.insertPoint.y ?? 0,
        args: args.map((arg, place) => (place === of ? `${arg}${own}` : arg)),
        handles: at === null ? [] : [hex(at.handle)],
        key: keyOf(code, `${implementation.id}`, args),
      };
    };
    const firstBoard = (net: CrossingNet | undefined): PcbBoard | null => (net === undefined ? null : boardById(design, net.boards[0]));
    const { plan, nets } = wiring;
    const waiting = plan.waiting.flatMap((id) => {
      const net = nets.find((one) => one.id === id);
      if (net === undefined) return [];
      const board = firstBoard(net);
      if (!net.supply) return [marker('connectionFull', 'error', board, null, [net.name], 0)];
      const fewest = plan.connections.map((connection) => [connection.contacts.filter((contact) => contact.net === id).length, supplyPins(connection, net.current)]).filter(([have, wanted]) => have < wanted);
      return fewest.slice(0, 1).map(([have, wanted]) => marker('connectionCurrent', 'warning', board, null, [net.name, String(have), String(wanted)], 0));
    });
    const apart = apartSupplies(wiring).map(({ net, boards: [from, to] }) => marker('supplyApart', 'error', firstBoard(net), null, [net.name, boardRef(from), boardRef(to)], 2));
    const connectors = [...plugRows(part).values()].flatMap(({ board: id, designator, state, at }) => {
      const board = boardById(design, id);
      if (board === null || state === 'placed') return [];
      if (state === 'missing') return [marker('connectorMissing', 'warning', board, null, [designator, boardRef(board.id)], 1)];
      return board.frozen ? [marker('connectorFrozen', 'error', board, at, [designator, boardRef(board.id)], 1)] : [];
    });
    return [...waiting, ...apart, ...connectors];
  });
}
