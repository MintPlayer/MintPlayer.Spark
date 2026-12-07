import { parseLin, parsePat, writeLin, writePat, type Draft, type LinError, type LinType, type PatError, type PatFamily, type PatPattern } from '@mintplayer/mercator-cad';
import { GEOMETRY_TOLERANCE } from '@mintplayer/mercator-core';
import { lineTypePlan, patternPlan, styleItems, usableItems, type StyleDisplay, type StyleDrawingData, type StyleItemKind, type StyleSize } from './styles-library';

// `.lin` and `.pat` files and a style drawing (docs/mercator_styles_symbols_PRD.md D3, M14). Reading a file gives items:
// each line type becomes a line-style item (its dashes as lines on the segment between two hotspots) and each pattern a
// pattern item (a tile with its lines between two corner hotspots). Writing goes the other way, from the items'
// plans. The worker turns a seed into a layer with its shapes, as one command; nothing here touches records.

/** A shape of an item to make: its geometry, and the role a POINT has (a hotspot). */
export interface SeedShape {
  readonly draft: Draft;
  readonly role: 'hotspot' | 'snap' | null;
}

/** An item to add to a style drawing: its layer's name and settings, and the shapes on it. */
export interface StyleItemSeed {
  readonly name: string;
  readonly kind: StyleItemKind;
  readonly size: StyleSize;
  readonly display: StyleDisplay;
  readonly rotatable: boolean;
  readonly north: boolean;
  readonly shapes: readonly SeedShape[];
}

/** Why a definition gave no item: a line type with no length, a pattern no tile repeats, or one with too many lines. */
export type SeedRefusal = 'noLength' | 'noTile' | 'tooLarge';

/** The most shapes one imported pattern's tile holds: a pattern of fine lines over a large tile is not an item. */
export const MAX_TILE_SHAPES = 4000;

const hotspot = (x: number, y: number): SeedShape => ({ draft: { kind: 'point', at: [x, y] }, role: 'hotspot' });

/**
 * A line type as a line-style item, in the file's units (size `world`, as printed): a dash is a line on the segment from
 * the first hotspot, a gap moves on, a dot is a POINT; the second hotspot ends the period. A text or shape element has no
 * place on the segment and is counted in `dropped` (S2: the library's line styles carry their complex part as a block).
 */
export function lineStyleSeed(type: LinType): { seed: StyleItemSeed } | { refused: SeedRefusal } {
  const shapes: SeedShape[] = [];
  let x = 0;
  for (const element of type.elements) {
    if (element.kind !== 'dash') continue;
    if (element.length > 0) {
      shapes.push({ draft: { kind: 'line', from: [x, 0], to: [x + element.length, 0] }, role: null });
      x += element.length;
    } else if (element.length < 0) {
      x -= element.length;
    } else {
      shapes.push({ draft: { kind: 'point', at: [x, 0] }, role: null });
    }
  }
  if (!(x > GEOMETRY_TOLERANCE)) return { refused: 'noLength' };
  return { seed: { name: type.name, kind: 'lineStyle', size: 'world', display: 'printed', rotatable: false, north: false, shapes: [hotspot(0, 0), hotspot(x, 0), ...shapes] } };
}

/** The complex elements of a line type, which the item leaves out. */
export const droppedElements = (type: LinType): number => type.elements.filter((element) => element.kind !== 'dash').length;

const EPS = 1e-9;
const near = (value: number): boolean => Math.abs(value - Math.round(value)) < 1e-6;

interface Frame {
  readonly family: PatFamily;
  readonly u: readonly [number, number];
  readonly v: readonly [number, number];
  readonly period: number;
}

const frameOf = (family: PatFamily): Frame => {
  const angle = (family.angle * Math.PI) / 180;
  const u = [Math.cos(angle), Math.sin(angle)] as const;
  return { family, u, v: [-u[1], u[0]], period: family.dashes.reduce((sum, dash) => sum + Math.abs(dash), 0) };
};

