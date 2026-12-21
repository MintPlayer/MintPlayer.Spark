import { type Body, NONE, type Vec3, topologyOf } from './body';
import { featuresOf } from './features';
import type { Facing, ViewLine } from './lines';

// What a dimension on a view holds on to (docs/mercator_3d_views_PRD.md D17, S6): never a place or a number in a mesh, because after a
// change those are of something else. What builds a body knows its surfaces ("the opening of J1, its left side"), and an edge is where
// two of them meet: two planes give one line, a plane and a round wall give one circle, three planes give one point. So an edge is
// found again by its surfaces, or it isn't there any more, and then the dimension says so.

/** A prism as its builder knows it: upright, over a ring of x, y pairs in any winding. Without a name nothing holds on to it. */
export interface NamedPrism {
  readonly name?: string;
  readonly ring: readonly number[];
  readonly z0: number;
  readonly z1: number;
}

/** One surface, in a form that can be stored with a drawing. */
export interface Mark {
  /** The prism's name, which its builder never gives to another thing. */
  readonly of: string;
  readonly part: 'low' | 'high' | 'side' | 'round';
  /** For a side its number among the straight ones, for a round part that of the straight one before it. */
  readonly index?: number;
  /** For a round part: how many others come between that side and this one. */
  readonly nth?: number;
  /** The directions, in radians, in which all straight sides of the ring look: how it is recognised when it starts elsewhere. */
  readonly ring?: readonly number[];
}

/**
 * An edge by the surfaces on its two sides, or a corner by the three or more round it. Where two surfaces fall together both count.
 * A flat side that a view sees edge-on is that side itself: there a caliper lies, and there is no edge where a rounding begins.
 * The outline of something round is its limb.
 */
export interface Anchor {
  readonly body: string;
  readonly kind: 'edge' | 'corner' | 'face' | 'limb';
  readonly sides: readonly (readonly Mark[])[];
  /** For a limb which of the two: 1 is the one to the right of who looks with the axis up. */
  readonly limb?: 1 | -1;
}

export type Place =
  | { readonly kind: 'line'; readonly at: Vec3; readonly way: Vec3 }
  | { readonly kind: 'circle'; readonly at: Vec3; readonly way: Vec3; readonly radius: number }
  | { readonly kind: 'point'; readonly at: Vec3 }
  | { readonly kind: 'plane'; readonly at: Vec3; readonly way: Vec3 }
  | { readonly kind: 'limb'; readonly at: Vec3; readonly way: Vec3; readonly radius: number; readonly limb: 1 | -1 };

type Shape = { readonly round: false; readonly at: Vec3; readonly way: Vec3 } | { readonly round: true; readonly at: Vec3; readonly way: Vec3; readonly radius: number };

interface Surface {
  readonly mark: Mark;
  readonly shape: Shape;
  /** Whether a place that is on the surface is within the prism's own part of it. */
  holds(p: Vec3): boolean;
}

/** What makes solids from prisms rounds to a ten-thousandth of a millimetre. */
const GRID = 2e-4;
/** Two directions closer than this are the same, in radians. */
const SAME = 1e-3;

export class NamedBody {
  private readonly surfaces: readonly Surface[];
  /** The surfaces that each triangle lies on. */
  private readonly on: readonly (readonly number[])[];
  private readonly near: number;

  constructor(
    readonly key: string,
    readonly body: Body,
    prisms: readonly NamedPrism[],
  ) {
    this.surfaces = prisms.flatMap(surfacesOf);
    let far = 0;
    for (let i = 0; i < body.positions.length; i++) far = Math.max(far, Math.abs(body.positions[i]));
    this.near = Math.max(GRID, far * 1e-5);
    this.on = Array.from({ length: Math.floor(body.indices.length / 3) }, (_, t) => this.surfacesAt(t));
  }

