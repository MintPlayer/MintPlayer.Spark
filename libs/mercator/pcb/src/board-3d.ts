import { booleanOpWithPolyTree, ClipType, difference, EndType, FillRule, inflatePaths, intersect, JoinType, makePath, PolyTree64, union, type Path64, type Paths64, type PolyPath64 } from 'clipper2-ts';
import { copperOnSide, type FabBoard, type FabPad } from './fab-board';
import { SCALE } from './pours';
import { BODY_FAMILIES, bodySolids, type BodyShape, type LocalPad, type SolidRole } from './body-shapes';

// The board as plain 3D geometry (docs/mercator_pcb_PRD.md §5.10 T3). There is no WebGL and no mesh here: the items are polygons with
// heights, tubes, bodies and model placements, which the main thread turns into meshes with its own builders. Every polygon is a list of
// rings (the outer ring first, then its holes) of x, y pairs in mm, in any winding, which is what those builders take.
//
// Coordinates are in mm, right-handed, z up: the board's bottom is z = 0 and its top z = thickness; x, y are the FabBoard's (seen from
// the top). The layers stack with small offsets so nothing z-fights: copper under the mask, the mask under the silkscreen.

export type Board3DLayer = 'board' | 'copper' | 'mask' | 'silk' | 'parts';
export type Rgba3D = readonly [number, number, number, number];
/** A solid polygon with holes: the outer ring first, then its holes; x, y pairs in mm. */
export type Piece3D = readonly (readonly number[])[];

export type Item3D =
  | { readonly kind: 'slab'; readonly layer: Board3DLayer; readonly pieces: readonly Piece3D[]; readonly z0: number; readonly z1: number; readonly color: Rgba3D }
  /** Faces up on side 0 (the top) and down on side 1. */
  | { readonly kind: 'flat'; readonly layer: Board3DLayer; readonly side: number; readonly pieces: readonly Piece3D[]; readonly z: number; readonly color: Rgba3D }
  /** `designator`: the part whose lead it is; none for a plated hole. */
  | { readonly kind: 'tube'; readonly layer: Board3DLayer; readonly designator?: string; readonly x: number; readonly y: number; readonly outer: number; readonly inner: number; readonly z0: number; readonly z1: number; readonly color: Rgba3D }
  /** `model`: the key of the model that replaces this box once it is read; the box stands in while it is not (or cannot be). */
  | {
      readonly kind: 'body';
      readonly layer: 'parts';
      readonly designator: string;
      readonly pieces: readonly Piece3D[];
      readonly z0: number;
      readonly z1: number;
      readonly color: Rgba3D;
      readonly model?: string;
    }
  /** `matrix` is 16 numbers, column-major, in mm. */
  | { readonly kind: 'model'; readonly layer: 'parts'; readonly designator: string; readonly key: string; readonly matrix: readonly number[] };

export interface Part3D {
  readonly designator: string;
  /** The footprint's placement on the board: x' = a·x + c·y + e, y' = b·x + d·y + f, as [a, b, c, d, e, f]. A part on the bottom is mirrored: a negative determinant. */
  readonly placement: readonly [number, number, number, number, number, number];
  readonly side: number;
  /** The generated body's outline in the footprint's coordinates (x, y pairs): the fab outline's bounds, given by the caller. Empty: the bounds of the part's pads, shrunk by 10 %. */
  readonly outline: readonly number[];
  /** The generated body's height, mm, > 0. */
  readonly height: number;
  /** The footprint's generated body of a package family (D12, #877): built from its sizes and the part's pads, in place of the box. Absent: the box. */
  readonly shape?: BodyShape;
  /** The footprint's model, if it has one: the caller's key, and its offset (mm), rotation (degrees about x, then y, then z, counter-clockwise looking down each axis) and scale, in the footprint's coordinates with z up from the board's surface. */
  readonly model: { readonly key: string; readonly offset: readonly [number, number, number]; readonly rotation: readonly [number, number, number]; readonly scale: number } | null;
}

export interface Board3DOptions {
  readonly thickness: number;
  /** The mask's colour: green, red, blue, black, white, yellow, purple, matteBlack, matteGreen, or '#rrggbb'. */
  readonly maskColor: string;
  /** The silkscreen's: white, black, yellow, or '#rrggbb'. */
  readonly silkColor: string;
  readonly parts: readonly Part3D[];
}

export interface Board3D {
  readonly items: readonly Item3D[];
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly thickness: number;
}