/** Whether the translation (tx, ty) maps the family's lines onto themselves: the tile repeats the family. */
function repeats(frame: Frame, tx: number, ty: number): boolean {
  const { family, u, v, period } = frame;
  const j = (tx * v[0] + ty * v[1]) / family.dy;
  if (!near(j)) return false;
  if (period <= EPS) return true;
  return near((tx * u[0] + ty * u[1] - Math.round(j) * family.dx) / period);
}

/** The smallest length along an axis that every family repeats at (`axis` 0 is x, 1 is y), or null within 24 steps. */
function tileSide(frames: readonly Frame[], axis: 0 | 1): number | null {
  const candidates = new Set<number>();
  for (const { family, u, v, period } of frames) {
    const across = Math.abs(v[axis]);
    const along = Math.abs(u[axis]);
    for (let n = 1; n <= 24; n++) {
      if (across > EPS) candidates.add(Math.round(((n * Math.abs(family.dy)) / across) * 1e9) / 1e9);
      if (along > EPS && period > EPS) candidates.add(Math.round(((n * period) / along) * 1e9) / 1e9);
    }
  }
  for (const side of [...candidates].sort((a, b) => a - b)) {
    if (side > EPS && frames.every((frame) => (axis === 0 ? repeats(frame, side, 0) : repeats(frame, 0, side)))) return side;
  }
  return null;
}

/** The part of the segment a-b inside the rectangle [0,w] x [0,h] (Liang-Barsky), or null. */
function clipped(a: readonly [number, number], b: readonly [number, number], w: number, h: number): [[number, number], [number, number]] | null {
  const d = [b[0] - a[0], b[1] - a[1]];
  let lo = 0;
  let hi = 1;
  const edges: [number, number][] = [
    [-d[0], a[0]],
    [d[0], w - a[0]],
    [-d[1], a[1]],
    [d[1], h - a[1]],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) < EPS) {
      if (q < -EPS) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) lo = Math.max(lo, r);
    else hi = Math.min(hi, r);
  }
  if (hi - lo < 1e-9 && (Math.abs(d[0]) > EPS || Math.abs(d[1]) > EPS)) return null;
  return [
    [a[0] + lo * d[0], a[1] + lo * d[1]],
    [a[0] + hi * d[0], a[1] + hi * d[1]],
  ];
}

/**
 * A pattern as a pattern item: a tile (the smallest rectangle every family repeats at, from its corner at the origin) with
 * its lines drawn in it, and a hotspot on two opposite corners. Dashes are drawn as dashes, a dot as a POINT.
 */
export function patternSeed(pattern: PatPattern): { seed: StyleItemSeed } | { refused: SeedRefusal } {
  if (pattern.families.some((family) => !(Math.abs(family.dy) > EPS))) return { refused: 'noTile' };
  const frames = pattern.families.map(frameOf);
  const w = tileSide(frames, 0);
  const h = tileSide(frames, 1);
  if (w === null || h === null) return { refused: 'noTile' };
  const shapes: SeedShape[] = [];
  for (const { family, u, v, period } of frames) {
    const corners: [number, number][] = [[0, 0], [w, 0], [0, h], [w, h]];
    const across = corners.map(([x, y]) => x * v[0] + y * v[1]);
    const base = family.x * v[0] + family.y * v[1];
    const first = [(Math.min(...across) - base) / family.dy, (Math.max(...across) - base) / family.dy];
    for (let j = Math.ceil(Math.min(...first) - 1e-9); j <= Math.floor(Math.max(...first) + 1e-9); j++) {
      const p: [number, number] = [family.x + j * (family.dx * u[0] + family.dy * v[0]), family.y + j * (family.dx * u[1] + family.dy * v[1])];
      const along = corners.map(([x, y]) => (x - p[0]) * u[0] + (y - p[1]) * u[1]);
      const [tMin, tMax] = [Math.min(...along), Math.max(...along)];
      const at = (t: number): [number, number] => [p[0] + t * u[0], p[1] + t * u[1]];
      const dashes: [number, number][] = [];
      const dots: number[] = [];
      if (period <= EPS) {
        dashes.push([tMin, tMax]);
      } else {
        for (let k = Math.floor(tMin / period) - 1; k <= Math.ceil(tMax / period); k++) {
          let t = k * period;
          for (const length of family.dashes) {
            if (length > 0) dashes.push([t, t + length]);
            else if (length === 0) dots.push(t);
            t += Math.abs(length);
          }
        }
      }
      for (const [s, e] of dashes) {
        const part = clipped(at(s), at(e), w, h);
        if (part !== null) shapes.push({ draft: { kind: 'line', from: part[0], to: part[1] }, role: null });
      }
      for (const t of dots) {
        const point = at(t);
        if (point[0] >= -EPS && point[0] <= w + EPS && point[1] >= -EPS && point[1] <= h + EPS) shapes.push({ draft: { kind: 'point', at: point }, role: null });
      }
      if (shapes.length > MAX_TILE_SHAPES) return { refused: 'tooLarge' };
    }
  }
  return { seed: { name: pattern.name, kind: 'pattern', size: 'world', display: 'printed', rotatable: false, north: false, shapes: [hotspot(0, 0), hotspot(w, h), ...shapes] } };
}

