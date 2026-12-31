import { Schematic, SheetLabel, SheetLabelKind, type SchematicNet, type SheetPin } from './generated/schematic';
import { FlowNetwork, NEVER } from './flow';

// Where a board connection symbol goes (docs/mercator_multi_board_PRD.md D44, D49): on the wires of the nets that have to lead to another
// board, between the parts that go and the parts that stay. A net that only labels join has no wire to cut: there the labels on one side get
// another name, and a signal of the symbol joins the two names.

/** A straight run of a wire between two places where something joins it. */
export interface WireRun {
  readonly wire: number;
  readonly sheet: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** The way through an instrument, which nothing can be put on. */
  readonly through?: boolean;
}

/** A net whose sides only a name joins: the name it keeps, and the one the side that goes gets. */
export interface NameCut {
  readonly name: string;
  readonly other: string;
  /** What kind of label both are. */
  readonly kind: SheetLabelKind;
  /** The labels that take the other name. */
  readonly labels: readonly number[];
  /** The sheet of the first of them. */
  readonly sheet: number;
}

/** How nets are cut between the parts that go and those that stay. */
export interface CutPlan {
  readonly runs: readonly WireRun[];
  readonly names: readonly NameCut[];
  /** The nets that can't be cut where they are drawn: two pins on one point, or too short a wire. */
  readonly failed: readonly string[];
}

/** A symbol to make, with the wires it goes on. */
export interface SymbolPlace {
  readonly sheet: number;
  readonly x: number;
  readonly y: number;
  readonly vertical: boolean;
  /** Half its length along its signals. */
  readonly half: number;
  readonly runs: readonly WireRun[];
}

const CLOSE = 1e-6;
/** The symbol's half length where there is room, and where there is little. */
export const SYMBOL_HALF = 2.54;
export const SYMBOL_HALF_SHORT = 1.27;
const GRID = 1.27;
/** Signals further apart than this get a symbol each, or its box would lie over what is between them. */
const FAR = 12.7;

const lengthOf = ({ x0, y0, x1, y1 }: WireRun): number => Math.hypot(x1 - x0, y1 - y0);
const straight = ({ x0, y0, x1, y1 }: WireRun): boolean => Math.abs(x1 - x0) < CLOSE || Math.abs(y1 - y0) < CLOSE;
/** Whether a symbol fits on a run. */
export const takesSymbol = (run: WireRun): boolean => !run.through && straight(run) && lengthOf(run) >= 2 * SYMBOL_HALF_SHORT - CLOSE;

interface Place {
  readonly sheet: number;
  readonly x: number;
  readonly y: number;
}

/** The places where something joins a net's wires. */
function placesOf(schematic: Schematic, net: SchematicNet): Place[] {
  const has = (ids: readonly number[]) => {
    const set = new Set(ids);
    return ({ id }: { readonly id: number }): boolean => set.has(id);
  };
  const wires = schematic.wires.filter(has(net.wires));
  return [
    ...schematic.pins.filter(has(net.pins)),
    ...schematic.labels.filter(has(net.labels)),
    ...schematic.junctions.filter(has(net.junctions)),
    ...schematic.symbols.flatMap(({ sheet, pins }) => pins.filter(has(net.sheetPins)).map(({ x, y }) => ({ sheet, x, y }))),
    ...wires.flatMap(({ sheet, x0, y0, x1, y1 }) => [{ sheet, x: x0, y: y0 }, { sheet, x: x1, y: y1 }]),
  ];
}

/** A net's wires, each in runs between the places where something joins it. */
export function wireRuns(schematic: Schematic, net: SchematicNet): WireRun[] {
  const places = placesOf(schematic, net);
  const ids = new Set(net.wires);
  return schematic.wires.flatMap((wire): WireRun[] => {
    if (!ids.has(wire.id)) return [];
    const [dx, dy] = [wire.x1 - wire.x0, wire.y1 - wire.y0];
    const length = Math.hypot(dx, dy);
    if (length < CLOSE) return [];
    const along = places
      .filter(({ sheet }) => sheet === wire.sheet)
      .flatMap(({ x, y }) => {
        const at = ((x - wire.x0) * dx + (y - wire.y0) * dy) / length;
        const off = Math.abs((x - wire.x0) * dy - (y - wire.y0) * dx) / length;
        return off < CLOSE && at > CLOSE && at < length - CLOSE ? [at] : [];
      });
    const stops = [0, ...along.sort((a, b) => a - b), length].filter((at, i, all) => i === 0 || at - all[i - 1] > CLOSE);
    const point = (at: number): [number, number] => (at === 0 ? [wire.x0, wire.y0] : at === length ? [wire.x1, wire.y1] : [wire.x0 + (dx * at) / length, wire.y0 + (dy * at) / length]);
    return stops.slice(1).map((to, i) => {
      const [[x0, y0], [x1, y1]] = [point(stops[i]), point(to)];
      return { wire: wire.id, sheet: wire.sheet, x0, y0, x1, y1, ...(wire.through ? { through: true } : {}) };
    });
  });
}