const rgb = (hex: string): Rgba3D => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255, 1];

const MASKS: Readonly<Record<string, string>> = {
  green: '#0b6b2e',
  red: '#b3201d',
  blue: '#1b3f9a',
  black: '#17181a',
  white: '#e8e8e4',
  yellow: '#d9b81a',
  purple: '#5b2a86',
  matteBlack: '#2a2b2d',
  matteGreen: '#2f5d3a',
};
const SILKS: Readonly<Record<string, string>> = { white: '#f2f2ee', black: '#141414', yellow: '#e6c81c' };
export const MASK_COLORS: readonly string[] = Object.keys(MASKS);
export const SILK_COLORS: readonly string[] = Object.keys(SILKS);

const HEX = /^#[0-9a-fA-F]{6}$/;
/** A named colour or '#rrggbb'; anything else falls back to the first of the table, so a bad setting still shows a board. */
function colorOf(table: Readonly<Record<string, string>>, value: string): Rgba3D {
  if (HEX.test(value)) return rgb(value);
  return rgb(table[value] ?? table[Object.keys(table)[0]]);
}

const FINISH_COLORS: Readonly<Record<string, string>> = { enig: '#d4af37', osp: '#b87333' };
const SILVER = '#c4c6c9';
const FR4: Rgba3D = [0.62, 0.56, 0.34, 1];
const BODY_GREY: Rgba3D = [0.16, 0.16, 0.17, 1];
const LEAD_GREY: Rgba3D = [0.7, 0.7, 0.72, 1];
const SOLID_COLORS: Readonly<Record<SolidRole, Rgba3D>> = { body: BODY_GREY, lead: LEAD_GREY, dome: [0.85, 0.12, 0.1, 1] };

const COPPER: Rgba3D = [0.72, 0.45, 0.2, 1];
/** How much of the covered copper's colour is copper (followups PRD D9); the rest is the mask's colour. */
const COVERED_COPPER_SHARE = 0.7;
/** The mask's opacity over bare board, and over covered copper (lower, so the copper shows as a lighter ridge; followups PRD D9). */
export const MASK_ALPHA = 0.9;
export const MASK_ALPHA_OVER_COPPER = 0.6;

/** Covered copper is copper-toned under the mask: a blend of the mask's colour and copper (followups PRD D9, #886). */
export const coveredCopperColor = (c: Rgba3D): Rgba3D => [
  c[0] * (1 - COVERED_COPPER_SHARE) + COPPER[0] * COVERED_COPPER_SHARE,
  c[1] * (1 - COVERED_COPPER_SHARE) + COPPER[1] * COVERED_COPPER_SHARE,
  c[2] * (1 - COVERED_COPPER_SHARE) + COPPER[2] * COVERED_COPPER_SHARE,
  1,
];

/** What the eye sees of a mask colour over bare board and over covered copper: the two composites (followups PRD D9). */
export function maskedLooks(maskName: string): { readonly plain: Rgba3D; readonly overCopper: Rgba3D } {
  const m = colorOf(MASKS, maskName);
  const over = (top: Rgba3D, alpha: number, under: Rgba3D): Rgba3D => [
    top[0] * alpha + under[0] * (1 - alpha),
    top[1] * alpha + under[1] * (1 - alpha),
    top[2] * alpha + under[2] * (1 - alpha),
    1,
  ];
  return { plain: over(m, MASK_ALPHA, FR4), overCopper: over(m, MASK_ALPHA_OVER_COPPER, coveredCopperColor(m)) };
}

// The heights above the board's surface (mm), mirrored below the bottom.
const Z_COVERED = 0.024;
const Z_MASK = 0.03;
const Z_EXPOSED = 0.035;
const Z_SILK = 0.045;
const Z_BODY = 0.05;
/** Lit copper lies over everything flat on the board. */
const Z_LIT = 0.06;
const LEAD_REACH = 1.5;
const BARREL_WALL = 0.03;
const ARC = Math.round(0.005 * SCALE);

const u = (mm: number) => Math.round(mm * SCALE);

function signedArea(p: Path64): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    s += p[i].x * q.y - q.x * p[i].y;
  }
  return s / 2;
}
/** Counter-clockwise, so rings of mixed winding never cancel under the non-zero rule. */
const orient = (p: Path64): Path64 => (signedArea(p) < 0 ? (p.slice().reverse() as Path64) : p);
const ringOf = (flat: readonly number[]): Path64 => orient(makePath(flat.map(u)));