/** What a file gave: the items to add, the errors of the definitions it could not read, and the ones it read but left out. */
export interface StyleFileImport {
  readonly seeds: StyleItemSeed[];
  readonly errors: readonly (LinError | PatError)[];
  readonly refused: readonly { readonly name: string; readonly reason: SeedRefusal }[];
  /** Complex elements (text and shapes) of line types, which an item does not hold. */
  readonly dropped: number;
}

/** The items of a `.lin` or `.pat` file's text (M14). */
export function importStyleFile(text: string, format: 'lin' | 'pat'): StyleFileImport {
  const seeds: StyleItemSeed[] = [];
  const refused: { name: string; reason: SeedRefusal }[] = [];
  let dropped = 0;
  if (format === 'lin') {
    const { types, errors } = parseLin(text);
    for (const type of types) {
      const made = lineStyleSeed(type);
      if ('seed' in made) {
        seeds.push(made.seed);
        dropped += droppedElements(type);
      } else refused.push({ name: type.name, reason: made.refused });
    }
    return { seeds, errors, refused, dropped };
  }
  const { patterns, errors } = parsePat(text);
  for (const pattern of patterns) {
    const made = patternSeed(pattern);
    if ('seed' in made) seeds.push(made.seed);
    else refused.push({ name: pattern.name, reason: made.refused });
  }
  return { seeds, errors, refused, dropped };
}

/** The `.lin` text of a style drawing's valid line-style items (item units, whatever their size kind), and how many it has. */
export function exportLin(drawing: StyleDrawingData): { text: string; count: number } {
  const types: LinType[] = [];
  for (const item of usableItems(styleItems(drawing)).filter((i) => i.kind === 'lineStyle')) {
    // The scale 1000 keeps a print-size item in millimetres: elements are x scale / 1000.
    const plan = lineTypePlan(item, drawing, 1000, item.name);
    types.push({ name: item.name, description: item.group, elements: plan.elements.map((length) => ({ kind: 'dash' as const, length })) });
  }
  return { text: writeLin(types), count: types.length };
}

/** The `.pat` text of a style drawing's valid pattern items (item units), and how many it has. */
export function exportPat(drawing: StyleDrawingData): { text: string; count: number } {
  const patterns: PatPattern[] = [];
  for (const item of usableItems(styleItems(drawing)).filter((i) => i.kind === 'pattern')) {
    const plan = patternPlan(item, drawing, 1000, item.name);
    const families: PatFamily[] = plan.families.map((f) => ({
      angle: (f.angle * 180) / Math.PI,
      x: f.origin[0],
      y: f.origin[1],
      dx: f.offset[0],
      dy: f.offset[1],
      dashes: f.dashes,
    }));
    if (families.length > 0) patterns.push({ name: item.name, description: item.group, families });
  }
  return { text: writePat(patterns), count: patterns.length };
}
