import earcut from 'earcut';
import { MeshBuilder, type MeshData } from './mesh';

// A solid from upright prisms that are added and cut, one after another (docs/mercator_multi_board_PRD.md D20, D25, S7): a case, its lid, a
// spacer. The result is closed: every edge has exactly two faces, which a slicer and a print service ask for.
//
// It is closed by how it is built and not by a repair afterwards. All polygons are laid over each other once, on a whole-number grid, and
// divided where they cross, so the plane falls apart in faces that share their edges and corners. The heights divide the space above
// each face in cells, and each cell is in the solid or not. The surface is what lies between a cell that is in and one that isn't:
// whatever the answer for a cell, its neighbour has the same edge.

/** A polygon (x, y pairs in mm, in any winding) from z0 up to z1. What comes later wins: `cut` takes it out of what is there so far. */
export interface Prism {
  readonly ring: readonly number[];
  readonly z0: number;
  readonly z1: number;
  readonly cut?: boolean;
  /** What it is, never given to another thing: how a dimension on a view recognises its faces after a change. The solid is the same without. */
  readonly name?: string;
}

/** The grid: a ten-thousandth of a millimetre. A product of two lengths of a metre still fits a JavaScript number exactly. */
const GRID = 1e4;
const onGrid = (mm: number): number => Math.round(mm * GRID);

interface Step {
  readonly ring: readonly number[];
  readonly z0: number;
  readonly z1: number;
  readonly cut: boolean;
  readonly box: readonly [number, number, number, number];
}

/** A prism on the grid, without its doubled points; null when nothing is left of it. */
function stepOf({ ring, z0, z1, cut }: Prism): Step | null {
  const points: number[] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const [x, y] = [onGrid(ring[i]), onGrid(ring[i + 1])];
    if (points.length === 0 || points[points.length - 2] !== x || points[points.length - 1] !== y) points.push(x, y);
  }
  if (points.length >= 4 && points[0] === points[points.length - 2] && points[1] === points[points.length - 1]) points.length -= 2;
  const [low, high] = [onGrid(Math.min(z0, z1)), onGrid(Math.max(z0, z1))];
  if (points.length < 6 || low === high) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 2) {
    x0 = Math.min(x0, points[i]);
    x1 = Math.max(x1, points[i]);
    y0 = Math.min(y0, points[i + 1]);
    y1 = Math.max(y1, points[i + 1]);
  }
  return { ring: points, z0: low, z1: high, cut: cut === true, box: [x0, y0, x1, y1] };
}

/** The polygons laid over each other: corners, and the edges between them that cross nowhere and have no corner on them. */
class Plan {
  readonly xs: number[] = [];
  readonly ys: number[] = [];
  private readonly at = new Map<string, number>();
  edges: [number, number][] = [];

  corner(x: number, y: number): number {
    const key = `${x},${y}`;
    let id = this.at.get(key);
    if (id === undefined) {
      id = this.xs.length;
      this.at.set(key, id);
      this.xs.push(x);
      this.ys.push(y);
    }
    return id;
  }

  side(a: number, b: number, c: number): number {
    return (this.xs[b] - this.xs[a]) * (this.ys[c] - this.ys[a]) - (this.ys[b] - this.ys[a]) * (this.xs[c] - this.xs[a]);
  }

  /** Whether a corner is on an edge between its ends: within one step of the grid, as a crossing that was rounded may lie a little beside it. */
  private isOn(a: number, b: number, c: number): boolean {
    if (c === a || c === b) return false;
    const [dx, dy] = [this.xs[b] - this.xs[a], this.ys[b] - this.ys[a]];
    const along = (this.xs[c] - this.xs[a]) * dx + (this.ys[c] - this.ys[a]) * dy;
    const length = dx * dx + dy * dy;
    if (along <= 0 || along >= length) return false;
    const off = this.side(a, b, c);
    return off * off < length;
  }

  private unique(edges: readonly [number, number][]): [number, number][] {
    const seen = new Map<string, [number, number]>();
    for (const [a, b] of edges) if (a !== b) seen.set(a < b ? `${a},${b}` : `${b},${a}`, a < b ? [a, b] : [b, a]);
    return [...seen.values()];
  }