/** What cutting costs: a wire first, one with room before a short one, and only then a name. */
const WIRE = 10;
const SHORT_WIRE = 13;
const NAME = 40;

/** Something that joins two places of a net where it is drawn, or a place and a name, and what cutting it costs. */
interface NetEdge {
  readonly a: string;
  readonly b: string;
  readonly cost: number;
  readonly run?: WireRun;
  readonly label?: SheetLabel;
}

const placeKey = ({ sheet, x, y }: Place): string => `${sheet}/${Math.round(x * 1e5)}/${Math.round(y * 1e5)}`;

function netEdges(schematic: Schematic, net: SchematicNet): NetEdge[] {
  const ids = new Set(net.labels);
  return [
    ...wireRuns(schematic, net).map((run): NetEdge => ({
      a: placeKey({ sheet: run.sheet, x: run.x0, y: run.y0 }),
      b: placeKey({ sheet: run.sheet, x: run.x1, y: run.y1 }),
      cost: !takesSymbol(run) ? NEVER : lengthOf(run) >= 2 * SYMBOL_HALF - CLOSE ? WIRE : SHORT_WIRE,
      run,
    })),
    ...schematic.labels.filter(({ id }) => ids.has(id)).map((label): NetEdge => ({ a: placeKey(label), b: hubOf(label), cost: label.kind === SheetLabelKind.Hierarchical ? NEVER : NAME, label })),
    ...schematic.symbols.flatMap(({ sheet, child, pins }) =>
      pins.filter(({ id }) => net.sheetPins.includes(id)).map(({ name, x, y }): NetEdge => ({ a: placeKey({ sheet, x, y }), b: `h/${child}/${name}`, cost: NEVER })),
    ),
  ];
}

/** The parts of a net that can't be parted where it is drawn, in groups: their pins stand on one point, or only wires without room for a symbol join them. */
export function fastenedParts(schematic: Schematic, net: SchematicNet): number[][] {
  const root = new Map<string, string>();
  const find = (key: string): string => {
    let at = key;
    for (let up = root.get(at); up !== undefined; up = root.get(at)) at = up;
    return at;
  };
  for (const { a, b, cost } of netEdges(schematic, net)) {
    const [p, q] = [find(a), find(b)];
    if (cost === NEVER && p !== q) root.set(p, q);
  }
  const ids = new Set(net.pins);
  const groups = new Map<string, Set<number>>();
  for (const pin of schematic.pins) {
    if (!ids.has(pin.id)) continue;
    const at = find(placeKey(pin));
    groups.set(at, (groups.get(at) ?? new Set()).add(pin.part));
  }
  return [...groups.values()].filter((parts) => parts.size > 1).map((parts) => [...parts]);
}

interface NetCut {
  readonly runs: readonly WireRun[];
  readonly names: readonly NameCut[];
}

const runKey = ({ wire, x0, y0, x1, y1 }: WireRun): string => [wire, x0, y0, x1, y1].join('/');

/**
 * Cuts one net between two groups of places on it, where that takes the fewest cuts; null when nothing can be cut between them. The runs of `gone` are cut
 * already.
 */
function cutNet(schematic: Schematic, net: SchematicNet, from: readonly Place[], to: readonly Place[], taken: Set<string>, gone: ReadonlySet<string> = new Set()): NetCut | null {
  const flow = new FlowNetwork();
  const [source, sink] = [flow.node(), flow.node()];
  const nodes = new Map<string, number>();
  const nodeAt = (key: string): number => {
    const known = nodes.get(key);
    if (known !== undefined) return known;
    const made = flow.node();
    nodes.set(key, made);
    return made;
  };
  for (const place of from) flow.edge(source, nodeAt(placeKey(place)), NEVER);
  for (const place of to) flow.edge(nodeAt(placeKey(place)), sink, NEVER);
  const edges = netEdges(schematic, net).filter(({ run }) => run === undefined || !gone.has(runKey(run)));
  for (const { a, b, cost } of edges) flow.edge(nodeAt(a), nodeAt(b), cost, cost);
  if (flow.separate(source, sink) === null) return null;
  const side = flow.sideOf(source);
  const cut = edges.filter(({ a, b }) => side.has(nodeAt(a)) !== side.has(nodeAt(b)));
  // The side the labels get another name on is the one that goes, whichever side of them the cut is.
  const byName = new Map<string, SheetLabel[]>();
  for (const { b, label } of cut) if (label !== undefined) byName.set(b, [...(byName.get(b) ?? []), label]);
  const names = [...byName.values()].map((labels): NameCut => {
    const [{ name, kind, sheet }] = labels;
    let n = 2;
    while (taken.has(`${name}_${n}`)) n++;
    const other = `${name}_${n}`;
    taken.add(other);
    return { name, other, kind, labels: labels.map(({ id }) => id), sheet };
  });
  return { runs: cut.flatMap(({ run }) => run ?? []), names };
}