function circle(x: number, y: number, r: number): Path64 {
  // Enough sides that a facet stays small next to the circle, but a via does not cost a hundred.
  const n = Math.max(16, Math.min(96, Math.ceil(r * 40)));
  const flat: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    flat.push(u(x + Math.cos(t) * r), u(y + Math.sin(t) * r));
  }
  return makePath(flat);
}

/** The pad's copper: a circle is drawn as a fine circle; the others come as the polygon the reader gave, or are built from their size. */
function padPath(p: FabPad): Path64 {
  if (p.shape === 'circle') return circle(p.x, p.y, p.w / 2);
  if (p.polygon.length >= 6) return ringOf(p.polygon);
  const c = Math.cos((p.rotation * Math.PI) / 180);
  const s = Math.sin((p.rotation * Math.PI) / 180);
  const at = (lx: number, ly: number): [number, number] => [p.x + lx * c - ly * s, p.y + lx * s + ly * c];
  if (p.shape === 'oval') {
    const r = Math.min(p.w, p.h) / 2;
    const half = Math.abs(p.w - p.h) / 2;
    const [a, b] = p.w >= p.h ? [at(-half, 0), at(half, 0)] : [at(0, -half), at(0, half)];
    const spine = makePath([u(a[0]), u(a[1]), u(b[0]), u(b[1])]);
    if (half === 0) return circle(p.x, p.y, r);
    return inflatePaths([spine], u(r), JoinType.Round, EndType.Round, 2, ARC)[0];
  }
  return ringOf([...at(-p.w / 2, -p.h / 2), ...at(p.w / 2, -p.h / 2), ...at(p.w / 2, p.h / 2), ...at(-p.w / 2, p.h / 2)]);
}

/** A stroke (or track) with round ends and joins. A single point is a dot. */
function stroke(points: readonly number[], width: number): Paths64 {
  const flat: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    const [x, y] = [points[i], points[i + 1]];
    if (flat.length >= 2 && flat[flat.length - 2] === u(x) && flat[flat.length - 1] === u(y)) continue;
    flat.push(u(x), u(y));
  }
  if (flat.length < 4) return flat.length === 2 ? [circle(flat[0] / SCALE, flat[1] / SCALE, width / 2)] : [];
  return inflatePaths([makePath(flat)], u(width / 2), JoinType.Round, EndType.Round, 2, ARC);
}

function collect(tree: PolyTree64): Piece3D[] {
  const out: Piece3D[] = [];
  const flat = (p: Path64): number[] => p.flatMap((pt) => [pt.x / SCALE, pt.y / SCALE]);
  const walk = (node: PolyPath64) => {
    for (let i = 0; i < node.count; i++) {
      const outer = node.child(i);
      const rings: number[][] = [flat(outer.polygon as Path64)];
      for (let j = 0; j < outer.count; j++) {
        const hole = outer.child(j);
        rings.push(flat(hole.polygon as Path64));
        walk(hole); // an island inside a hole
      }
      out.push(rings);
    }
  };
  walk(tree);
  return out;
}

/** The solid polygons (with their holes) of a set of paths, as the pieces the builders take. */
function piecesOf(paths: Paths64): Piece3D[] {
  if (paths.length === 0) return [];
  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Union, paths, null, tree, FillRule.NonZero);
  return collect(tree);
}

const united = (paths: Paths64): Paths64 => (paths.length ? union(paths, [], FillRule.NonZero) : []);
const minus = (a: Paths64, b: Paths64): Paths64 => (a.length && b.length ? difference(a, b, FillRule.NonZero) : a);

/** The surface-mount copper heights mirror below the board's bottom: side 0 is up, side 1 is down. */
const zOn = (side: number, thickness: number, offset: number) => (side === 0 ? thickness + offset : -offset);

/** The pad's drill for a pad that has one. */
const drilled = (p: FabPad) => p.drill > 0;

/** A part's own pads, as points in the footprint's coordinates, for a body without an outline. */
function padPoints(pads: readonly FabPad[]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of pads) {
    if (p.polygon.length >= 6) {
      for (let i = 0; i + 1 < p.polygon.length; i += 2) out.push([p.polygon[i], p.polygon[i + 1]]);
      continue;
    }
    const turn = ((p.rotation % 180) + 180) % 180;
    const [hw, hh] = turn === 0 ? [p.w / 2, p.h / 2] : turn === 90 ? [p.h / 2, p.w / 2] : [Math.max(p.w, p.h) / 2, Math.max(p.w, p.h) / 2];
    out.push([p.x - hw, p.y - hh], [p.x + hw, p.y - hh], [p.x + hw, p.y + hh], [p.x - hw, p.y + hh]);
  }
  return out;
}