  /** Divides the edges where they cross or touch, until none does. Rounding a crossing bends its edges a little, so it can take a few rounds. */
  divide(): void {
    this.edges = this.unique(this.edges);
    for (let round = 0; round < 50; round++) {
      const cuts = new Map<number, Set<number>>();
      const cut = (edge: number, corner: number): void => {
        const corners = cuts.get(edge);
        if (corners === undefined) cuts.set(edge, new Set([corner]));
        else corners.add(corner);
      };
      const low = (edge: number): number => Math.min(this.xs[this.edges[edge][0]], this.xs[this.edges[edge][1]]);
      const high = (edge: number): number => Math.max(this.xs[this.edges[edge][0]], this.xs[this.edges[edge][1]]);
      const order = this.edges.map((_, at) => at).sort((a, b) => low(a) - low(b));
      for (let i = 0; i < order.length; i++) {
        const [a, b] = this.edges[order[i]];
        const reach = high(order[i]) + 1;
        const [y0, y1] = [Math.min(this.ys[a], this.ys[b]) - 1, Math.max(this.ys[a], this.ys[b]) + 1];
        for (let j = i + 1; j < order.length && low(order[j]) <= reach; j++) {
          const [c, d] = this.edges[order[j]];
          if (Math.max(this.ys[c], this.ys[d]) < y0 || Math.min(this.ys[c], this.ys[d]) > y1) continue;
          let touched = false;
          for (const [edge, from, to, corner] of [[i, a, b, c], [i, a, b, d], [j, c, d, a], [j, c, d, b]]) {
            if (!this.isOn(from, to, corner)) continue;
            cut(order[edge], corner);
            touched = true;
          }
          if (touched || a === c || a === d || b === c || b === d) continue;
          const [sc, sd, sa, sb] = [this.side(a, b, c), this.side(a, b, d), this.side(c, d, a), this.side(c, d, b)];
          if (sc > 0 === sd > 0 || sa > 0 === sb > 0) continue;
          const t = sa / (sa - sb);
          const corner = this.corner(Math.round(this.xs[a] + (this.xs[b] - this.xs[a]) * t), Math.round(this.ys[a] + (this.ys[b] - this.ys[a]) * t));
          cut(order[i], corner);
          cut(order[j], corner);
        }
      }
      if (cuts.size === 0) return;
      const divided: [number, number][] = [];
      this.edges.forEach(([a, b], at) => {
        const corners = [...(cuts.get(at) ?? [])].filter((corner) => corner !== a && corner !== b);
        const [dx, dy] = [this.xs[b] - this.xs[a], this.ys[b] - this.ys[a]];
        const along = (corner: number): number => (this.xs[corner] - this.xs[a]) * dx + (this.ys[corner] - this.ys[a]) * dy;
        const chain = [a, ...corners.sort((p, q) => along(p) - along(q)), b];
        for (let i = 0; i + 1 < chain.length; i++) divided.push([chain[i], chain[i + 1]]);
      });
      this.edges = this.unique(divided);
    }
    throw new Error('The outlines of a solid cross in a way that can not be divided.');
  }
}

/** The faces of a plan: for each half edge (2·edge, from its first corner; 2·edge + 1, back) the face to its left, -1 for the outside; and each face's triangles. */
interface Faces {
  readonly edges: readonly (readonly [number, number])[];
  readonly left: Int32Array;
  readonly triangles: readonly (readonly number[])[];
}

/** Half a turn and quarter of the direction of an edge, so two directions compare without an angle. */
const half = (dx: number, dy: number): number => (dy > 0 || (dy === 0 && dx > 0) ? 0 : 1);