  /** What holds on to a line of a view; null when it can't be told what it is. */
  line({ edge, kind }: Pick<ViewLine, 'edge' | 'kind'>, facing: Facing): Anchor | null {
    const { sides, ends } = topologyOf(this.body);
    const around = [sides[edge * 2], sides[edge * 2 + 1]].map((t) => (t === NONE ? [] : this.on[t]));
    for (const own of around) {
      const flat = own.filter((i) => !this.surfaces[i].shape.round);
      if (flat.length === 0 || Math.abs(dot(this.turned(this.surfaces[flat[0]].shape.way), facing.forward)) > SAME) continue;
      const anchor: Anchor = { body: this.key, kind: 'face', sides: [flat.map((i) => this.surfaces[i].mark)] };
      if (this.find(anchor) !== null) return anchor;
    }
    if (kind !== 'outline') return this.edge(edge);
    const round = around.flat().find((i) => this.surfaces[i].shape.round);
    if (round === undefined) return null;
    const { shape, mark } = this.surfaces[round];
    const { positions } = this.body;
    const c = ends[edge * 2] * 3;
    const out = this.turned(minus([positions[c], positions[c + 1], positions[c + 2]], shape.at));
    return { body: this.key, kind: 'limb', sides: [[mark]], limb: dot(out, cross(facing.forward, this.turned(shape.way))) > 0 ? 1 : -1 };
  }

  /** What holds on to an edge of the mesh; null when one of its sides has no name. */
  edge(e: number): Anchor | null {
    const { sides } = topologyOf(this.body);
    const around = [sides[e * 2], sides[e * 2 + 1]].map((t) => (t === NONE ? [] : this.on[t]));
    if (around.some((s) => s.length === 0) || featuresOf(this.body).ofEdge[e] === NONE) return null;
    const anchor: Anchor = { body: this.key, kind: 'edge', sides: around.map((s) => s.map((i) => this.surfaces[i].mark)) };
    return this.find(anchor) === null ? null : anchor;
  }

  /** What holds on to a corner of the mesh; null when it isn't one of three planes, or one of them has no name. */
  corner(c: number): Anchor | null {
    const around = this.around(c);
    if (around.some((s) => s.length === 0)) return null;
    const sides = [...new Map(around.map((s) => [s.join(), s])).values()].filter((s) => s.every((i) => !this.surfaces[i].shape.round));
    const anchor: Anchor = { body: this.key, kind: 'corner', sides: sides.map((s) => s.map((i) => this.surfaces[i].mark)) };
    return this.find(anchor) === null ? null : anchor;
  }

  /** Where it is now, in the drawing's own directions; null when it isn't there any more. */
  find(anchor: Anchor): Place | null {
    const wanted: number[][] = [];
    for (const side of anchor.sides) {
      const found = side.map((mark) => this.surface(mark));
      if (found.some((i) => i === null)) return null;
      wanted.push(found as number[]);
    }
    const has = (have: readonly number[], want: readonly number[]): boolean => want.every((i) => have.includes(i));
    if (anchor.kind === 'face' || anchor.kind === 'limb') {
      const { shape } = this.surfaces[wanted[0][0]];
      if (!this.on.some((have) => has(have, wanted[0]))) return null;
      if (!shape.round) return anchor.kind === 'face' ? this.placed({ kind: 'plane', at: shape.at, way: shape.way }) : null;
      return anchor.kind === 'limb' ? this.placed({ kind: 'limb', at: shape.at, way: shape.way, radius: shape.radius, limb: anchor.limb ?? 1 }) : null;
    }
    if (anchor.kind === 'corner') {
      const { corner } = topologyOf(this.body);
      const there = [...new Set(corner)].some((c) => {
        const around = this.around(c);
        return wanted.every((want) => around.some((have) => has(have, want)));
      });
      return there ? this.placed(meet(wanted.map(([i]) => this.surfaces[i].shape))) : null;
    }
    const { edges, sides } = topologyOf(this.body);
    const { ofEdge } = featuresOf(this.body);
    const [one, other] = wanted;
    for (let e = 0; e < edges; e++) {
      if (ofEdge[e] === NONE || sides[e * 2 + 1] === NONE) continue;
      const [a, b] = [this.on[sides[e * 2]], this.on[sides[e * 2 + 1]]];
      if ((has(a, one) && has(b, other)) || (has(a, other) && has(b, one))) return this.placed(meet([this.surfaces[one[0]].shape, this.surfaces[other[0]].shape]));
    }
    return null;
  }

