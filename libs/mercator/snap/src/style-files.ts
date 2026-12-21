import { parseLin, parsePat, transformDraft, translation, writeLin, writePat, type Draft, type LinError, type LinType, type PatError, type PatFamily, type PatPattern } from '@mintplayer/mercator-cad';
import { GEOMETRY_TOLERANCE } from '@mintplayer/mercator-core';
import { lineTypePlan, patternPlan, styleItems, usableItems, type StyleDisplay, type StyleDrawingData, type StyleItemKind, type StyleSize } from './styles-library';

// `.lin` and `.pat` files and a style drawing (docs/mercator_styles_symbols_PRD.md D3, M14). Reading a file gives items:
// each line type becomes a line-style item (its dashes as lines on the segment between two hotspots) and each pattern a
// pattern item (a tile with its lines between two corner hotspots). Writing goes the other way, from the items'
// plans. The worker turns a seed into a layer with its shapes, as one command; nothing here touches records.

/**
 * A filled area of an imported symbol (Pythagoras' fills, S11): its rings, the first the outer one, each corner with the
 * bulge of the side that leaves it when that is an arc. It becomes a solid HATCH, which a `Draft` cannot describe.
 */
export interface SeedFill {
  readonly kind: 'fill';
  readonly rings: readonly (readonly (readonly [number, number, number?])[])[];
}

/** Where a text lies: the point `across` (0 left, 1 centre, 2 right) and `down` (0 bottom, 1 middle, 2 top) name, and its angle. */
export interface TextPlace {
  readonly at: readonly [number, number];
  readonly height: number;
  /** In radians. */
  readonly angle: number;
  readonly across: number;
  readonly down: number;
}

/** A text of an imported symbol (docs/mercator_pythagoras_PRD.md F18). It becomes an MTEXT. */
export interface SeedText extends TextPlace {
  readonly kind: 'text';
  readonly text: string;
}

/** What a `Draft` describes, or one of the two it cannot. */
export type SeedDraft = Draft | SeedFill | SeedText;

/** How wide a letter is taken to be, and how far apart two lines of a text are, in heights of the text. */
const LETTER_WIDTH = 0.7;
const LINE_SPACING = 5 / 3;

/** The four corners of the box a text takes, its width by the number of its letters: nothing here measures a font. */
export function textCorners(lines: readonly string[], { at, height, angle, across, down }: TextPlace): (readonly [number, number])[] {
  const width = Math.max(1, ...lines.map((line) => line.length)) * height * LETTER_WIDTH;
  const tall = height * (1 + (Math.max(1, lines.length) - 1) * LINE_SPACING);
  const [x, y] = [(-across * width) / 2, (-down * tall) / 2];
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [[x, y], [x + width, y], [x + width, y + tall], [x, y + tall]].map(([u, v]) => [at[0] + u * cos - v * sin, at[1] + u * sin + v * cos] as const);
}

/**
 * A shape of an item to make: its geometry, the role a POINT has (a hotspot), and its own colour as 0xRRGGBB. Without a
 * colour the shape takes its layer's, which a symbol's block turns into the INSERT's (ByBlock).
 */
export interface SeedShape {
  readonly draft: SeedDraft;
  readonly role: 'hotspot' | 'snap' | null;
  readonly color?: number;
  /** Its own line weight, in hundredths of a millimetre (one of AutoCAD's); without one it takes its layer's, then the INSERT's. */
  readonly weight?: number;
}

