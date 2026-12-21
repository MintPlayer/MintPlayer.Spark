import { PcbPart, type Insert, type PcbConnection, type PcbConnectionKind, type PcbDesign, type PcbImplementation, type PcbPlug, type PcbStack } from '@mintplayer/mercator-cad';
import { connectorName, type Circuit, type Connector } from '@mintplayer/mercator-pcb';
import {
  nextDesignator,
  planConnections,
  plugConnector,
  plugPads,
  plugPlace,
  stackOfConnection,
  type ConnectionsPlan,
  type CrossingNet,
  type NetFacts,
  type NetPin,
  type NetPlan,
  type PartBoards,
  type PlugPlace,
  type SchematicPartFacts,
} from '@mintplayer/mercator-snap';

// The connections between the boards of an implementation, as the schematic asks for them (docs/mercator_multi_board_PRD.md D9, D11): the nets that lead
// from one board to another, and the connectors as parts the boards' sync reads beside the schematic's own.

/** A connector on a board: a part that the schematic does not have. */
export interface PlugPart {
  readonly connection: PcbConnection;
  readonly stack: PcbStack | null;
  readonly plug: PcbPlug;
  readonly connector: Connector;
  readonly bottom: boolean;
  /** As the footprint on the board has it. */
  readonly part: PcbPart;
  /** The pad at each contact. */
  readonly pads: ReadonlyMap<number, string>;
}

export interface Wiring {
  readonly plan: ConnectionsPlan;
  readonly nets: readonly CrossingNet[];
  /** The connectors by their part's id. */
  readonly plugs: ReadonlyMap<number, PlugPart>;
}

/** The name of the component that a connector Mercator made is of. */
export const CONNECTOR_SOURCE = 'mercator-connector';
export const connectorComponent = (design: PcbDesign, name: string) => design.components.find((component) => component.source === CONNECTOR_SOURCE && component.name === name);

/** The connectors of every connection of a design, or of one kind, by their parts' ids. */
export const connectorParts = (design: PcbDesign | null, kind?: PcbConnectionKind): ReadonlySet<number> =>
  new Set(design?.implementations.flatMap(({ connections }) => connections.filter((connection) => kind === undefined || connection.kind === kind).flatMap(({ plugs }) => plugs.map(({ part }) => part))));

/** The nets as the connections need them: where each has a pad, or will have one. */
export function crossingNets(
  design: PcbDesign,
  implementation: PcbImplementation,
  planned: NetPlan,
  nets: readonly NetFacts[],
  parts: readonly SchematicPartFacts[],
  circuit: Circuit,
  places: Pick<PartBoards, 'of'>,
): CrossingNet[] {
  const boards = new Set(implementation.boards);
  const placed = new Set(parts.filter(({ footprint }) => footprint !== '').map(({ id }) => id));
  const marks = new Map(planned.nets.map((net) => [net.id, net]));
  const partner = new Map(design.diffPairs.flatMap(({ positive, negative }) => [[positive, negative] as const, [negative, positive] as const]));
  const fast = new Set(design.lengthGroups.flatMap((group) => group.nets));
  const matched = new Set(design.netClasses.filter(({ impedance, diffImpedance }) => impedance > 0 || diffImpedance > 0).map(({ id }) => id));
  const pieces = new Map<string, { supply: boolean; count: number }>();
  for (const piece of circuit.pieces) {
    const known = pieces.get(piece.name) ?? { supply: false, count: 0 };
    pieces.set(piece.name, { supply: known.supply || piece.supply, count: known.count + (piece.parts.length > 0 ? 1 : 0) });
  }
  return nets.flatMap((net, at): CrossingNet[] => {
    const id = planned.ids[at];
    if (id === 0) return [];
    const mark = marks.get(id);
    const { supply, count } = pieces.get(net.name) ?? { supply: false, count: 1 };
    const on = new Set(net.pins.flatMap(({ part }) => (placed.has(part) ? (places.of(part) ?? []) : [])).filter((board) => boards.has(board)));
    return [
      {
        id,
        name: net.name,
        boards: implementation.boards.filter((board) => on.has(board)),
        supply: supply || mark?.supply === true,
        // A board connection symbol in it leaves it in more than one piece (D44).
        leads: count > 1,
        partner: partner.get(id) ?? 0,
        fast: fast.has(id) || matched.has(mark?.netClass ?? 0),
        current: mark?.current ?? 0,
      },
    ];
  });
}

