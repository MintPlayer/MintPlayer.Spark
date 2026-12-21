import { netlist, Schematic, SheetJunction, type SchematicNet, type SheetPin } from './generated/schematic';
import { FlowNetwork, NEVER } from './flow';

// Which parts stay together on one board (docs/mercator_multi_board_PRD.md D44, D49, S15). Parts that a signal joins are a block, and a block
// goes to a board as a whole. A board connection symbol says where a signal may go to another board: the netlist reads each of its signals as a
// wire, and here those wires are left out. Supplies hold nothing together, or GND would make every schematic one block.

/** A schematic as the netlist reads it, with what the blocks need to know beside it. */
export interface DividedSchematic {
  readonly schematic: Schematic;
  /** The board connection symbols by their key, each with the ids of the wires that stand for its signals, in its own order. */
  readonly symbols: ReadonlyMap<string, readonly number[]>;
  /** The nets the user marked as a supply, by name. A net with a power port is one anyway. */
  readonly supplies?: ReadonlySet<string>;
  /** The nets that are never proposed to lead to another board, by name. */
  readonly kept?: ReadonlySet<string>;
  /** The crystals: their signals stay on one board too. */
  readonly crystals?: ReadonlySet<number>;
  /** The nets of differential pairs, by name, which do as well. */
  readonly pairs?: ReadonlySet<string>;
}

/** A net that joins two parts, where it would have to be cut to part them. */
export interface JoiningNet {
  readonly name: string;
  /** Its place among {@link Circuit.pieces}. */
  readonly piece: number;
  /** A part on each side of the cut. */
  readonly from: number;
  readonly to: number;
}

/** A net as the symbols leave it: without them it falls apart into one piece or more. */
export interface NetPiece {
  readonly net: SchematicNet;
  /** The name of the whole net. */
  readonly name: string;
  readonly supply: boolean;
  readonly parts: readonly number[];
}

/** What joins the ends of a symbol's signals around it. */
export interface SymbolState {
  /** Whether the symbol parts the circuit: each of its signals leads from one block to another. */
  readonly complete: boolean;
  /** The nets that still join its sides; empty with `samePart`. */
  readonly joins: readonly JoiningNet[];
  /** A part that stands on both sides by itself, so nothing can part them. */
  readonly samePart: number | null;
  /** The parts on the side of the signals' first ends, when cutting the nets of `joins` between them and the others completes the symbol. */
  readonly going: readonly number[];
  /** The signals, by their wire's id, whose own net goes round the symbol. */
  readonly round: readonly number[];
}

/** A way to send parts elsewhere: those that go, and the nets that have to lead to another board for it. */
export interface Division {
  readonly parts: readonly number[];
  readonly nets: readonly JoiningNet[];
}

const highestId = (s: Schematic): number =>
  Math.max(0, ...[s.wires, s.pins, s.junctions, s.labels, s.noConnects, s.buses].flatMap((items) => items.map(({ id }) => id)), ...s.symbols.flatMap(({ id, pins }) => [id, ...pins.map((pin) => pin.id)]));

const idsOf = (net: SchematicNet): number[] => [...net.pins, ...net.wires, ...net.labels, ...net.junctions, ...net.noConnects, ...net.sheetPins];

/** The power ports' rank among a net's labels. */
const POWER_RANK = 2;

export class Circuit {
  /** The nets as they are, the symbols' signals joined. */
  readonly nets: readonly SchematicNet[];
  /** The nets without the symbols. */
  readonly pieces: readonly NetPiece[];
  /** The blocks, each its parts in order; a part that only has supplies is in the block it goes with. */
  readonly blocks: readonly (readonly number[])[];
  private readonly blockAt = new Map<number, number>();
  /** The parts that go with another because they only hang on supplies, each with that part. */
  readonly follows: ReadonlyMap<number, number>;
  /** The nets that stay on one board though nobody marked them (D44): a crystal's signals, and differential pairs. */
  readonly together: ReadonlySet<string>;
  private readonly pinsOf = new Map<number, SheetPin[]>();
  /** The pieces at the two ends of each symbol signal, by its wire's id. */
  private readonly ends = new Map<number, readonly [number, number]>();