  private around(c: number): readonly (readonly number[])[] {
    const { corner } = topologyOf(this.body);
    this.byCorner ??= this.on.reduce((all, s, t) => {
      for (let k = 0; k < 3; k++) {
        const at = corner[this.body.indices[t * 3 + k]];
        const have = all.get(at);
        if (have === undefined) all.set(at, [s]);
        else have.push(s);
      }
      return all;
    }, new Map<number, (readonly number[])[]>());
    return this.byCorner.get(c) ?? [];
  }
  private byCorner?: Map<number, (readonly number[])[]>;

  /** The surface of a mark that was made before a change; null when there is none, or when it can't be told which one. */
  private surface({ of, part, index, nth, ring }: Mark): number | null {
    const own = this.surfaces.flatMap((s, i) => (s.mark.of === of && s.mark.part === part ? [i] : []));
    if (part === 'low' || part === 'high') return own.length === 1 ? own[0] : null;
    const now = own.length === 0 ? undefined : this.surfaces[own[0]].mark.ring;
    // Two things with one name: neither can be meant.
    if (now === undefined || own.some((i) => this.surfaces[i].mark.ring !== now)) return null;
    const turn = turnedBy(ring!, now);
    if (turn === null) return null;
    const at = ring!.length === 0 ? NONE : (index! + turn) % ring!.length;
    return own.find((i) => this.surfaces[i].mark.index === at && this.surfaces[i].mark.nth === nth) ?? null;
  }

  private surfacesAt(t: number): readonly number[] {
    const { positions, indices } = this.body;
    const [a, b, c] = [0, 1, 2].map((k): Vec3 => {
      const i = indices[t * 3 + k] * 3;
      return [positions[i], positions[i + 1], positions[i + 2]];
    });
    const n = unit(cross(minus(b, a), minus(c, a)));
    const middle: Vec3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    return this.surfaces.flatMap(({ shape, holds }, i) => {
      const along = Math.abs(dot(n, shape.way));
      const on = shape.round
        ? along < 0.01 && [a, b, c].every((p) => Math.abs(fromAxis(p, shape) - shape.radius) <= this.near + shape.radius * 1e-4)
        : along > 0.9999 && [a, b, c].every((p) => Math.abs(dot(minus(p, shape.at), shape.way)) <= this.near);
      return on && holds(middle) ? [i] : [];
    });
  }

  private placed(place: Place | null): Place | null {
    const m = this.body.place;
    if (place === null || m === undefined) return place;
    const t = this.turned(place.at);
    const at: Vec3 = [t[0] + m[12], t[1] + m[13], t[2] + m[14]];
    return place.kind === 'point' ? { kind: 'point', at } : { ...place, at, way: this.turned(place.way) };
  }

  /** A direction of the body in the drawing's own directions. */
  private turned(d: Vec3): Vec3 {
    const m = this.body.place;
    return m === undefined ? d : [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];
  }
}

/** What a dimension measures: a distance to the right or up on the sheet, or the diameter of a circle. */
export interface Measure {
  readonly how: 'across' | 'up' | 'diameter';
  readonly from: Anchor;
  /** Not for a diameter. */
  readonly to?: Anchor;
}

/** The dimension's value now, at true size; null when it is lost, or when the two no longer stand so that they have such a distance. */
export function measured({ how, from, to }: Measure, bodies: ReadonlyMap<string, NamedBody>, facing: Facing): number | null {
  const [a, b] = [from, to].map((anchor) => (anchor === undefined ? null : (bodies.get(anchor.body)?.find(anchor) ?? null)));
  if (how === 'diameter') return a?.kind === 'circle' ? a.radius * 2 : null;
  if (a === null || b === null) return null;
  const way = how === 'across' ? facing.right : facing.up;
  const [p, q] = [a, b].map((place) => alongSheet(place, way, facing));
  return p === null || q === null ? null : Math.abs(q - p);
}

/** Where a place is in a direction of the sheet; null when it has no one place in it, as a line that runs that way. */
function alongSheet(place: Place, way: Vec3, { forward }: Facing): number | null {
  const at = dot(place.at, way);
  if (place.kind === 'line') return Math.abs(dot(place.way, way)) > SAME ? null : at;
  if (place.kind === 'plane') return Math.abs(dot(place.way, way)) < 1 - SAME * SAME ? null : at;
  if (place.kind !== 'limb') return at;
  const out = unit(cross(forward, place.way));
  return Math.abs(dot(out, way)) < 1 - SAME * SAME ? null : at + place.limb * place.radius * dot(out, way);
}