/** The connections of one implementation as they have to be, and their connectors; null when it has one board and nothing to join. */
export function wiringOf(
  design: PcbDesign,
  implementation: PcbImplementation,
  planned: NetPlan,
  { nets, parts }: { readonly nets: readonly NetFacts[]; readonly parts: readonly SchematicPartFacts[] },
  circuit: Circuit,
  places: PartBoards,
  take: () => number,
): Wiring | null {
  if (implementation.boards.length < 2 && implementation.connections.length === 0) return null;
  const crossing = crossingNets(design, implementation, planned, nets, parts, circuit, places);
  const drawn = new Set<string | undefined>(parts.map(({ designator }) => designator));
  const used = new Set([...drawn, ...implementation.connections.flatMap(({ plugs }) => plugs.map(({ designator }) => designator))]);
  const designator = (): string => {
    const name = nextDesignator('J', used);
    used.add(name);
    return name;
  };
  const plan = planConnections({ boards: implementation.boards, connections: implementation.connections, stacks: implementation.stacks, nets: crossing, renumbered: planned.renumbered, take, designator });
  const plugs = new Map<number, PlugPart>();
  for (const connection of plan.connections) {
    const stack = stackOfConnection(plan.stacks, connection);
    for (const plug of connection.plugs) {
      // A new one, or a part of the schematic took its name: the connector gives way.
      if (plug.designator === '' || drawn.has(plug.designator)) plug.designator = designator();
      const { connector, bottom } = plugConnector(connection, stack, plug.board);
      const footprint = connectorName(connector);
      const part = Object.assign(new PcbPart(), { id: plug.part, component: connectorComponent(design, footprint)?.id ?? 0, designator: plug.designator, footprint, bottom });
      plugs.set(plug.part, { connection, stack, plug, connector, bottom, part, pads: plugPads(connection, stack, plug.board) });
    }
  }
  return { plan, nets: crossing, plugs };
}

/** Where a connector's footprint stands. */
export const placeOf = (insert: Insert): PlugPlace => ({ x: insert.insertPoint.x, y: insert.insertPoint.y, rotation: insert.rotation, bottom: insert.pcb?.part?.bottom === true });
export const sameTurn = (a: number, b: number): boolean => Math.cos(a - b) > 1 - 1e-9;
export const samePlace = (a: PlugPlace, b: PlugPlace): boolean => a.bottom === b.bottom && Math.hypot(a.x - b.x, a.y - b.y) < 1e-4 && sameTurn(a.rotation, b.rotation);

/** Whether a connector's footprint does not stand where its connection is, on the board it is on. */
export function isOffPlace({ connection, stack, plug }: PlugPart, insert: Insert): boolean {
  const wanted = stack === null ? null : plugPlace(connection, stack, plug.board);
  return wanted !== null && !samePlace(placeOf(insert), wanted);
}

/** An implementation's parts and nets with its connectors among them, for the boards' sync. */
export function withPlugs({ parts, nets }: { readonly parts: readonly SchematicPartFacts[]; readonly nets: readonly NetFacts[] }, ids: readonly number[], wiring: Wiring | null): { parts: SchematicPartFacts[]; nets: NetFacts[] } {
  if (wiring === null) return { parts: [...parts], nets: [...nets] };
  const pins = new Map<number, NetPin[]>();
  for (const { connection, part, pads } of wiring.plugs.values()) {
    for (const { number, net } of connection.contacts) pins.set(net, [...(pins.get(net) ?? []), { part: part.id, gate: '', number: pads.get(number)! }]);
  }
  return {
    parts: [...parts, ...[...wiring.plugs.values()].map(({ part }) => ({ id: part.id, component: part.component, designator: part.designator, footprint: part.footprint }))],
    nets: nets.map((net, at) => {
      const more = ids[at] === 0 ? undefined : pins.get(ids[at]);
      return more === undefined ? net : { ...net, pins: [...net.pins, ...more] };
    }),
  };
}