  constructor(private readonly sheets: DividedSchematic) {
    const { schematic, symbols, supplies, crystals, pairs } = sheets;
    for (const pin of schematic.pins) this.pinsOf.set(pin.part, [...(this.pinsOf.get(pin.part) ?? []), pin]);
    const partOf = new Map(schematic.pins.map((pin) => [pin.id, pin.part]));
    this.nets = netlist(schematic).nets;
    const wholeOf = new Map(this.nets.flatMap((net) => idsOf(net).map((id) => [id, net] as const)));
    const isSupply = (net: SchematicNet): boolean => net.topRank === POWER_RANK || supplies?.has(net.name) === true;

    // The same sheets without the symbols' signals, and a point at each of their ends, which says which piece of the net is there.
    const signals = new Set([...symbols.values()].flat());
    const cut = Object.assign(new Schematic(), schematic, { wires: schematic.wires.filter(({ id }) => !signals.has(id)), junctions: [...schematic.junctions] });
    let id = highestId(schematic);
    const points = new Map<number, readonly [number, number]>();
    for (const wire of schematic.wires) {
      if (!signals.has(wire.id)) continue;
      const [a, b] = [(id += 1), (id += 1)];
      cut.junctions.push(Object.assign(new SheetJunction(), { id: a, sheet: wire.sheet, x: wire.x0, y: wire.y0 }), Object.assign(new SheetJunction(), { id: b, sheet: wire.sheet, x: wire.x1, y: wire.y1 }));
      points.set(wire.id, [a, b]);
      const whole = wholeOf.get(wire.id);
      if (whole !== undefined) wholeOf.set(a, whole).set(b, whole);
    }
    const cutNets = signals.size === 0 ? this.nets : netlist(cut).nets;
    this.pieces = cutNets.map((net): NetPiece => {
      const whole = wholeOf.get(idsOf(net)[0]) ?? net;
      return { net, name: whole.name, supply: isSupply(whole), parts: [...new Set(net.pins.map((pin) => partOf.get(pin)!))] };
    });
    this.together = new Set(
      this.pieces.filter(({ name, supply, parts }) => !supply && parts.length > 1 && (pairs?.has(name) === true || parts.some((part) => crystals?.has(part) === true))).map(({ name }) => name),
    );
    const pieceAt = new Map(this.pieces.flatMap(({ net }, at) => idsOf(net).map((item) => [item, at] as const)));
    for (const [wire, [a, b]] of points) this.ends.set(wire, [pieceAt.get(a)!, pieceAt.get(b)!]);

    const root = new Map<number, number>([...this.pinsOf.keys()].map((part) => [part, part]));
    const find = (part: number): number => {
      let at = part;
      while (root.get(at) !== at) at = root.get(at)!;
      root.set(part, at);
      return at;
    };
    for (const { supply, parts } of this.pieces) if (!supply) for (const part of parts.slice(1)) root.set(find(part), find(parts[0]));
    this.follows = this.followers(wholeOf, isSupply, partOf);
    for (const [part, host] of this.follows) root.set(find(part), find(host));

    const groups = new Map<number, number[]>();
    for (const part of [...this.pinsOf.keys()].sort((a, b) => a - b)) groups.set(find(part), [...(groups.get(find(part)) ?? []), part]);
    this.blocks = [...groups.values()];
    this.blocks.forEach((parts, at) => parts.forEach((part) => this.blockAt.set(part, at)));
  }

  /** Whether a net is never proposed to lead to another board. */
  private keeps(name: string): boolean {
    return this.sheets.kept?.has(name) === true || this.together.has(name);
  }

  /** The parts that go to a board with this one, itself among them; itself alone for a part without pins. */
  blockOf(part: number): readonly number[] {
    const at = this.blockAt.get(part);
    return at === undefined ? [part] : this.blocks[at];
  }