/**
 * Cuts nets between the parts that go and the parts that stay, each where that takes the fewest cuts. A net that a symbol divides already is given
 * as its pieces ({@link Circuit.pieces}), or it would be cut again beside the symbol.
 */
export function cutNets(schematic: Schematic, nets: readonly SchematicNet[], going: ReadonlySet<number>): CutPlan {
  const taken = new Set(schematic.labels.map(({ name }) => name));
  const runs: WireRun[] = [];
  const names: NameCut[] = [];
  const failed: string[] = [];
  for (const net of nets) {
    const ids = new Set(net.pins);
    const pins = schematic.pins.filter(({ id }) => ids.has(id));
    const cut = cutNet(schematic, net, pins.filter(({ part }) => going.has(part)), pins.filter(({ part }) => !going.has(part)), taken);
    if (cut === null) failed.push(net.name);
    else {
      runs.push(...cut.runs);
      names.push(...cut.names);
    }
  }
  return { runs, names, failed };
}

/** The schematic with the names its labels have after a cut. */
const withNames = (schematic: Schematic, names: readonly NameCut[]): Schematic => {
  const nameOf = new Map(names.flatMap(({ other, labels }) => labels.map((id) => [id, other] as const)));
  return Object.assign(new Schematic(), schematic, {
    labels: schematic.labels.map((label) => (nameOf.has(label.id) ? Object.assign(new SheetLabel(), label, { name: nameOf.get(label.id) }) : label)),
  });
};

/**
 * Cuts nets between any number of groups of parts (D19): each group from those after it, the largest last, which keeps its names. `groupOf` says which
 * group a part is in; null for one that is in none.
 */
export function cutApart(schematic: Schematic, nets: readonly SchematicNet[], groupOf: (part: number) => number | null): CutPlan {
  const taken = new Set(schematic.labels.map(({ name }) => name));
  const runs: WireRun[] = [];
  const names: NameCut[] = [];
  const failed: string[] = [];
  for (const net of nets) {
    const ids = new Set(net.pins);
    const groups = new Map<number, SheetPin[]>();
    for (const pin of schematic.pins) {
      const group = ids.has(pin.id) ? groupOf(pin.part) : null;
      if (group !== null) groups.set(group, [...(groups.get(group) ?? []), pin]);
    }
    const ordered = [...groups].sort(([a, p], [b, q]) => p.length - q.length || a - b).map(([, pins]) => pins);
    const gone = new Set<string>();
    let now = schematic;
    for (const [at, pins] of ordered.slice(0, -1).entries()) {
      const cut = cutNet(now, net, pins, ordered.slice(at + 1).flat(), taken, gone);
      if (cut === null) {
        failed.push(net.name);
        break;
      }
      for (const run of cut.runs) gone.add(runKey(run));
      if (cut.names.length > 0) now = withNames(now, cut.names);
      runs.push(...cut.runs);
      names.push(...cut.names);
    }
  }
  return { runs, names, failed };
}

/** The pins of a net that its wires alone lead to from a place, without a name in between. */
function wiredPins(schematic: Schematic, net: SchematicNet, from: Place): Place[] {
  const key = (x: number, y: number): string => `${Math.round(x * 1e5)}/${Math.round(y * 1e5)}`;
  const runs = wireRuns(schematic, net).filter(({ sheet }) => sheet === from.sheet);
  const reached = new Set([key(from.x, from.y)]);
  for (let before = 0; before !== reached.size; ) {
    before = reached.size;
    for (const { x0, y0, x1, y1 } of runs) {
      const [a, b] = [key(x0, y0), key(x1, y1)];
      if (reached.has(a)) reached.add(b);
      else if (reached.has(b)) reached.add(a);
    }
  }
  const ids = new Set(net.pins);
  return schematic.pins.filter(({ id, sheet, x, y }) => ids.has(id) && sheet === from.sheet && reached.has(key(x, y)));
}