type Mat = number[]; // 4x4, row-major, while it is being built
const identity = (): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a: Mat, b: Mat): Mat {
  const r: Mat = new Array<number>(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
  return r;
}
function translation(x: number, y: number, z: number): Mat {
  const m = identity();
  m[3] = x;
  m[7] = y;
  m[11] = z;
  return m;
}
function rotation(axis: 0 | 1 | 2, degrees: number): Mat {
  const c = Math.cos((degrees * Math.PI) / 180);
  const s = Math.sin((degrees * Math.PI) / 180);
  const m = identity();
  if (axis === 0) [m[5], m[6], m[9], m[10]] = [c, -s, s, c];
  else if (axis === 1) [m[0], m[2], m[8], m[10]] = [c, s, -s, c];
  else [m[0], m[1], m[4], m[5]] = [c, -s, s, c];
  return m;
}

/** The model's matrix, column-major (§5.10 T3): the placement on the board's surface, then the model's own offset, rotation and scale. */
function modelMatrix(part: Part3D, model: NonNullable<Part3D['model']>, thickness: number): number[] {
  const [a, b, c, d, e, f] = part.placement;
  // A part on the bottom is mirrored by its placement; the z flip that goes with it turns it over instead (the determinant stays positive).
  const s = a * d - b * c >= 0 ? 1 : -1;
  const place: Mat = [a, c, 0, e, b, d, 0, f, 0, 0, s, part.side === 0 ? thickness : 0, 0, 0, 0, 1];
  const [ox, oy, oz] = model.offset;
  const own = mul(mul(mul(mul(translation(ox, oy, oz), rotation(2, model.rotation[2])), rotation(1, model.rotation[1])), rotation(0, model.rotation[0])), [
    model.scale, 0, 0, 0, 0, model.scale, 0, 0, 0, 0, model.scale, 0, 0, 0, 0, 1,
  ]);
  const m = mul(place, own);
  const out: number[] = [];
  for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) out.push(m[row * 4 + col]);
  return out;
}

/** The colour of a net that is lit in 3D. */
export const LIT_COPPER: Rgba3D = [1, 0.82, 0.1, 1];

/** The copper of some nets in one colour, over the rest of the board and in its holes: a net that is lit (docs/mercator_multi_board_PRD.md D45). */
export function litCopper(board: FabBoard, nets: ReadonlySet<string>, thickness: number, color: Rgba3D = LIT_COPPER): Item3D[] {
  if (nets.size === 0) return [];
  const own = ({ net }: { readonly net: string }): boolean => nets.has(net);
  const lit: FabBoard = { ...board, pads: board.pads.filter(own), tracks: board.tracks.filter(own), vias: board.vias.filter(own), regions: board.regions.filter(own), strokes: [], fills: [], parts: [] };
  return board3d(lit, { thickness, maskColor: '', silkColor: '', parts: [] }).items.flatMap((item): Item3D[] =>
    item.layer !== 'copper' ? [] : item.kind === 'flat' ? [{ ...item, z: zOn(item.side, thickness, Z_LIT), color }] : item.kind === 'tube' ? [{ ...item, color }] : [],
  );
}

