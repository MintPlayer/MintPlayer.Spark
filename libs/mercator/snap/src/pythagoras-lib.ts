import {
  parsePythagorasLib,
  pythagorasLineWeight,
  type PythagorasLib,
  type PythagorasLineStyle,
  type PythagorasPattern,
  type PythagorasPen,
  type PythagorasShape,
  type PythagorasError,
  type PythagorasPoint,
} from '@mintplayer/mercator-cad';
import { MAX_TILE_SHAPES, type SeedRefusal, type SeedShape, type StyleFileImport, type StyleItemSeed } from './style-files';

// Pythagoras' symbol library as items of a style drawing (D48, M17). The file's format is read by the library's parser
// (libs/mercator/cad/src/pythagoras/lib-format.ts, S11); this maps its objects onto M14's seeds.

/** A seed with the item's group, which the library's groups need (one style drawing per group, D48). */
export interface PythagorasSeed extends StyleItemSeed {
  readonly group: string;
}

export interface PythagorasImport extends StyleFileImport {
  readonly seeds: PythagorasSeed[];
  /** What could not be read, in the file's own terms (the `errors` of `StyleFileImport` are `.lin` and `.pat` codes). */
  readonly problems: readonly PythagorasError[];
  readonly counts: PythagorasLib['counts'];
  /** The fills, imported as solid hatches, and the texts, dropped (the parser finds no place for one): per element. */
  readonly fills: number;
  readonly texts: number;
}

const hotspot = (x: number, y: number): SeedShape => ({ draft: { kind: 'point', at: [x, y] }, role: 'hotspot' });

/** A pen's colour as a shape's own, or none for "the item's" (black, 0, 0, 0 in the file). */
const colorOf = (pen: PythagorasPen): { color?: number } => (pen.color === null ? {} : { color: pen.color });

/** A line's pen: its colour, and its width as the line's own weight (styles PRD D56), so a symbol keeps the file's thin lines. */
const lineOf = (pen: PythagorasPen): { color?: number; weight: number } => ({ ...colorOf(pen), weight: pythagorasLineWeight(pen.width) });

/** A shape `k` times as large about the origin (its pen's width is a thickness on paper, so it stays). */
function scaled(shape: PythagorasShape, k: number): PythagorasShape {
  const at = ([y, x]: PythagorasPoint): PythagorasPoint => [y * k, x * k];
  switch (shape.kind) {
    case 'path':
      return { ...shape, points: shape.points.map(at) };
    case 'segment':
      return { ...shape, from: at(shape.from), to: at(shape.to) };
    case 'circle':
      return { ...shape, center: at(shape.center), radius: shape.radius * k };
    case 'fill':
      return { ...shape, rings: shape.rings.map((ring) => ring.map(at)) };
    default:
      return shape;
  }
}

function draftsOf(shapes: readonly PythagorasShape[]): { shapes: SeedShape[]; fills: number; texts: number } {
  const out: SeedShape[] = [];
  let fills = 0;
  let texts = 0;
  for (const shape of shapes) {
    if (shape.kind === 'path') {
      if (shape.points.length === 2) out.push({ draft: { kind: 'line', from: [shape.points[0][1], shape.points[0][0]], to: [shape.points[1][1], shape.points[1][0]] }, role: null, ...lineOf(shape.pen) });
      else out.push({ draft: { kind: 'polyline', vertices: shape.points.map(([y, x]) => [x, y, 0] as const), closed: false }, role: null, ...lineOf(shape.pen) });
    } else if (shape.kind === 'segment') {
      out.push({ draft: { kind: 'line', from: [shape.from[1], shape.from[0]], to: [shape.to[1], shape.to[0]] }, role: null, ...lineOf(shape.pen) });
    } else if (shape.kind === 'circle') {
      out.push({ draft: { kind: 'circle', center: [shape.center[1], shape.center[0]], radius: shape.radius }, role: null, ...lineOf(shape.pen) });
    } else if (shape.kind === 'fill') {
      fills++;
      const rings = shape.rings.filter((ring) => ring.length >= 3).map((ring) => ring.map(([y, x]) => [x, y] as const));
      if (rings.length > 0) out.push({ draft: { kind: 'fill', rings }, role: null, ...colorOf(shape.pen) });
    } else {
      texts++;
    }
  }
  return { shapes: out, fills, texts };
}

const EPS = 1e-9;

