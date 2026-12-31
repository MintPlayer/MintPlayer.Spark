import type { SimulationInput } from './simulation-input';

// The current in each piece of wire (docs/mercator_simulation_PRD.md D12). The engine knows the current at every pin and nothing of the wires, which are
// one node to it. In a net drawn as a tree, each piece carries what the pins beyond it take. A loop of wires is cut open where it closes: how the
// current divides over it depends on the wire's own resistance, which a drawing does not say.

/** One straight piece between two places where something joins; the current goes from its first end to its second. */
export interface WirePiece {
  readonly owner: string;
  readonly net: number;
  readonly ends: readonly [number, number, number, number];
}

interface Joint {
  /** The joint its piece goes to, and that piece's place in `pieces`; -1 for the end of a tree. */
  up: number;
  piece: number;
}

export interface WireTrees {
  readonly pieces: readonly WirePiece[];
  readonly joints: readonly Joint[];
  /** The joints from the tips to the trunks. */
  readonly order: readonly number[];
  /** The joint of each pin of the input, and of each terminal of each instrument; -1 when no wire is there. */
  readonly pins: readonly number[];
  readonly terminals: readonly (readonly number[])[];
}

const NEAR = 1e-6;
const keyOf = (owner: string, x: number, y: number): string => `${owner} ${Math.round(x * 1e4)} ${Math.round(y * 1e4)}`;

/** Where a point is along a piece, from 0 to 1; null when it is not on it. */
function along([x0, y0, x1, y1]: readonly [number, number, number, number], x: number, y: number): number | null {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const length = dx * dx + dy * dy;
  if (length < NEAR * NEAR) return null;
  const t = ((x - x0) * dx + (y - y0) * dy) / length;
  if (t < 0 || t > 1) return null;
  return Math.hypot(x0 + t * dx - x, y0 + t * dy - y) < 1e-4 ? t : null;
}

export function wireTrees({ wires, pins, exits, instruments }: Pick<SimulationInput, 'wires' | 'pins' | 'exits' | 'instruments'>): WireTrees {
  interface Place {
    readonly x: number;
    readonly y: number;
  }
  // What joins the wires of a net on a sheet: their own ends, and everything that stands on them. Wires that only cross are of other nets, or of the
  // same one and not joined there.
  const places = new Map<string, Place[]>();
  const put = (owner: string, net: number, x: number, y: number): void => {
    const key = `${owner} ${net}`;
    const own = places.get(key);
    if (own === undefined) places.set(key, [{ x, y }]);
    else own.push({ x, y });
  };
  for (const { owner, net, ends } of wires) {
    put(owner, net, ends[0], ends[1]);
    put(owner, net, ends[2], ends[3]);
  }
  for (const { owner, net, x, y } of [...pins, ...exits]) put(owner, net, x, y);
  for (const { owner, terminals } of instruments) for (const { net, x, y } of terminals) put(owner, net, x, y);

  const known = new Map<string, number>();
  const joints: Joint[] = [];
  const jointAt = (owner: string, x: number, y: number): number => {
    const key = keyOf(owner, x, y);
    const found = known.get(key);
    if (found !== undefined) return found;
    known.set(key, joints.length);
    return joints.push({ up: -1, piece: -1 }) - 1;
  };
  interface Edge {
    readonly owner: string;
    readonly net: number;
    readonly a: number;
    readonly b: number;
    readonly ends: WirePiece['ends'];
  }
  const edges: Edge[] = [];
  for (const { owner, net, ends } of wires) {
    if (net < 0) continue;
    const on = (places.get(`${owner} ${net}`) ?? [])
      .flatMap(({ x, y }) => {
        const t = along(ends, x, y);
        return t === null ? [] : [{ t, x, y }];
      })
      .sort((a, b) => a.t - b.t);
    for (let i = 1; i < on.length; i++) {
      const [from, to] = [on[i - 1], on[i]];
      const [a, b] = [jointAt(owner, from.x, from.y), jointAt(owner, to.x, to.y)];
      if (a !== b) edges.push({ owner, net, a, b, ends: [from.x, from.y, to.x, to.y] });
    }
  }

  const beside: number[][] = joints.map(() => []);
  edges.forEach(({ a, b }, i) => {
    beside[a].push(i);
    beside[b].push(i);
  });
  const pieces: WirePiece[] = [];
  const seen = new Set<number>();
  const reached: number[] = [];
  const grow = (trunk: number): void => {
    if (seen.has(trunk)) return;
    seen.add(trunk);
    const from = reached.length;
    reached.push(trunk);
    for (let i = from; i < reached.length; i++) {
      const joint = reached[i];
      for (const at of beside[joint]) {
        const { owner, net, a, b, ends } = edges[at];
        const other = a === joint ? b : a;
        if (seen.has(other)) continue;
        seen.add(other);
        reached.push(other);
        // Drawn from the tip to the trunk, as the sum below goes.
        const outward = a === joint ? ([ends[2], ends[3], ends[0], ends[1]] as const) : ends;
        joints[other] = { up: joint, piece: pieces.push({ owner, net, ends: outward }) - 1 };
      }
    }
  };
  // A tree hangs on the place where its net goes on elsewhere, so what does not add up on this sheet leaves there.
  for (const { owner, x, y } of exits) {
    const joint = known.get(keyOf(owner, x, y));
    if (joint !== undefined) grow(joint);
  }
  joints.forEach((_, joint) => grow(joint));

  const jointOf = (owner: string, x: number, y: number): number => known.get(keyOf(owner, x, y)) ?? -1;
  return {
    pieces,
    joints,
    order: reached.reverse(),
    pins: pins.map(({ owner, x, y }) => jointOf(owner, x, y)),
    terminals: instruments.map(({ owner, terminals }) => terminals.map(({ x, y }) => jointOf(owner, x, y))),
  };
}

/** The current in each piece, from its first end to its second. `pins` and `terminals`: what goes into the parts and the instruments (`Seen`). */
export function wireCurrents(trees: WireTrees, pins: Float64Array, terminals: readonly (readonly number[])[]): Float64Array {
  const from = new Float64Array(trees.joints.length);
  trees.pins.forEach((joint, i) => {
    if (joint >= 0 && Number.isFinite(pins[i])) from[joint] -= pins[i];
  });
  trees.terminals.forEach((own, i) => own.forEach((joint, terminal) => {
    if (joint >= 0) from[joint] -= terminals[i]?.[terminal] ?? 0;
  }));
  const currents = new Float64Array(trees.pieces.length);
  for (const joint of trees.order) {
    const { up, piece } = trees.joints[joint];
    if (up < 0) continue;
    currents[piece] = from[joint];
    from[up] += from[joint];
  }
  return currents;
}