  /**
   * A part that only hangs on supplies, such as a decoupling capacitor, goes with the part it stands beside: on its sheet, the nearest of those
   * that share the most of its supplies.
   */
  private followers(wholeOf: ReadonlyMap<number, SchematicNet>, isSupply: (net: SchematicNet) => boolean, partOf: ReadonlyMap<number, number>): Map<number, number> {
    const suppliesOf = new Map<number, Set<SchematicNet>>();
    const loose = new Set<number>();
    for (const [part, pins] of this.pinsOf) {
      const nets = pins.map(({ id }) => wholeOf.get(id)).filter((net): net is SchematicNet => net !== undefined);
      const supplies = new Set(nets.filter(isSupply));
      suppliesOf.set(part, supplies);
      const signals = nets.filter((net) => !isSupply(net) && net.pins.some((pin) => partOf.get(pin) !== part));
      if (supplies.size > 0 && signals.length === 0) loose.add(part);
    }
    const distance = (a: readonly SheetPin[], b: readonly SheetPin[]): number =>
      Math.min(...a.flatMap((p) => b.map((q) => (p.sheet === q.sheet ? Math.hypot(p.x - q.x, p.y - q.y) : Infinity))));
    const follows = new Map<number, number>();
    for (const part of loose) {
      const own = suppliesOf.get(part)!;
      let best: { part: number; shared: number; distance: number } | null = null;
      for (const [other, pins] of this.pinsOf) {
        if (loose.has(other)) continue;
        const shared = [...suppliesOf.get(other)!].filter((net) => own.has(net)).length;
        if (shared === 0 || (best !== null && shared < best.shared)) continue;
        const away = distance(this.pinsOf.get(part)!, pins);
        if (away === Infinity || (best !== null && shared === best.shared && away >= best.distance)) continue;
        best = { part: other, shared, distance: away };
      }
      if (best !== null) follows.set(part, best.part);
    }
    return follows;
  }

  /**
   * The fewest nets that part `from` from `to`, with the parts on the side of `from`; null when they can't be parted. `all`: the nets that are kept
   * together may be among them.
   */
  fewest(from: ReadonlySet<number>, to: ReadonlySet<number>, all = false): Division | null {
    if ([...from].some((part) => to.has(part))) return null;
    const flow = new FlowNetwork();
    const [source, sink] = [flow.node(), flow.node()];
    const nodeOf = new Map<number, number>();
    const node = (part: number): number => {
      const known = nodeOf.get(part);
      if (known !== undefined) return known;
      const made = flow.node();
      nodeOf.set(part, made);
      if (from.has(part)) flow.edge(source, made, NEVER);
      if (to.has(part)) flow.edge(made, sink, NEVER);
      return made;
    };
    const nets = this.pieces.flatMap((piece, at) => {
      if (piece.supply || piece.parts.length < 2) return [];
      const [into, out] = [flow.node(), flow.node()];
      flow.edge(into, out, !all && this.keeps(piece.name) ? NEVER : 1);
      for (const part of piece.parts) {
        flow.edge(node(part), into, NEVER);
        flow.edge(out, node(part), NEVER);
      }
      return [{ piece, at, into, out }];
    });
    if (flow.separate(source, sink) === null) return null;
    const side = flow.sideOf(source);
    const near = (part: number): boolean => side.has(nodeOf.get(part)!);
    return {
      parts: [...nodeOf.keys()].filter(near).sort((a, b) => a - b),
      nets: nets
        .filter(({ into, out }) => side.has(into) && !side.has(out))
        .map(({ piece, at }) => ({ name: piece.name, piece: at, from: piece.parts.find(near)!, to: piece.parts.find((part) => !near(part)) ?? piece.parts[0] })),
    };
  }