/** The part of the segment a-b inside [0,w] x [0,h] (Liang-Barsky), or null. */
function clip(a: PythagorasPoint, b: PythagorasPoint, w: number, h: number): [PythagorasPoint, PythagorasPoint] | null {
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
    const t = q / p;
    if (p < 0) lo = Math.max(lo, t);
    else hi = Math.min(hi, t);
  }
  if (hi - lo < 1e-9) return null;
  return [
    [a[0] + lo * d[0], a[1] + lo * d[1]],
    [a[0] + hi * d[0], a[1] + hi * d[1]],
  ];
}

/**
 * A pattern as the tile of its families' lines. The tile is `steps[2]` wide and `steps[1]` high (see the report: the order
 * is inferred, not confirmed); each family's polyline is turned by its angle, moved to its origin and repeated over the
 * neighbouring tiles, then clipped to the tile.
 */
function patternSeed(item: PythagorasPattern): { seed: StyleItemSeed } | { refused: SeedRefusal } {
  const first = item.families[0];
  if (first === undefined) return { refused: 'noTile' };
  const w = first.steps[2];
  const h = first.steps[1];
  if (!(w > EPS) || !(h > EPS)) return { refused: 'noTile' };
  const shapes: SeedShape[] = [];
  for (const family of item.families) {
    const cos = Math.cos(family.angle);
    const sin = Math.sin(family.angle);
    const world = family.path.map(([y, x]): PythagorasPoint => [x * cos - y * sin + family.origin[1], x * sin + y * cos + family.origin[0]]);
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        const moved = world.map(([x, y]): PythagorasPoint => [x + i * w, y + j * h]);
        for (let k = 0; k + 1 < moved.length; k++) {
          const part = clip(moved[k], moved[k + 1], w, h);
          if (part !== null) shapes.push({ draft: { kind: 'line', from: part[0], to: part[1] }, role: null });
        }
      }
    }
    if (shapes.length > MAX_TILE_SHAPES) return { refused: 'tooLarge' };
  }
  if (shapes.length === 0) return { refused: 'noTile' };
  return { seed: { name: item.name, kind: 'pattern', size: 'world', display: 'printed', rotatable: false, north: false, shapes: [hotspot(0, 0), hotspot(w, h), ...shapes] } };
}

/**
 * The items of a PYTHAGOR.LIB as seeds for a style drawing. A symbol's insertion point is the origin; a line style has
 * hotspots at the origin and at its period; a pattern at the corners of its tile. A fill becomes a solid hatch (in a line
 * style, whose off-axis shapes are drawn from their drafts, its outline); the texts are counted in `dropped`.
 */
export function importPythagorasLib(bytes: Uint8Array): PythagorasImport {
  const lib = parsePythagorasLib(bytes);
  const seeds: PythagorasSeed[] = [];
  const refused: { name: string; reason: SeedRefusal }[] = [];
  let dropped = 0;
  let fills = 0;
  let texts = 0;
  for (const item of lib.items) {
    const label = `${item.group}/${item.name}`;
    if (item.kind === 'pattern') {
      const made = patternSeed(item);
      if ('seed' in made) seeds.push({ ...made.seed, group: item.group });
      else refused.push({ name: label, reason: made.refused });
      continue;
    }
    // A print-size item of Mercator's is in millimetres on paper; Pythagoras' is in metres on paper (styles PRD D57).
    const k = item.sizeFlag ? 1 : 1000;
    const drawn = draftsOf(k === 1 ? item.shapes : item.shapes.map((shape) => scaled(shape, k)));
    fills += drawn.fills;
    texts += drawn.texts;
    dropped += drawn.texts;
    if (drawn.shapes.length === 0) {
      refused.push({ name: label, reason: item.kind === 'lineStyle' ? 'noLength' : 'noTile' });
      continue;
    }
    const size = item.sizeFlag ? 'world' : 'print';
    if (item.kind === 'symbol') {
      seeds.push({ name: item.name, group: item.group, kind: 'symbol', size, display: 'printed', rotatable: item.rotatable, north: item.north, shapes: [hotspot(0, 0), ...drawn.shapes] });
    } else if (item.period > EPS) {
      seeds.push({ name: item.name, group: item.group, kind: 'lineStyle', size, display: 'printed', rotatable: false, north: false, shapes: [hotspot(0, 0), hotspot(item.period * k, 0), ...drawn.shapes] });
    } else {
      refused.push({ name: label, reason: 'noLength' });
    }
  }
  return { seeds, errors: [], refused, dropped, problems: lib.errors, counts: lib.counts, fills, texts };
}