function facesOf(plan: Plan): Faces {
  const { xs, ys } = plan;
  let edges = plan.edges;
  for (;;) {
    const from = (h: number): number => edges[h >> 1][h & 1];
    const to = (h: number): number => edges[h >> 1][1 - (h & 1)];
    const around = new Map<number, number[]>();
    for (let h = 0; h < edges.length * 2; h++) {
      const out = around.get(from(h));
      if (out === undefined) around.set(from(h), [h]);
      else out.push(h);
    }
    // The next edge of the face to the left: at the end of this one, the first clockwise from the way back.
    const next = new Int32Array(edges.length * 2);
    for (const [corner, out] of around) {
      const way = (h: number): [number, number] => [xs[to(h)] - xs[corner], ys[to(h)] - ys[corner]];
      out.sort((g, h) => {
        const [[ax, ay], [bx, by]] = [way(g), way(h)];
        return half(ax, ay) - half(bx, by) || bx * ay - ax * by;
      });
      out.forEach((h, at) => (next[h ^ 1] = out[(at + out.length - 1) % out.length]));
    }
    const cycle = new Int32Array(edges.length * 2).fill(-1);
    const cycles: number[][] = [];
    for (let h = 0; h < next.length; h++) {
      if (cycle[h] !== -1) continue;
      const round: number[] = [];
      for (let g = h; cycle[g] === -1; g = next[g]) {
        cycle[g] = cycles.length;
        round.push(g);
      }
      cycles.push(round);
    }
    // An edge with one face on both its sides bounds nothing: two outlines that fell together by rounding leave such a thread.
    const threads = edges.filter((_, at) => cycle[2 * at] === cycle[2 * at + 1]);
    if (threads.length > 0) {
      const gone = new Set(threads);
      edges = edges.filter((edge) => !gone.has(edge));
      continue;
    }

    const ring = (round: readonly number[]): number[] => round.map(from);
    const areaOf = (round: readonly number[]): number => round.reduce((sum, h) => sum + xs[from(h)] * ys[to(h)] - xs[to(h)] * ys[from(h)], 0) / 2;
    const areas = cycles.map(areaOf);
    const part = partsOf(edges, xs.length);
    const partOf = (round: readonly number[]): number => part[from(round[0])];
    const boundaries = cycles.flatMap((round, at) => (areas[at] > 0 ? [at] : []));
    const boxes = new Map(boundaries.map((at) => [at, boxAround(ring(cycles[at]), xs, ys)]));
    const faceOfCycle = new Int32Array(cycles.length).fill(-1);
    boundaries.forEach((at, face) => (faceOfCycle[at] = face));
    const holes: number[][] = boundaries.map(() => []);
    cycles.forEach((round, at) => {
      if (areas[at] > 0) return;
      // The outside of a group of outlines that touch: it is a hole in the smallest face of another group that has it.
      const corner = from(round[0]);
      let best = -1;
      for (const other of boundaries) {
        if (partOf(cycles[other]) === partOf(round) || (best !== -1 && areas[other] >= areas[best])) continue;
        const [x0, y0, x1, y1] = boxes.get(other)!;
        if (xs[corner] < x0 || xs[corner] > x1 || ys[corner] < y0 || ys[corner] > y1) continue;
        if (inside(ring(cycles[other]), xs, ys, xs[corner], ys[corner])) best = other;
      }
      if (best === -1) return;
      faceOfCycle[at] = faceOfCycle[best];
      holes[faceOfCycle[best]].push(at);
    });
    return {
      edges,
      left: cycle.map((at) => faceOfCycle[at]),
      triangles: boundaries.map((at, face) => fill(plan, [ring(cycles[at]), ...holes[face].map((hole) => ring(cycles[hole]))])),
    };
  }
}

/** For each corner, which group of edges that hang together it is in. */
function partsOf(edges: readonly (readonly [number, number])[], corners: number): Int32Array {
  const parent = Int32Array.from({ length: corners }, (_, at) => at);
  const root = (at: number): number => {
    while (parent[at] !== at) at = parent[at] = parent[parent[at]];
    return at;
  };
  for (const [a, b] of edges) parent[root(a)] = root(b);
  return parent.map((_, at) => root(at));
}

function boxAround(ring: readonly number[], xs: readonly number[], ys: readonly number[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const corner of ring) {
    x0 = Math.min(x0, xs[corner]);
    x1 = Math.max(x1, xs[corner]);
    y0 = Math.min(y0, ys[corner]);
    y1 = Math.max(y1, ys[corner]);
  }
  return [x0, y0, x1, y1];
}

function inside(ring: readonly number[], xs: readonly number[], ys: readonly number[], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay, bx, by] = [xs[ring[i]], ys[ring[i]], xs[ring[j]], ys[ring[j]]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
}

/**
 * A face as triangles of its corners, each counter-clockwise. Earcut leaves out a corner that lies on a straight piece of the outline. The wall
 * beside the face does have that corner, so a triangle with one on its side is divided there.
 */