export function board3d(board: FabBoard, options: Board3DOptions): Board3D {
  const T = options.thickness;
  const items: Item3D[] = [];
  const maskColor = colorOf(MASKS, options.maskColor);
  const silkColor = colorOf(SILKS, options.silkColor);
  const finishColor = rgb(FINISH_COLORS[board.finish] ?? SILVER);
  const lo: [number, number, number] = [Infinity, Infinity, 0];
  const hi: [number, number, number] = [-Infinity, -Infinity, T];
  const grow = (x: number, y: number, z?: number) => {
    lo[0] = Math.min(lo[0], x);
    lo[1] = Math.min(lo[1], y);
    hi[0] = Math.max(hi[0], x);
    hi[1] = Math.max(hi[1], y);
    if (z !== undefined) {
      lo[2] = Math.min(lo[2], z);
      hi[2] = Math.max(hi[2], z);
    }
  };

  // The drills: every hole in the board, plated or not.
  const drills: Paths64 = [...board.pads.filter(drilled).map((p) => circle(p.x, p.y, p.drill / 2)), ...board.vias.filter((v) => v.drill > 0).map((v) => circle(v.x, v.y, v.drill / 2))];

  // The board: the edge minus the cut-outs minus the drills.
  const edge = board.outlines.length > 0 && board.outlines[0].length >= 6 ? ringOf(board.outlines[0]) : null;
  let area: Paths64 = [];
  if (edge) {
    for (let i = 0; i + 1 < board.outlines[0].length; i += 2) grow(board.outlines[0][i], board.outlines[0][i + 1]);
    const cutOuts = united(board.outlines.slice(1).filter((o) => o.length >= 6).map(ringOf));
    area = minus(minus([edge], cutOuts), drills);
    const pieces = piecesOf(area);
    if (pieces.length) items.push({ kind: 'slab', layer: 'board', pieces, z0: 0, z1: T, color: FR4 });
  }

  // The plated holes: a barrel each.
  const barrel = (x: number, y: number, drill: number) => {
    const r = drill / 2;
    items.push({ kind: 'tube', layer: 'copper', x, y, outer: r, inner: Math.max(r - BARREL_WALL, r * 0.7), z0: 0, z1: T, color: finishColor });
  };
  for (const p of board.pads) if (drilled(p) && p.plated) barrel(p.x, p.y, p.drill);
  for (const v of board.vias) if (v.drill > 0) barrel(v.x, v.y, v.drill);

  // The two outer sides.
  const sides = [0, 1].map((side) => ({ side, layer: copperOnSide(board, side) }));
  for (const { side, layer } of sides) {
    const pads = board.pads.filter((p) => layer >= 0 && ((p.layers >> layer) & 1) === 1);
    const viaRings = board.vias.filter((v) => v.from <= layer && layer <= v.to);

    // The mask's openings: a pad's copper grown by its expansion (none: covered), and an untented via's ring.
    const openings: Paths64 = [];
    for (const p of pads) {
      if (p.maskExpansion === null) continue;
      const path = padPath(p);
      if (p.maskExpansion === 0) openings.push(path);
      else openings.push(...inflatePaths([path], u(p.maskExpansion), JoinType.Round, EndType.Polygon, 2, ARC));
    }
    for (const v of viaRings) if (!v.tented) openings.push(circle(v.x, v.y, v.diameter / 2));
    const open = united(openings);

    const copper: Paths64 = [...pads.map(padPath), ...viaRings.map((v) => circle(v.x, v.y, v.diameter / 2))];
    for (const t of board.tracks) if (t.layer === layer) copper.push(...stroke(t.points, t.width));
    for (const r of board.regions) if (r.layer === layer && r.points.length >= 6) copper.push(ringOf(r.points));
    const bare = minus(united(copper), drills);
    const exposed = open.length && bare.length ? intersect(bare, open, FillRule.NonZero) : [];
    const covered = minus(bare, open);
    const flat = (layerName: Board3DLayer, paths: Paths64, offset: number, color: Rgba3D) => {
      const pieces = piecesOf(paths);
      if (pieces.length) items.push({ kind: 'flat', layer: layerName, side, pieces, z: zOn(side, T, offset), color });
    };
    flat('copper', covered, Z_COVERED, coveredCopperColor(maskColor));
    flat('copper', exposed, Z_EXPOSED, finishColor);

    // The mask: the board's area minus the openings (the drills are already out of the area).
    // Over the covered copper the mask is more transparent, so tracks and pours read as ridges (followups PRD D9, #886).
    const masked = minus(area, open);
    const overCopper = masked.length && covered.length ? intersect(masked, covered, FillRule.NonZero) : [];
    flat('mask', overCopper.length ? minus(masked, covered) : masked, Z_MASK, [maskColor[0], maskColor[1], maskColor[2], MASK_ALPHA]);
    flat('mask', overCopper, Z_MASK, [maskColor[0], maskColor[1], maskColor[2], MASK_ALPHA_OVER_COPPER]);

    // The silkscreen, kept off the openings as the fabs do.
    const ink: Paths64 = [];
    for (const s of board.strokes) if (s.layer === 'silk' && s.side === side) ink.push(...stroke([s.x0, s.y0, s.x1, s.y1], s.width));
    for (const f of board.fills) if (f.layer === 'silk' && f.side === side && f.points.length >= 6) ink.push(ringOf(f.points));
    flat('silk', minus(united(ink), open), Z_SILK, silkColor);
  }

  // The parts.
  const dnp = new Set(board.parts.filter((p) => p.dnp).map((p) => p.designator));
  for (const part of options.parts) {
    if (dnp.has(part.designator)) continue;
    const [a, b, c, d, e, f] = part.placement;
    if (part.model) {
      items.push({ kind: 'model', layer: 'parts', designator: part.designator, key: part.model.key, matrix: modelMatrix(part, part.model, T) });
      grow(e, f);
    }
    const mine = board.pads.filter((p) => p.designator === part.designator);
    // The leads of a through-hole part: from past the far side into the body.
    const tubes = () => {
      for (const p of mine.filter(drilled)) {
        const into = part.height / 2;
        const [l0, l1] = part.side === 0 ? [-LEAD_REACH, T + Z_BODY + into] : [-Z_BODY - into, T + LEAD_REACH];
        items.push({ kind: 'tube', layer: 'parts', designator: part.designator, x: p.x, y: p.y, outer: p.drill * 0.35, inner: 0, z0: l0, z1: l1, color: LEAD_GREY });
      }
    };
    // A package family's generated body (followups PRD D12): built from its stored sizes and the footprint's own pads.
    const det0 = a * d - b * c;
    if (part.shape && !part.model && BODY_FAMILIES.includes(part.shape.family) && Math.abs(det0) > 1e-12) {
      const back = (x: number, y: number): [number, number] => [(d * (x - e) - c * (y - f)) / det0, (-b * (x - e) + a * (y - f)) / det0];
      const locals: LocalPad[] = mine.map((p) => {
        const pts = padPoints([p]).map(([x, y]) => back(x, y));
        const xs = pts.map((q) => q[0]);
        const ys = pts.map((q) => q[1]);
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, drilled: drilled(p) };
      });
      for (const solid of bodySolids(part.shape, part.height, locals)) {
        const ring: number[] = [];
        for (let i = 0; i + 1 < solid.ring.length; i += 2) {
          const [x, y] = [solid.ring[i], solid.ring[i + 1]];
          ring.push(a * x + c * y + e, b * x + d * y + f);
        }
        const [s0, s1] = part.side === 0 ? [T + Z_BODY + solid.z0, T + Z_BODY + solid.z1] : [-Z_BODY - solid.z1, -Z_BODY - solid.z0];
        items.push({ kind: 'body', layer: 'parts', designator: part.designator, pieces: [[ring]], z0: s0, z1: s1, color: SOLID_COLORS[solid.role] });
        for (let i = 0; i + 1 < ring.length; i += 2) grow(ring[i], ring[i + 1]);
        grow(ring[0], ring[1], s0);
        grow(ring[0], ring[1], s1);
      }
      tubes();
      continue;
    }
    let outline = part.outline;
    if (outline.length < 6) {
      // The pads' bounds in the footprint's coordinates (the placement undone), shrunk by 10 % about the middle.
      const det = a * d - b * c;
      if (mine.length === 0 || Math.abs(det) < 1e-12) continue;
      const local = padPoints(mine).map(([x, y]): [number, number] => [(d * (x - e) - c * (y - f)) / det, (-b * (x - e) + a * (y - f)) / det]);
      const xs = local.map((q) => q[0]);
      const ys = local.map((q) => q[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2];
      const [hw, hh] = [((x1 - x0) / 2) * 0.9, ((y1 - y0) / 2) * 0.9];
      outline = [mx - hw, my - hh, mx + hw, my - hh, mx + hw, my + hh, mx - hw, my + hh];
    }
    const placed: number[] = [];
    for (let i = 0; i + 1 < outline.length; i += 2) placed.push(a * outline[i] + c * outline[i + 1] + e, b * outline[i] + d * outline[i + 1] + f);
    const [z0, z1] = part.side === 0 ? [T + Z_BODY, T + Z_BODY + part.height] : [-Z_BODY - part.height, -Z_BODY];
    items.push({ kind: 'body', layer: 'parts', designator: part.designator, pieces: [[placed]], z0, z1, color: BODY_GREY, ...(part.model ? { model: part.model.key } : {}) });
    for (let i = 0; i + 1 < placed.length; i += 2) grow(placed[i], placed[i + 1]);
    grow(placed[0], placed[1], z0);
    grow(placed[0], placed[1], z1);
    // A model has its own leads.
    if (part.model) continue;

    tubes();
  }

  if (!Number.isFinite(lo[0])) {
    lo[0] = lo[1] = 0;
    hi[0] = hi[1] = 0;
  }
  return { items, min: lo, max: hi, thickness: T };
}
