// Placing a board's parts automatically (docs/mercator_command_ui_PRD.md D45, D49, S7). A part goes where its connections are shortest among the
// places where it overlaps nothing and is inside the board's edge; the first is the one with the most connections. Then a few parts at a time
// are taken off and put back, and the change is kept when the connections got shorter. Connectors stand at an edge, looking outwards.
//
// The length of a net is half the perimeter of the box round its pins. That is a sum of one term for x and one for y, so a part's cost at every
// place of the board takes one pass over the columns and one over the rows. Every place tried is a legal one, so nothing is pushed apart after.

/** Left, bottom, right, top, in mm. */
export type Box = readonly [number, number, number, number];

export interface ArrangePad {
  readonly x: number;
  readonly y: number;
  readonly net: number;
}

/** A part to place: all it covers and its pads, from its own origin, not turned. */
export interface ArrangePart {
  readonly id: number;
  readonly box: Box;
  readonly pads: readonly ArrangePad[];
  /** A connector belongs at an edge of the board, a mounting hole in a corner. */
  readonly stands?: 'edge' | 'corner';
  /** Where it is on the schematic: which chip a capacitor of two supply nets belongs to is only said there. */
  readonly drawn?: { readonly sheet: string; readonly x: number; readonly y: number };
}

export interface ArrangeInput {
  readonly parts: readonly ArrangePart[];
  /** What is on the board and stays: the parts, with their pads, where the board has them. One without a box stands in no part's way. */
  readonly fixed: readonly { readonly box: Box | null; readonly pads: readonly ArrangePad[] }[];
  /** The board's edge, x, y pairs; null for a board without one, which gets the room its parts need. */
  readonly outline: readonly number[] | null;
  /** Cut-outs and the areas that take no parts, x, y pairs each. */
  readonly holes: readonly (readonly number[])[];
  /** How far parts keep from the edge. */
  readonly edgeClearance: number;
  /** The board's grid: the parts' origins go on it. */
  readonly grid: number;
  /** Another number gives another arrangement. */
  readonly seed?: number;
}

/** Where a part goes: its origin, and its quarter turns counter-clockwise. */
export interface ArrangedPart {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly turns: number;
}

export interface Arrangement {
  readonly placed: readonly ArrangedPart[];
  /** The parts there was no room for. */
  readonly left: readonly number[];
  /** The connections to make, as the board shows them: x0, y0, x1, y1 each. */
  readonly lines: readonly number[];
  /** Their length together, in mm. */
  readonly length: number;
}

/** The room a part keeps round itself for the tracks to its pads: more pads, more tracks. */
const roomRound = (pads: number): number => Math.min(2, 0.25 + 0.05 * pads);

/** A part with the room it keeps round itself: its width and its height. */
export function partRoom({ box, pads }: Pick<ArrangePart, 'box' | 'pads'>): readonly [number, number] {
  const round = roomRound(pads.filter(({ net }) => net !== 0).length);
  return [box[2] - box[0] + 2 * round, box[3] - box[1] + 2 * round];
}

/** How large a board is for parts that take this room: 4 to 3 in whole steps of 5 mm, with place for the tracks between them, and at least its widest part. */
export function boardRoom(sizes: readonly (readonly [number, number])[], more = 0, growth = 1): readonly [number, number] {
  const area = (sizes.reduce((sum, [w, h]) => sum + w * h, 0) * 1.7 + more) * growth;
  const widest = Math.max(...sizes.map(([w, h]) => Math.max(w, h)), 0) + 2;
  const up = (value: number): number => Math.ceil(value / 5) * 5;
  return [up(Math.max(widest, Math.sqrt((area * 4) / 3))), up(Math.max(Math.min(widest, 0.75 * Math.sqrt((area * 4) / 3) + 5), Math.sqrt((area * 3) / 4)))];
}

/** At most this many places along the board's longer side. */
const MAX_PLACES = 180;
/** A part that does not stand where it belongs costs as much as this many mm of connections. */
const ASTRAY = 400;
/** One at the edge that looks along it, or a pin header with only its end there, stands in the way: that is for a board with no other place. */
const LOOKS_ASIDE = 250;
const STANDS_UPRIGHT = 150;
/** A net of many pins is a supply, which a pour or wide tracks make: it says little about where a part goes. */
const netWeight = (pins: number): number => (pins <= 4 ? 1 : pins <= 8 ? 0.6 : 0.12);
const CHIP_PADS = 5;