function surfacesOf({ name, ring, z0, z1 }: NamedPrism): Surface[] {
  if (name === undefined || ring.length < 6 || z1 <= z0) return [];
  const up: Vec3 = [0, 0, 1];
  const between = (z: number): boolean => z >= z0 - GRID && z <= z1 + GRID;
  const flat = (part: 'low' | 'high', z: number): Surface => ({
    mark: { of: name, part },
    shape: { round: false, at: [ring[0], ring[1], z], way: up },
    holds: ([x, y]) => inRing(ring, x, y),
  });
  const { sides, looks } = sidesOf(ring);
  return [
    flat('low', z0),
    flat('high', z1),
    ...sides.map(({ shape, index, nth, holds }): Surface => ({
      mark: { of: name, part: shape.round ? 'round' : 'side', index, nth, ring: looks },
      shape,
      holds: ([x, y, z]) => between(z) && holds(x, y),
    })),
  ];
}

interface Side {
  readonly shape: Shape;
  readonly index: number;
  readonly nth: number;
  holds(x: number, y: number): boolean;
}

/** The straight and round sides of a ring, counter-clockwise, found just as the edges of a body are. */
function sidesOf(ring: readonly number[]): { readonly sides: readonly Side[]; readonly looks: readonly number[] } {
  const n = ring.length / 2;
  let area = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) area += ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
  const corner = (i: number): number => (area < 0 ? n - 1 - (i % n) : i % n);
  // A ribbon that stands on the ring: its lower edge has the ring's own lines and arcs.
  const high = Math.sqrt(Math.abs(area)) || 1;
  const positions = Float64Array.from({ length: n * 6 }, (_, k) => {
    const i = corner(Math.floor(k / 6));
    return k % 3 === 2 ? (k % 6 === 2 ? 0 : high) : ring[i * 2 + (k % 3)];
  });
  const indices = Uint32Array.from({ length: n }, (_, i) => i).reduce<number[]>((all, i) => {
    const j = (i + 1) % n;
    all.push(i * 2, j * 2, j * 2 + 1, i * 2, j * 2 + 1, i * 2 + 1);
    return all;
  }, []);
  const ribbon = { positions, indices: Uint32Array.from(indices) };
  const { ends, edges } = topologyOf(ribbon);
  const { list, ofEdge } = featuresOf(ribbon);
  const low = new Map<number, number>();
  for (let e = 0; e < edges; e++) if (positions[ends[e * 2] * 3 + 2] === 0 && positions[ends[e * 2 + 1] * 3 + 2] === 0 && ofEdge[e] !== NONE) low.set(ends[e * 2] * n * 2 + ends[e * 2 + 1], ofEdge[e]);
  const inOrder: number[] = [];
  for (let i = 0; i < n; i++) {
    const [p, q] = [i * 2, ((i + 1) % n) * 2];
    const f = low.get(Math.min(p, q) * n * 2 + Math.max(p, q));
    if (f !== undefined && f !== inOrder.at(-1)) inOrder.push(f);
  }
  if (inOrder.length > 1 && inOrder[0] === inOrder.at(-1)) inOrder.pop();
  // Begin with a straight one, so that a round one always has one before it.
  const start = Math.max(0, inOrder.findIndex((f) => list[f].kind === 'line'));
  const looks: number[] = [];
  const sides: Side[] = [];
  let nth = 0;
  for (let k = 0; k < inOrder.length; k++) {
    const f = list[inOrder[(start + k) % inOrder.length]];
    if (f.kind === 'line') {
      // The feature may run either way; outwards is where the ring isn't.
      const long = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
      const along: Vec3 = [(f.b[0] - f.a[0]) / long, (f.b[1] - f.a[1]) / long, 0];
      const [mx, my] = [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2];
      const side = inRing(ring, mx + along[1] * long * 1e-4, my - along[0] * long * 1e-4) ? -1 : 1;
      const way: Vec3 = [along[1] * side, -along[0] * side, 0];
      looks.push(Math.atan2(way[1], way[0]));
      nth = 0;
      const [ax, ay] = f.a;
      sides.push({
        shape: { round: false, at: [ax, ay, 0], way },
        index: looks.length - 1,
        nth: 0,
        holds: (x, y) => {
          const at = (x - ax) * along[0] + (y - ay) * along[1];
          return at >= -GRID && at <= long + GRID;
        },
      });
    } else {
      const { center, radius, u, v, to } = f;
      sides.push({
        shape: { round: true, at: [center[0], center[1], 0], way: [0, 0, 1], radius },
        index: looks.length - 1,
        nth: nth++,
        holds: (x, y) => {
          const angle = Math.atan2((x - center[0]) * v[0] + (y - center[1]) * v[1], (x - center[0]) * u[0] + (y - center[1]) * u[1]);
          return (angle < -SAME ? angle + 2 * Math.PI : angle) <= to + SAME;
        },
      });
    }
  }
  return { sides, looks };
}