function fill(plan: Plan, rings: readonly (readonly number[])[]): number[] {
  const corners = rings.flat();
  const starts = rings.slice(0, -1).reduce<number[]>((all, ring) => [...all, (all[all.length - 1] ?? 0) + ring.length], []);
  const found = earcut(corners.flatMap((corner) => [plan.xs[corner], plan.ys[corner]]), starts.length > 0 ? starts : null, 2);
  const straight = [...new Set(corners)];
  const between = (a: number, b: number): number[] => {
    const [dx, dy] = [plan.xs[b] - plan.xs[a], plan.ys[b] - plan.ys[a]];
    const along = (c: number): number => (plan.xs[c] - plan.xs[a]) * dx + (plan.ys[c] - plan.ys[a]) * dy;
    return straight.filter((c) => c !== a && c !== b && plan.side(a, b, c) === 0 && along(c) > 0 && along(c) < dx * dx + dy * dy).sort((p, q) => along(p) - along(q));
  };
  const triangles: number[] = [];
  /** The triangle a, b, c with the corners on each of its sides, from its first end to its second. */
  const add = (a: number, b: number, c: number, ab: readonly number[], bc: readonly number[], ca: readonly number[]): void => {
    if (ab.length > 0) {
      const [p, ...rest] = ab;
      add(a, p, c, [], [], ca);
      add(p, b, c, rest, bc, []);
    } else if (bc.length > 0) add(b, c, a, bc, ca, []);
    else if (ca.length > 0) add(c, a, b, ca, [], bc);
    else triangles.push(a, b, c);
  };
  for (let i = 0; i + 2 < found.length; i += 3) {
    let [a, b, c] = [corners[found[i]], corners[found[i + 1]], corners[found[i + 2]]];
    const turn = plan.side(a, b, c);
    if (turn === 0) continue;
    if (turn < 0) [b, c] = [c, b];
    add(a, b, c, between(a, b), between(b, c), between(c, a));
  }
  return triangles;
}

/** The solid that the prisms leave, in their order. Empty when nothing is left. */
export function prismSolid(prisms: readonly Prism[]): MeshData {
  const builder = new MeshBuilder();
  const steps = prisms.flatMap((prism) => stepOf(prism) ?? []);
  if (!steps.some(({ cut }) => !cut)) return builder.build();
  const plan = new Plan();
  for (const { ring } of steps) {
    const corners = Array.from({ length: ring.length / 2 }, (_, i) => plan.corner(ring[2 * i], ring[2 * i + 1]));
    corners.forEach((corner, i) => plan.edges.push([corner, corners[(i + 1) % corners.length]]));
  }
  plan.divide();
  const { xs, ys } = plan;
  const { edges, left, triangles } = facesOf(plan);
  const levels = [...new Set(steps.flatMap(({ z0, z1 }) => [z0, z1]))].sort((a, b) => a - b);

  // Which cells are in: for each face the layers between two levels.
  const layers = levels.length - 1;
  const solid = triangles.map((corners) => {
    const cells = new Uint8Array(layers);
    if (corners.length === 0) return cells;
    const [a, b, c] = largest(plan, corners);
    const [x, y] = [(xs[a] + xs[b] + xs[c]) / 3, (ys[a] + ys[b] + ys[c]) / 3];
    for (const step of steps) {
      if (x < step.box[0] || x > step.box[2] || y < step.box[1] || y > step.box[3] || !holds(step.ring, x, y)) continue;
      for (let k = 0; k < layers; k++) if (step.z0 <= levels[k] && levels[k + 1] <= step.z1) cells[k] = step.cut ? 0 : 1;
    }
    return cells;
  });
  const isIn = (face: number, layer: number): boolean => face !== -1 && layer >= 0 && layer < layers && solid[face][layer] === 1;

  // The levels a corner needs: those where something round it begins or ends. A wall that goes on there needs no edge.
  const needed = new Set<number>();
  const need = (corner: number, level: number): number => corner * levels.length + level;
  edges.forEach(([a, b], at) => {
    for (const face of [left[2 * at], left[2 * at + 1]]) {
      for (let k = 0; k < levels.length; k++) if (isIn(face, k - 1) !== isIn(face, k)) needed.add(need(a, k)).add(need(b, k));
    }
  });

  const mm = (value: number): number => value / GRID;
  triangles.forEach((corners, face) => {
    for (let k = 0; k < levels.length; k++) {
      const [below, above] = [isIn(face, k - 1), isIn(face, k)];
      if (below === above) continue;
      const ids = new Map<number, number>();
      const vertex = (corner: number): number => {
        let id = ids.get(corner);
        if (id === undefined) ids.set(corner, (id = builder.vertex(mm(xs[corner]), mm(ys[corner]), mm(levels[k]), 0, 0, below ? 1 : -1)));
        return id;
      };
      for (let i = 0; i < corners.length; i += 3) {
        const [a, b, c] = [vertex(corners[i]), vertex(corners[i + 1]), vertex(corners[i + 2])];
        if (below) builder.triangle(a, b, c);
        else builder.triangle(a, c, b);
      }
    }
  });

  edges.forEach((edge, at) => {
    for (let k = 0; k < layers; ) {
      const [inLeft, inRight] = [isIn(left[2 * at], k), isIn(left[2 * at + 1], k)];
      let end = k + 1;
      while (end < layers && isIn(left[2 * at], end) === inLeft && isIn(left[2 * at + 1], end) === inRight) end++;
      if (inLeft !== inRight) {
        // The solid to the left of the way from a to b: the wall faces right.
        const [a, b] = inLeft ? edge : [edge[1], edge[0]];
        const [dx, dy] = [xs[b] - xs[a], ys[b] - ys[a]];
        const length = Math.hypot(dx, dy);
        const heights = (corner: number): number[] => Array.from({ length: end - k + 1 }, (_, i) => k + i).filter((level) => level === k || level === end || needed.has(need(corner, level)));
        const post = (corner: number): number[] => heights(corner).map((level) => builder.vertex(mm(xs[corner]), mm(ys[corner]), mm(levels[level]), dy / length, -dx / length, 0));
        const [as, bs] = [post(a), post(b)];
        const [ha, hb] = [heights(a), heights(b)];
        let [i, j] = [0, 0];
        while (i + 1 < as.length || j + 1 < bs.length) {
          if (j + 1 < bs.length && (i + 1 === as.length || hb[j + 1] <= ha[i + 1])) {
            builder.triangle(as[i], bs[j], bs[j + 1]);
            j++;
          } else {
            builder.triangle(as[i], bs[j], as[i + 1]);
            i++;
          }
        }
      }
      k = end;
    }
  });
  return builder.build();
}