interface Pin {
  readonly part: number;
  readonly x: number;
  readonly y: number;
}

interface Net {
  readonly weight: number;
  readonly pins: readonly Pin[];
}

/** A part's share in a net: the box round its own pins there, for each turn. */
interface Share {
  readonly net: number;
  readonly boxes: readonly Box[];
}

interface Shape {
  readonly box: Box;
  /** Per place: whether the part is inside the board there. */
  readonly inside: Uint8Array;
  /** Per place: what it costs to stand there, whatever it is connected to; null for nothing. */
  readonly stand: Float32Array | null;
}

interface Place {
  readonly i: number;
  readonly j: number;
  readonly turns: number;
}

function turnedPoint(x: number, y: number, turns: number): [number, number] {
  if (turns === 1) return [-y, x];
  if (turns === 2) return [-x, -y];
  if (turns === 3) return [y, -x];
  return [x, y];
}

/** A box after quarter turns about the origin. */
export function turnedBox([x0, y0, x1, y1]: Box, turns: number): Box {
  const [ax, ay] = turnedPoint(x0, y0, turns);
  const [bx, by] = turnedPoint(x1, y1, turns);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

function randomFrom(seed: number): () => number {
  let state = (seed * 0x9e3779b1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The place grid with what of it lies inside the board, for one board and one size of room. */
class Field {
  readonly nx: number;
  readonly ny: number;
  /** Whole multiples of the step: a place is `(left + i, bottom + j)` steps. */
  readonly left: number;
  readonly bottom: number;
  /** The number of cells outside the board left of and below each corner. */
  private readonly outside: Int32Array;

  constructor(
    room: Box,
    readonly step: number,
    outline: readonly number[] | null,
    holes: readonly (readonly number[])[],
    clearance: number,
  ) {
    this.left = Math.ceil(room[0] / step - 1e-6);
    this.bottom = Math.ceil(room[1] / step - 1e-6);
    this.nx = Math.max(1, Math.floor(room[2] / step + 1e-6) - this.left + 1);
    this.ny = Math.max(1, Math.floor(room[3] / step + 1e-6) - this.bottom + 1);
    const width = this.nx + 1;
    this.outside = new Int32Array(width * (this.ny + 1));
    const reach = clearance + step / 2 - 1e-6;
    for (let j = 0; j < this.ny; j++) {
      let row = 0;
      for (let i = 0; i < this.nx; i++) {
        const [x, y] = [(this.left + i + 0.5) * step, (this.bottom + j + 0.5) * step];
        const free = x < room[2] && y < room[3] && (outline === null || (isInside(outline, x, y) && toEdge(outline, x, y) >= reach)) && holes.every((hole) => !isInside(hole, x, y) && toEdge(hole, x, y) >= reach);
        if (!free) row++;
        this.outside[(j + 1) * width + i + 1] = this.outside[j * width + i + 1] + row;
      }
    }
  }

  x(i: number): number {
    return (this.left + i) * this.step;
  }

  y(j: number): number {
    return (this.bottom + j) * this.step;
  }

  /** How many cells of a range lie outside the board; what is off the grid is. */
  blocked(i0: number, j0: number, i1: number, j1: number): number {
    const all = (i1 - i0) * (j1 - j0);
    const [a, b] = [Math.max(0, i0), Math.max(0, j0)];
    const [c, d] = [Math.min(this.nx, i1), Math.min(this.ny, j1)];
    if (a >= c || b >= d) return all;
    const width = this.nx + 1;
    const inner = this.outside[d * width + c] - this.outside[b * width + c] - this.outside[d * width + a] + this.outside[b * width + a];
    return all - (c - a) * (d - b) + inner;
  }
}

function isInside(points: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 2; i + 1 < points.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [points[i], points[i + 1], points[j], points[j + 1]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function toEdge(points: readonly number[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0, j = points.length - 2; i + 1 < points.length; j = i, i += 2) {
    const [x0, y0] = [points[j], points[j + 1]];
    const [dx, dy] = [points[i] - x0, points[i + 1] - y0];
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / length));
    best = Math.min(best, Math.hypot(x - x0 - t * dx, y - y0 - t * dy));
  }
  return best;
}

function boxOf(points: readonly number[]): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 1 < points.length; i += 2) {
    x0 = Math.min(x0, points[i]);
    y0 = Math.min(y0, points[i + 1]);
    x1 = Math.max(x1, points[i]);
    y1 = Math.max(y1, points[i + 1]);
  }
  return [x0, y0, x1, y1];
}

/** What a connector pays for each side (left, bottom, right, top) it may have at the board's edge, not turned. */
function sideCosts(part: ArrangePart): number[] {
  const [x0, y0, x1, y1] = part.box;
  const pads = part.pads.length === 0 ? part.box : boxOf(part.pads.flatMap(({ x, y }) => [x, y]));
  // The body of a connector that looks outwards reaches past its pads on that side.
  const past = [pads[0] - x0, pads[1] - y0, x1 - pads[2], y1 - pads[3]];
  const far = past.indexOf(Math.max(...past));
  if (past[far] - past[(far + 2) % 4] > 1) return past.map((_, side) => (side === far ? 0 : LOOKS_ASIDE));
  // One that looks up, such as a pin header, lies along the edge.
  const [w, h] = [x1 - x0, y1 - y0];
  if (Math.max(w, h) < 1.3 * Math.min(w, h)) return [0, 0, 0, 0];
  return w > h ? [STANDS_UPRIGHT, 0, STANDS_UPRIGHT, 0] : [0, STANDS_UPRIGHT, 0, STANDS_UPRIGHT];
}

/** Arranges parts in steps, so the page stays alive: `step` until it answers false, and `result` at any time. */
export class Arranger {
  private readonly random: () => number;
  private readonly step_: number;
  private readonly nets: Net[] = [];
  private readonly shares: Share[][];
  private readonly neighbours: Map<number, number>[];
  private readonly stays: Box[];
  private readonly rooms: number[];
  private readonly sides: (readonly number[] | null)[];
  private field!: Field;
  private shapes: Shape[][] = [];
  private centre: [number, number] = [0, 0];
  private places: (Place | null)[];
  private best: (Place | null)[] = [];
  private bestCost = Infinity;
  private cost = Infinity;
  private rounds = 0;
  private turn = 0;
  private growth = 1;
  /** What overlaps what at the places of a board, for one part: made anew for each. */
  private taken = new Int32Array(0);
  private tight = false;
  /** Set while a full board is filled from a corner, the large parts first, whatever is connected to what. */
  private packing = false;

  constructor(private readonly input: ArrangeInput) {
    const { parts, fixed } = input;
    this.random = randomFrom((input.seed ?? 0) + 1);
    this.places = parts.map(() => null);
    this.rooms = parts.map(({ pads }) => roomRound(pads.filter(({ net }) => net !== 0).length));
    this.sides = parts.map((part) => (part.stands === 'edge' ? sideCosts(part) : null));
    this.stays = fixed.flatMap(({ box }) => (box === null ? [] : [box]));
    this.neighbours = parts.map(() => new Map());
    this.makeNets();
    this.shares = parts.map((_, part) => this.sharesOf(part));
    const room = this.room();
    const least = Math.max(0.5, Math.max(room[2] - room[0], room[3] - room[1]) / MAX_PLACES);
    const grid = input.grid > 0 ? input.grid : 0.5;
    this.step_ = grid * Math.ceil(least / grid - 1e-9);
    this.begin(room);
  }

  /** How far it is, from 0 to 1. */
  get progress(): number {
    return this.rounds === 0 ? 1 : this.turn / this.rounds;
  }

  /** Works for about `budget` ms; false when it is done. */
  step(budget = 12): boolean {
    const until = performance.now() + budget;
    while (this.turn < this.rounds) {
      this.improve();
      this.turn++;
      if (performance.now() > until) return this.turn < this.rounds;
    }
    return false;
  }

  result(): Arrangement {
    const { parts } = this.input;
    const placed = this.best.flatMap((place, part): ArrangedPart[] => (place === null ? [] : [{ id: parts[part].id, x: round(this.field.x(place.i)), y: round(this.field.y(place.j)), turns: place.turns }]));
    return { placed, left: parts.filter((_, part) => this.best[part] === null).map(({ id }) => id), ...connectionsOf(this.input, placed) };
  }

  // --- the connections ---

  private makeNets(): void {
    const { parts, fixed } = this.input;
    const pins = new Map<number, Pin[]>();
    const add = (part: number, pads: readonly ArrangePad[]): void => {
      for (const { x, y, net } of pads) if (net !== 0) pins.set(net, [...(pins.get(net) ?? []), { part, x, y }]);
    };
    parts.forEach(({ pads }, part) => add(part, pads));
    fixed.forEach(({ pads }) => add(-1, pads));
    const made = (weight: number, of: readonly Pin[]): void => {
      if (new Set(of.map(({ part }) => part)).size < 2) return;
      this.nets.push({ weight, pins: of });
      const on = [...new Set(of.map(({ part }) => part))].filter((part) => part >= 0);
      for (const a of on) for (const b of on) if (a !== b) this.neighbours[a].set(b, (this.neighbours[a].get(b) ?? 0) + weight);
    };
    for (const of of pins.values()) made(netWeight(of.length), of);
    for (const of of this.supplies(pins)) made(1, of);
  }

  /**
   * A part of two pads on two supply nets, a decoupling capacitor, belongs at the supply pins of one chip. The nets say nothing about which: it is
   * the nearest on the schematic, and the chips share them out.
   */
  private supplies(pins: ReadonlyMap<number, readonly Pin[]>): Pin[][] {
    const { parts } = this.input;
    const netsOf = (part: ArrangePart): Set<number> => new Set(part.pads.map(({ net }) => net).filter((net) => net !== 0));
    const out: Pin[][] = [];
    const given = new Map<number, number>();
    for (const [at, part] of parts.entries()) {
      const nets = [...netsOf(part)];
      if (part.stands !== undefined || part.pads.length !== 2 || nets.length !== 2 || nets.some((net) => pins.get(net)!.length < 4)) continue;
      const chips = parts.flatMap((chip, i) => (chip.pads.length >= CHIP_PADS && chip.stands === undefined && nets.every((net) => netsOf(chip).has(net)) ? [i] : []));
      if (chips.length === 0) continue;
      const away = (chip: number): number => {
        const [a, b] = [part.drawn, parts[chip].drawn];
        return a === undefined || b === undefined ? 0 : a.sheet === b.sheet ? Math.hypot(a.x - b.x, a.y - b.y) : 1000;
      };
      const chip = chips.sort((a, b) => away(a) + 30 * (given.get(a) ?? 0) - away(b) - 30 * (given.get(b) ?? 0))[0];
      const turn = given.get(chip) ?? 0;
      given.set(chip, turn + 1);
      // Its pairs of supply pins, those beside each other first: each capacitor gets the next.
      const [first, second] = nets.map((net) => parts[chip].pads.filter((pad) => pad.net === net));
      const pairs = first.flatMap((a) => second.map((b) => ({ a, b, apart: Math.hypot(a.x - b.x, a.y - b.y) }))).sort((p, q) => p.apart - q.apart);
      const { a, b } = pairs[turn % Math.min(pairs.length, first.length)];
      for (const pad of [a, b]) {
        const own = part.pads.find(({ net }) => net === pad.net)!;
        out.push([
          { part: at, x: own.x, y: own.y },
          { part: chip, x: pad.x, y: pad.y },
        ]);
      }
    }
    return out;
  }

  private sharesOf(part: number): Share[] {
    const shares: Share[] = [];
    this.nets.forEach(({ pins }, net) => {
      const own = pins.filter((pin) => pin.part === part);
      if (own.length === 0) return;
      const box = boxOf(own.flatMap(({ x, y }) => [x, y]));
      shares.push({ net, boxes: [0, 1, 2, 3].map((turns) => turnedBox(box, turns)) });
    });
    return shares;
  }

  // --- the board ---

  /** The board's box, or the room its parts need when it has no edge yet: four by three, round what is there. */
  private room(): Box {
    const { parts, outline } = this.input;
    if (outline !== null) return boxOf(outline);
    const stays = this.stays.length === 0 ? null : boxOf(this.stays.flat());
    const [w, h] = boardRoom(parts.map(partRoom), this.stays.reduce((sum, [x0, y0, x1, y1]) => sum + (x1 - x0) * (y1 - y0), 0) * 1.5, this.growth);
    if (stays === null) return [0, 0, w, h];
    const [cx, cy] = [(stays[0] + stays[2]) / 2, (stays[1] + stays[3]) / 2];
    return [Math.min(stays[0], cx - w / 2), Math.min(stays[1], cy - h / 2), Math.max(stays[2], cx + w / 2), Math.max(stays[3], cy + h / 2)];
  }

  /** The first arrangement. When not all fit, the room grows on a board with no edge; on one with an edge the parts stand closer, and then fill it from a corner. */
  private begin(room: Box): void {
    for (let attempt = 0; ; attempt++) {
      this.lay(room);
      this.places = this.places.map(() => null);
      this.putAll();
      if (!this.places.includes(null) || this.input.parts.length === 0) break;
      if (this.input.outline === null && attempt < 8) {
        this.growth *= 1.2;
        room = this.room();
        continue;
      }
      if (this.packing) break;
      this.packing = this.tight;
      this.tight = true;
    }
    this.packing = false;
    this.cost = this.total();
    this.keep();
    this.rounds = this.input.parts.length < 2 ? 0 : Math.min(4000, 1500 + 35 * this.input.parts.length);
  }

  private lay(room: Box): void {
    const { input } = this;
    this.field = new Field(room, this.step_, input.outline, input.holes, input.outline === null ? 0 : input.edgeClearance);
    const { nx, ny } = this.field;
    this.centre = [(room[0] + room[2]) / 2, (room[1] + room[3]) / 2];
    this.taken = new Int32Array((nx + 1) * (ny + 1));
    const same = new Map<string, Shape>();
    this.shapes = input.parts.map((part, at) =>
      [0, 1, 2, 3].map((turns) => {
        const box = turnedBox(part.box, turns);
        const key = `${box.join()}|${part.stands ?? ''}|${(this.sides[at] ?? []).join()}|${part.stands === undefined ? '' : turns}`;
        let shape = same.get(key);
        if (shape === undefined) same.set(key, (shape = this.shape(part, at, box, turns)));
        return shape;
      }),
    );
  }

  private shape(part: ArrangePart, at: number, box: Box, turns: number): Shape {
    const { field, step_: step } = this;
    const { nx, ny } = field;
    const inside = new Uint8Array(nx * ny);
    const stand = part.stands === undefined ? null : new Float32Array(nx * ny);
    const [a, b] = [Math.floor(box[0] / step + 1e-6), Math.floor(box[1] / step + 1e-6)];
    const [c, d] = [Math.ceil(box[2] / step - 1e-6), Math.ceil(box[3] / step - 1e-6)];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        if (field.blocked(i + a, j + b, i + c, j + d) > 0) continue;
        inside[j * nx + i] = 1;
        if (stand === null) continue;
        // At an edge: what lies just past that side is mostly no board. Left, bottom, right, top.
        const past = [
          field.blocked(i + a - 2, j + b, i + a - 1, j + d) * 2 >= d - b,
          field.blocked(i + a, j + b - 2, i + c, j + b - 1) * 2 >= c - a,
          field.blocked(i + c + 1, j + b, i + c + 2, j + d) * 2 >= d - b,
          field.blocked(i + a, j + d + 1, i + c, j + d + 2) * 2 >= c - a,
        ];
        stand[j * nx + i] = part.stands === 'corner' ? cornerCost(past) : edgeCost(past, this.sides[at]!, turns);
      }
    }
    return { box, inside, stand };
  }

  // --- placing ---

  /** The parts in the order they are placed: the one with the most connections, then always the one most connected to those that are there. */
  private putAll(): void {
    const { parts } = this.input;
    const pull = parts.map((_, part) => this.shares[part].reduce((sum, { net }) => sum + (this.nets[net].pins.some((pin) => pin.part < 0) ? this.nets[net].weight : 0), 0));
    const size = parts.map(({ box, pads }) => pads.length + (box[2] - box[0]) * (box[3] - box[1]) * 0.01);
    if (this.packing) {
      const area = ({ box }: ArrangePart): number => (box[2] - box[0]) * (box[3] - box[1]);
      for (const part of [...parts.keys()].sort((a, b) => area(parts[b]) - area(parts[a]))) this.places[part] = this.cheapest(part);
      return;
    }
    const waiting = new Set(parts.keys());
    while (waiting.size > 0) {
      let next = -1;
      for (const part of waiting) if (next < 0 || pull[part] > pull[next] + 1e-9 || (Math.abs(pull[part] - pull[next]) <= 1e-9 && size[part] > size[next])) next = part;
      waiting.delete(next);
      this.places[next] = this.cheapest(next);
      if (this.places[next] !== null) for (const [other, weight] of this.neighbours[next]) pull[other] += weight;
    }
  }

  /** A few parts that belong together are taken off and put back in another order. */
  private improve(): void {
    const { parts } = this.input;
    const before = [...this.places];
    const first = Math.floor(this.random() * parts.length);
    const off = [first];
    const count = 1 + Math.floor(this.random() * Math.min(4, parts.length - 1));
    const near = [...this.neighbours[first].keys()];
    while (off.length < count) {
      const from = near.length > 0 && this.random() < 0.7 ? near[Math.floor(this.random() * near.length)] : Math.floor(this.random() * parts.length);
      if (off.includes(from)) {
        if (this.random() < 0.3) break;
        continue;
      }
      off.push(from);
    }
    for (const part of off) this.places[part] = null;
    for (let i = off.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [off[i], off[j]] = [off[j], off[i]];
    }
    for (const part of off) this.places[part] = this.cheapest(part);
    const cost = this.total();
    // Longer connections are taken now and then, less and less: that is the way out of an arrangement no single change improves.
    // With a sixth of this heat it stayed in the arrangement it began with: the order of the parts then made a quarter's difference (S7).
    const heat = 0.12 * this.bestCost * (1 - this.turn / this.rounds) ** 2;
    if (cost <= this.cost - heat * Math.log(Math.max(1e-9, this.random())) * 0.2) {
      this.cost = cost;
      if (cost < this.bestCost - 1e-9) this.keep();
    } else this.places = before;
  }

  private keep(): void {
    this.best = [...this.places];
    this.bestCost = this.cost;
  }

  /** The place where a part costs least, or null when it fits nowhere. */
  private cheapest(part: number): Place | null {
    const { nx, ny } = this.field;
    const { weight, spans } = this.spans(part);
    let best: Place | null = null;
    let least = Infinity;
    const [columns, rows] = [new Float64Array(nx), new Float64Array(ny)];
    if (this.packing) weight.fill(0);
    const [toX, toY] = this.packing ? [this.field.x(0), this.field.y(0)] : this.centre;
    for (let turns = 0; turns < 4; turns++) {
      const shape = this.shapes[part][turns];
      let lowest = Infinity;
      for (let i = 0; i < nx; i++) {
        const x = this.field.x(i);
        let cost = 0.02 * Math.abs(x + (shape.box[0] + shape.box[2]) / 2 - toX);
        for (let k = 0; k < spans.length; k++) cost += weight[k] * longer(spans[k][0], spans[k][2], x + this.shares[part][k].boxes[turns][0], x + this.shares[part][k].boxes[turns][2]);
        columns[i] = cost;
        lowest = Math.min(lowest, cost);
      }
      for (let j = 0; j < ny; j++) {
        const y = this.field.y(j);
        let cost = 0.02 * Math.abs(y + (shape.box[1] + shape.box[3]) / 2 - toY);
        for (let k = 0; k < spans.length; k++) cost += weight[k] * longer(spans[k][1], spans[k][3], y + this.shares[part][k].boxes[turns][1], y + this.shares[part][k].boxes[turns][3]);
        rows[j] = cost;
      }
      this.take(part, shape.box);
      // A part that is turned half round reads upside down: not for nothing.
      const turned = turns > 1 ? 0.2 : 0;
      for (let j = 0; j < ny; j++) {
        if (rows[j] + lowest + turned >= least) continue;
        for (let i = 0; i < nx; i++) {
          const at = j * nx + i;
          if (shape.inside[at] === 0 || this.taken[j * (nx + 1) + i] > 0) continue;
          const cost = rows[j] + columns[i] + turned + (shape.stand === null ? 0 : shape.stand[at]);
          if (cost < least) [least, best] = [cost, { i, j, turns }];
        }
      }
    }
    return best;
  }

  /** The box round the pins each of a part's nets has elsewhere; a net with none there yet is left out by its weight. */
  private spans(part: number): { weight: number[]; spans: Box[] } {
    const weight: number[] = [];
    const spans: Box[] = [];
    for (const { net } of this.shares[part]) {
      const box = this.span(net, part);
      weight.push(box === null ? 0 : this.nets[net].weight);
      spans.push(box ?? [0, 0, 0, 0]);
    }
    return { weight, spans };
  }

  private span(net: number, without: number): Box | null {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const pin of this.nets[net].pins) {
      if (pin.part === without) continue;
      let [x, y] = [pin.x, pin.y];
      if (pin.part >= 0) {
        const place = this.places[pin.part];
        if (place === null) continue;
        const [u, v] = turnedPoint(pin.x, pin.y, place.turns);
        [x, y] = [this.field.x(place.i) + u, this.field.y(place.j) + v];
      }
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return x0 === Infinity ? null : [x0, y0, x1, y1];
  }

  /** Counts, per place, the parts that one with `box` would overlap there. */
  private take(part: number, box: Box): void {
    const { nx, ny, left, bottom } = this.field;
    const step = this.step_;
    const width = nx + 1;
    const { taken } = this;
    taken.fill(0);
    const own = this.tight ? 0.1 : this.rooms[part];
    const mark = (other: Box, room: number): void => {
      const i0 = Math.max(0, Math.floor((other[0] - box[2] - room) / step + 1e-6) + 1 - left);
      const j0 = Math.max(0, Math.floor((other[1] - box[3] - room) / step + 1e-6) + 1 - bottom);
      const i1 = Math.min(nx, Math.ceil((other[2] - box[0] + room) / step - 1e-6) - left);
      const j1 = Math.min(ny, Math.ceil((other[3] - box[1] + room) / step - 1e-6) - bottom);
      if (i0 >= i1 || j0 >= j1) return;
      taken[j0 * width + i0]++;
      taken[j0 * width + i1]--;
      taken[j1 * width + i0]--;
      taken[j1 * width + i1]++;
    };
    for (const other of this.stays) mark(other, own);
    this.places.forEach((place, other) => {
      if (place === null || other === part) return;
      const [x, y] = [this.field.x(place.i), this.field.y(place.j)];
      const [x0, y0, x1, y1] = this.shapes[other][place.turns].box;
      mark([x + x0, y + y0, x + x1, y + y1], this.tight ? 0.1 : Math.max(own, this.rooms[other]));
    });
    for (let j = 0; j < ny; j++) {
      let row = 0;
      for (let i = 0; i < nx; i++) {
        const at = j * width + i;
        row += taken[at];
        taken[at] = row + (j === 0 ? 0 : taken[at - width]);
      }
    }
  }

  private total(): number {
    const { nx } = this.field;
    let sum = 0;
    this.nets.forEach(({ weight }, net) => {
      const box = this.span(net, -2);
      if (box !== null) sum += weight * (box[2] - box[0] + box[3] - box[1]);
    });
    this.places.forEach((place, part) => {
      if (place === null) {
        sum += 1e6;
        return;
      }
      const { stand, box } = this.shapes[part][place.turns];
      sum += 0.02 * (Math.abs(this.field.x(place.i) + (box[0] + box[2]) / 2 - this.centre[0]) + Math.abs(this.field.y(place.j) + (box[1] + box[3]) / 2 - this.centre[1])) + (place.turns > 1 ? 0.2 : 0) + (stand === null ? 0 : stand[place.j * nx + place.i]);
    });
    return sum;
  }
}