/** An item to add to a style drawing: its layer's name and settings, and the shapes on it. */
export interface StyleItemSeed {
  readonly name: string;
  /** The group the file files it under (a Pythagoras library's), or none: a `.lin` or `.pat` has no groups. */
  readonly group?: string;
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

/** A box: min x, min y, max x, max y. */
export type SeedBox = readonly [number, number, number, number];

/**
 * The points that bound a shape: its vertices, a circle's or an arc's square (an arc's is the whole circle's, wider
 * than it needs), an ellipse's square of its major axis. A ray or an xline is its base point alone.
 */
function boundingPoints(draft: SeedDraft): (readonly [number, number])[] {
  switch (draft.kind) {
    case 'point':
      return [draft.at];
    case 'line':
      return [draft.from, draft.to];
    case 'circle':
    case 'arc':
      return [
        [draft.center[0] - draft.radius, draft.center[1] - draft.radius],
        [draft.center[0] + draft.radius, draft.center[1] + draft.radius],
      ];
    case 'polyline':
      return draft.vertices.map(([x, y]) => [x, y] as const);
    case 'ray':
      return [draft.from];
    case 'xline':
      return [draft.through];
    case 'ellipse': {
      const r = Math.hypot(draft.major[0], draft.major[1]);
      return [
        [draft.center[0] - r, draft.center[1] - r],
        [draft.center[0] + r, draft.center[1] + r],
      ];
    }
    case 'spline':
      return [...draft.fit];
    case 'face':
      return [...draft.corners];
    case 'fill':
      return draft.rings.flatMap((ring) => ring.map(([x, y]) => [x, y] as const));
    case 'text':
      return textCorners(draft.text.split(/\r\n|\r|\n/), draft);
  }
}

/** A seed's shape moved by (dx, dy). */
function movedDraft(draft: SeedDraft, dx: number, dy: number): SeedDraft {
  if (draft.kind === 'fill') return { kind: 'fill', rings: draft.rings.map((ring) => ring.map(([x, y, ...bulge]) => [x + dx, y + dy, ...bulge] as const)) };
  if (draft.kind === 'text') return { ...draft, at: [draft.at[0] + dx, draft.at[1] + dy] };
  return transformDraft(draft, translation(dx, dy));
}

/** The box of shapes (a seed's, or a style drawing's), or null for none. */
export function shapesBox(shapes: Iterable<{ readonly draft: SeedDraft }>): SeedBox | null {
  let box: [number, number, number, number] | null = null;
  for (const shape of shapes) {
    for (const [x, y] of boundingPoints(shape.draft)) {
      if (box === null) box = [x, y, x, y];
      else box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    }
  }
  return box;
}

/** A seed moved by (dx, dy): every shape, its hotspots too. */
export function movedSeed<T extends StyleItemSeed>(seed: T, dx: number, dy: number): T {
  if (dx === 0 && dy === 0) return seed;
  return { ...seed, shapes: seed.shapes.map((shape): SeedShape => ({ ...shape, draft: movedDraft(shape.draft, dx, dy) })) };
}

/**
 * Imported items laid out in rows, so that none lies on another (a file draws each round its own origin): left to right
 * from the top-left corner, a row as wide as about 1.2 times the square root of their area. The corner is the origin, or
 * a gap to the right of `beside`, the box of what the drawing holds already. The gap between two items is half the
 * median item's size. An item without shapes stays where it is.
 */
export function layoutSeeds<T extends StyleItemSeed>(seeds: readonly T[], beside: SeedBox | null = null): T[] {
  const boxes = seeds.map((seed) => shapesBox(seed.shapes));
  const sizes = boxes.filter((b): b is SeedBox => b !== null).map((b) => Math.max(b[2] - b[0], b[3] - b[1]));
  if (sizes.length === 0) return [...seeds];
  const median = [...sizes].sort((a, b) => a - b)[Math.floor(sizes.length / 2)];
  const gap = median > 0 ? median / 2 : 1;
  const start: readonly [number, number] = beside === null ? [0, 0] : [beside[2] + gap, beside[3]];
  const area = boxes.reduce((sum, b) => (b === null ? sum : sum + (b[2] - b[0] + gap) * (b[3] - b[1] + gap)), 0);
  const widest = Math.max(...boxes.map((b) => (b === null ? 0 : b[2] - b[0])));
  const rowWidth = Math.max(widest, Math.sqrt(area) * 1.2);
  let x = start[0];
  let top = start[1];
  let rowHeight = 0;
  return seeds.map((seed, i) => {
    const box = boxes[i];
    if (box === null) return seed;
    const [w, h] = [box[2] - box[0], box[3] - box[1]];
    if (x > start[0] && x + w > start[0] + rowWidth) {
      top -= rowHeight + gap;
      x = start[0];
      rowHeight = 0;
    }
    const moved = movedSeed(seed, x - box[0], top - box[3]);
    x += w + gap;
    rowHeight = Math.max(rowHeight, h);
    return moved;
  });
}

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
    const plan = patternPlan(item, 1000, item.name);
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