/** The largest of a face's triangles: its middle is the surest point in the face. */
function largest(plan: Plan, corners: readonly number[]): [number, number, number] {
  let best: [number, number, number] = [corners[0], corners[1], corners[2]];
  for (let i = 3; i < corners.length; i += 3) if (plan.side(corners[i], corners[i + 1], corners[i + 2]) > plan.side(...best)) best = [corners[i], corners[i + 1], corners[i + 2]];
  return best;
}

function holds(ring: readonly number[], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if (ring[i + 1] > y !== ring[j + 1] > y && x < ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) odd = !odd;
  }
  return odd;
}

/** What keeps a mesh from being one closed surface. */
export interface MeshDefects {
  /** Edges with a face on one side only: holes in the surface. */
  readonly open: number;
  /** Edges where more than two faces meet: two solids that touch along a line. */
  readonly crowded: number;
}

/** The edges of a mesh that don't have exactly two faces, each the other way round. Corners at one place count as one. */
export function meshDefects({ positions, indices }: MeshData): MeshDefects {
  const corners = new Map<string, number>();
  const corner = (index: number): number => {
    const key = `${positions[3 * index]},${positions[3 * index + 1]},${positions[3 * index + 2]}`;
    let id = corners.get(key);
    if (id === undefined) corners.set(key, (id = corners.size));
    return id;
  };
  const faces = new Map<string, [number, number]>();
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const [a, b, c] = [corner(indices[i]), corner(indices[i + 1]), corner(indices[i + 2])];
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const key = from < to ? `${from},${to}` : `${to},${from}`;
      const count = faces.get(key) ?? [0, 0];
      count[from < to ? 0 : 1]++;
      faces.set(key, count);
    }
  }
  let [open, crowded] = [0, 0];
  for (const [there, back] of faces.values()) {
    if (there !== back) open++;
    else if (there > 1) crowded++;
  }
  return { open, crowded };
}

/** The volume a closed mesh holds, in cubic millimetres: negative when its faces look inwards. */
export function meshVolume({ positions, indices }: MeshData): number {
  let sum = 0;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const [a, b, c] = [3 * indices[i], 3 * indices[i + 1], 3 * indices[i + 2]];
    sum +=
      positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) +
      positions[a + 1] * (positions[b + 2] * positions[c] - positions[b] * positions[c + 2]) +
      positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
  }
  return sum / 6;
}