/** How much longer a net gets along one axis: from `low` to `high` elsewhere, and from `from` to `to` on the part. */
const longer = (low: number, high: number, from: number, to: number): number => Math.max(high, to) - Math.min(low, from) - (high - low);

function edgeCost(past: readonly boolean[], sides: readonly number[], turns: number): number {
  let cost = ASTRAY;
  // A quarter turn takes the left side to the bottom, the bottom to the right, and so on.
  for (let side = 0; side < 4; side++) if (past[side]) cost = Math.min(cost, sides[(side - turns + 4) % 4]);
  return cost;
}

const cornerCost = (past: readonly boolean[]): number => ((past[0] || past[2] ? 0 : 1) + (past[1] || past[3] ? 0 : 1)) * (ASTRAY / 2);

const round = (value: number): number => Math.round(value * 1e6) / 1e6;

/** The shortest lines that connect each net's pads, but those between two that stay: some of them are routed already. */
function connectionsOf(input: ArrangeInput, placed: readonly ArrangedPart[]): { lines: number[]; length: number } {
  const at = new Map(placed.map((place) => [place.id, place]));
  type Spot = readonly [x: number, y: number, stays: boolean];
  const pads = new Map<number, Spot[]>();
  const add = (net: number, x: number, y: number, stays: boolean): void => {
    if (net === 0) return;
    const spots = pads.get(net);
    if (spots === undefined) pads.set(net, [[x, y, stays]]);
    else spots.push([x, y, stays]);
  };
  for (const { id, pads: own } of input.parts) {
    const place = at.get(id);
    if (place === undefined) continue;
    for (const { x, y, net } of own) {
      const [u, v] = turnedPoint(x, y, place.turns);
      add(net, place.x + u, place.y + v, false);
    }
  }
  for (const { pads: own } of input.fixed) for (const { x, y, net } of own) add(net, x, y, true);
  const lines: number[] = [];
  let length = 0;
  for (const points of pads.values()) {
    const open = points.slice(1).map((spot) => ({ spot, to: points[0], far: Math.hypot(spot[0] - points[0][0], spot[1] - points[0][1]) }));
    while (open.length > 0) {
      let next = 0;
      for (let i = 1; i < open.length; i++) if (open[i].far < open[next].far) next = i;
      const [{ spot, to, far }] = open.splice(next, 1);
      const [x, y, stays] = spot;
      if (far > 1e-6 && !(stays && to[2])) {
        lines.push(to[0], to[1], x, y);
        length += far;
      }
      for (const other of open) {
        const d = Math.hypot(other.spot[0] - x, other.spot[1] - y);
        if (d < other.far) [other.far, other.to] = [d, spot];
      }
    }
  }
  return { lines, length };
}