  /** Whether a symbol parts the circuit, and what still joins its sides when it doesn't. */
  symbolState(key: string): SymbolState {
    const joins = new Map<number, JoiningNet>();
    const round: number[] = [];
    const open: (readonly [NetPiece, NetPiece])[] = [];
    for (const wire of this.sheets.symbols.get(key) ?? []) {
      const [a, b] = this.ends.get(wire)!.map((at) => this.pieces[at]);
      if (a.supply || a.parts.length === 0 || b.parts.length === 0 || this.blockAt.get(a.parts[0]) !== this.blockAt.get(b.parts[0])) continue;
      if (a !== b) {
        open.push([a, b]);
        continue;
      }
      // The net itself goes round the symbol: by a wire, or by a label on each side.
      const piece = this.pieces.indexOf(a);
      round.push(wire);
      joins.set(piece, { name: a.name, piece, from: a.parts[0], to: a.parts[a.parts.length - 1] });
    }
    for (const [a, b] of open) {
      const same = a.parts.find((part) => b.parts.includes(part));
      if (same !== undefined) return { complete: false, joins: [], samePart: same, going: [], round };
      for (const net of this.fewest(new Set(a.parts), new Set(b.parts), true)?.nets ?? []) joins.set(net.piece, net);
    }
    // One cut for all its signals together; signals that lead to and fro have no one side.
    const whole = open.length === 0 ? null : this.fewest(new Set(open.flatMap(([a]) => a.parts)), new Set(open.flatMap(([, b]) => b.parts)), true);
    for (const net of whole?.nets ?? []) joins.set(net.piece, net);
    return { complete: open.length === 0 && round.length === 0, joins: [...joins.values()], samePart: null, going: whole?.parts ?? [], round };
  }

  /** The two pieces at the ends of a symbol's signal, by its wire's id. */
  sidesOf(signal: number): readonly [NetPiece, NetPiece] | null {
    const ends = this.ends.get(signal);
    return ends === undefined ? null : [this.pieces[ends[0]], this.pieces[ends[1]]];
  }

  /** The parts of every block that holds one of these. */
  blocksOf(parts: readonly number[]): number[] {
    return [...new Set(parts.flatMap((part) => this.blockOf(part)))].sort((a, b) => a - b);
  }

  /**
   * The ways to send less than the whole block of `selected` elsewhere, the one with the fewest nets to cut first: exactly those parts, or those
   * with what hangs on them. Empty when they are whole blocks already.
   */
  divisions(selected: readonly number[]): Division[] {
    const chosen = new Set(selected);
    const block = this.blocksOf(selected);
    const rest = block.filter((part) => !chosen.has(part) && !this.follows.has(part));
    if (rest.length === 0) return [];
    const withFollowers = ({ parts, nets }: Division): Division => {
      const going = new Set(parts);
      return { parts: [...going, ...[...this.follows].flatMap(([part, host]) => (going.has(host) && !going.has(part) ? [part] : []))].sort((a, b) => a - b), nets };
    };
    const exact = withFollowers({
      parts: selected,
      nets: this.pieces.flatMap((piece, at) => {
        const [from, to] = [piece.parts.find((part) => chosen.has(part)), piece.parts.find((part) => !chosen.has(part))];
        return piece.supply || from === undefined || to === undefined ? [] : [{ name: piece.name, piece: at, from, to }];
      }),
    });
    // What stays is not said, so each of the parts with the most pins is tried as the one that does.
    const largest = [...rest].sort((a, b) => this.pinsOf.get(b)!.length - this.pinsOf.get(a)!.length || a - b).slice(0, 4);
    const cores = new Set(selected.filter((part) => !this.follows.has(part)));
    const fewest = largest
      .flatMap((stays) => this.fewest(cores, new Set([stays])) ?? [])
      .sort((a, b) => a.nets.length - b.nets.length || a.parts.length - b.parts.length)
      .slice(0, 1)
      .map((division) => withFollowers({ ...division, parts: [...new Set([...division.parts, ...selected])] }));
    const kept = (division: Division): boolean => division.nets.every(({ name }) => !this.keeps(name));
    const all = [...fewest, exact].filter(kept).sort((a, b) => a.nets.length - b.nets.length);
    return all.filter((division, at) => all.findIndex((other) => other.parts.join() === division.parts.join()) === at);
  }
}