/**
 * Cuts a net that goes round a signal of a symbol, between the pins that wires lead to from the signal's two ends. `net` is the piece without the
 * symbols.
 */
export function cutRound(schematic: Schematic, net: SchematicNet, signal: number): CutPlan {
  const wire = schematic.wires.find(({ id }) => id === signal);
  const none: CutPlan = { runs: [], names: [], failed: [net.name] };
  if (wire === undefined) return none;
  const from = wiredPins(schematic, net, { sheet: wire.sheet, x: wire.x0, y: wire.y0 });
  const to = wiredPins(schematic, net, { sheet: wire.sheet, x: wire.x1, y: wire.y1 });
  if (from.length === 0 || to.length === 0 || from.some((pin) => to.includes(pin))) return none;
  const cut = cutNet(schematic, net, from, to, new Set(schematic.labels.map(({ name }) => name)));
  return cut === null ? none : { ...cut, failed: [] };
}

/** What a label joins by its name: its own sheet's, the whole design's, or its port on the sheet above. */
const hubOf = ({ kind, sheet, name }: { readonly kind: SheetLabelKind; readonly sheet: number; readonly name: string }): string =>
  kind === SheetLabelKind.Hierarchical ? `h/${sheet}/${name}` : kind === SheetLabelKind.Local ? `l/${sheet}/${name}` : `g/${name}`;

/** A run along its own direction: where it starts and ends, and where it lies across. */
interface Laid {
  readonly run: WireRun;
  readonly from: number;
  readonly to: number;
  readonly across: number;
}

const snapped = (value: number): number => Math.round(value / GRID) * GRID;

/** The symbols that cut these runs: as few as there can be, each across runs that lie side by side. A run no symbol fits on is left out. */
export function symbolPlaces(runs: readonly WireRun[]): SymbolPlace[] {
  const groups = new Map<string, Laid[]>();
  for (const run of runs) {
    if (!takesSymbol(run)) continue;
    const vertical = Math.abs(run.x1 - run.x0) < CLOSE;
    const [a, b] = vertical ? [run.y0, run.y1] : [run.x0, run.x1];
    const key = `${run.sheet}/${vertical}`;
    groups.set(key, [...(groups.get(key) ?? []), { run, from: Math.min(a, b), to: Math.max(a, b), across: vertical ? run.x0 : run.y0 }]);
  }
  return [...groups].flatMap(([key, laid]) => placesAlong(laid, key.endsWith('true')));
}

function placesAlong(laid: readonly Laid[], vertical: boolean): SymbolPlace[] {
  const places: SymbolPlace[] = [];
  let left = [...laid].sort((a, b) => a.across - b.across);
  const fits = ({ from, to }: Laid, at: number, half: number): boolean => at - half >= from - CLOSE && at + half <= to + CLOSE;
  while (left.length > 0) {
    let best: { at: number; half: number; taken: Laid[]; off: number } | null = null;
    for (const half of [SYMBOL_HALF, SYMBOL_HALF_SHORT]) {
      for (const one of left) {
        if (one.to - one.from < 2 * half - CLOSE) continue;
        const middle = (one.from + one.to) / 2;
        // On the grid where it fits there, so the wires' new ends are on it too.
        for (const at of [snapped(middle), middle, one.from + half, one.to - half].filter((place) => fits(one, place, half))) {
          const taken = neighbours(left.filter((other) => fits(other, at, half)), one);
          const off = taken.reduce((sum, { from, to }) => sum + Math.abs(at - (from + to) / 2), 0) / taken.length;
          if (best === null || taken.length > best.taken.length || (taken.length === best.taken.length && (half > best.half || (half === best.half && off < best.off - CLOSE)))) best = { at, half, taken, off };
        }
      }
    }
    if (best === null) return places;
    const { at, half, taken } = best;
    const across = (taken[0].across + taken[taken.length - 1].across) / 2;
    places.push({ sheet: taken[0].run.sheet, x: vertical ? across : at, y: vertical ? at : across, vertical, half, runs: taken.map(({ run }) => run) });
    left = left.filter((one) => !taken.includes(one));
  }
  return places;
}

/** Those of `laid` (in order across) that stand close enough to `one`, each to the next. */
function neighbours(laid: readonly Laid[], one: Laid): Laid[] {
  const at = laid.indexOf(one);
  let [first, last] = [at, at];
  while (first > 0 && laid[first].across - laid[first - 1].across <= FAR) first--;
  while (last < laid.length - 1 && laid[last + 1].across - laid[last].across <= FAR) last++;
  return laid.slice(first, last + 1);
}