/**
 * How many sides further the same ring begins now. It is the same when as many sides look the same ways in the same order; one corner
 * that was moved turns two neighbours. Null when that fits nowhere, or in more ways than one: then it can't be told which side is which.
 */
function turnedBy(before: readonly number[], now: readonly number[]): number | null {
  const n = before.length;
  if (n !== now.length) return null;
  if (n === 0) return 0;
  const fits: { turn: number; changed: number }[] = [];
  for (let turn = 0; turn < n; turn++) {
    const changed = before.flatMap((look, i) => (Math.abs(Math.sin((look - now[(i + turn) % n]) / 2)) * 2 > SAME ? [i] : []));
    const neighbours = changed.length === 2 && (changed[1] - changed[0] === 1 || changed[1] - changed[0] === n - 1);
    if (changed.length < 2 || neighbours) fits.push({ turn, changed: changed.length });
  }
  const least = fits.filter(({ changed }) => changed === Math.min(...fits.map((fit) => fit.changed)));
  return least.length === 1 ? least[0].turn : null;
}

function meet(shapes: readonly Shape[]): Place | null {
  const flats = shapes.filter((s) => !s.round);
  const [round] = shapes.filter((s) => s.round);
  if (round !== undefined) {
    if (shapes.length !== 2 || flats.length !== 1 || !round.round || Math.abs(dot(flats[0].way, round.way)) < 1 - 1e-6) return null;
    const up = dot(minus(flats[0].at, round.at), round.way);
    return { kind: 'circle', at: plus(round.at, times(round.way, up)), way: round.way, radius: round.radius };
  }
  // The place that is on all the planes; of two planes the one on their line that is nearest to the first one's own place.
  for (let i = 0; i < flats.length; i++) {
    for (let j = i + 1; j < flats.length; j++) {
      const way = cross(flats[i].way, flats[j].way);
      if (length(way) < SAME) continue;
      const along = unit(way);
      const [d1, d2] = [dot(flats[i].at, flats[i].way), dot(flats[j].at, flats[j].way)];
      const on = times(plus(times(cross(flats[j].way, along), d1), times(cross(along, flats[i].way), d2)), 1 / dot(cross(flats[i].way, flats[j].way), along));
      const at = plus(on, times(along, dot(flats[i].at, along)));
      if (flats.length === 2) return { kind: 'line', at, way: along };
      const third = flats.find((s) => Math.abs(dot(s.way, along)) > SAME);
      if (third === undefined) return null;
      const point = plus(at, times(along, dot(minus(third.at, at), third.way) / dot(along, third.way)));
      return flats.every((s) => Math.abs(dot(minus(point, s.at), s.way)) < 0.01) ? { kind: 'point', at: point } : null;
    }
  }
  return null;
}

function inRing(ring: readonly number[], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if (ring[i + 1] > y !== ring[j + 1] > y && x < ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) odd = !odd;
  }
  return odd;
}

const fromAxis = (p: Vec3, { at, way }: Shape): number => {
  const d = minus(p, at);
  return length(minus(d, times(way, dot(d, way))));
};
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const times = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => times(a, 1 / (length(a) || 1));