/**
 * The parts set out in rows beside the board (D49), the tall ones together, in order: to be dragged in one by one. `beside` is the box round what is
 * there, or null for an empty board.
 */
export function setOut(input: ArrangeInput, beside: Box | null): Arrangement {
  const { parts } = input;
  const grid = input.grid > 0 ? input.grid : 0.5;
  const gap = 1.5;
  const size = ({ box }: ArrangePart): readonly [number, number] => [box[2] - box[0], box[3] - box[1]];
  const order = [...parts].sort((a, b) => size(b)[1] - size(a)[1] || size(b)[0] - size(a)[0] || a.id - b.id);
  const area = order.reduce((sum, part) => sum + (size(part)[0] + gap) * (size(part)[1] + gap), 0);
  const left = beside === null ? 0 : beside[2] + 5;
  const top = beside === null ? 0 : beside[3];
  const width = Math.max(...order.map((part) => size(part)[0]), Math.sqrt(area * 1.5), 1);
  const placed: ArrangedPart[] = [];
  let [x, y, row] = [left, top, 0];
  for (const part of order) {
    const [w, h] = size(part);
    if (x > left && x + w > left + width) [x, y, row] = [left, y - row - gap, 0];
    const up = (value: number): number => round(Math.ceil(value / grid - 1e-6) * grid);
    const at = up(x - part.box[0]);
    placed.push({ id: part.id, x: at, y: -up(part.box[3] - y), turns: 0 });
    x = at + part.box[2] + gap;
    row = Math.max(row, h);
  }
  return { placed, left: [], ...connectionsOf(input, placed) };
}
