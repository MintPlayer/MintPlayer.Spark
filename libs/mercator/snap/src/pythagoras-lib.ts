import {
  parsePythagorasLib,
  pythagorasLineWeight,
  type PythagorasError,
  type PythagorasLib,
  type PythagorasPattern,
  type PythagorasPen,
  type PythagorasPoint,
  type PythagorasShape,
} from '@mintplayer/mercator-cad';
import { patternSeed, type SeedRefusal, type SeedShape, type StyleFileImport, type StyleItemSeed } from './style-files';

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
}

const hotspot = (x: number, y: number): SeedShape => ({ draft: { kind: 'point', at: [x, y] }, role: 'hotspot' });

/** A colour as a shape's own, or none for "the item's" (black, 0, 0, 0 in the file). */
const colorOf = (color: number | null): { color?: number } => (color === null ? {} : { color });

/** A line's pen: its colour, and its width as the line's own weight (styles PRD D56), so a symbol keeps the file's thin lines. */
const lineOf = (pen: PythagorasPen): { color?: number; weight: number } => ({ ...colorOf(pen.color), weight: pythagorasLineWeight(pen.width) });

/** A shape of the library as a seed's, `k` times as large about the origin (its pen's width is a thickness on paper, so it stays). */
function seedShape(shape: PythagorasShape, k: number): SeedShape {
  const at = ([x, y]: PythagorasPoint): PythagorasPoint => [x * k, y * k];
  switch (shape.kind) {
    case 'path': {
      const points = shape.points.map(at);
      const draft = points.length === 2 ? ({ kind: 'line', from: points[0], to: points[1] } as const) : ({ kind: 'polyline', vertices: points.map(([x, y]) => [x, y, 0] as const), closed: false } as const);
      return { draft, role: null, ...lineOf(shape.pen) };
    }
    case 'circle':
      return { draft: { kind: 'circle', center: at(shape.center), radius: shape.radius * k }, role: null, ...lineOf(shape.pen) };
    case 'arc':
      return { draft: { kind: 'arc', center: at(shape.center), radius: shape.radius * k, start: shape.start, end: shape.end }, role: null, ...lineOf(shape.pen) };
    case 'fill':
      return { draft: { kind: 'fill', rings: [shape.outline.map(([x, y, bulge]) => [x * k, y * k, bulge] as const)] }, role: null, ...colorOf(shape.pen.color) };
    case 'text': {
      const { text, angle, across, down } = shape;
      return { draft: { kind: 'text', text, at: at(shape.at), height: shape.height * k, angle, across, down }, role: null, ...colorOf(shape.color) };
    }
  }
}

/** Two corners with a straight side between them enclose nothing, nor does a text without letters. */
const drawsSomething = (shape: PythagorasShape): boolean =>
  shape.kind === 'fill' ? shape.outline.length >= 3 || shape.outline.some((corner) => corner[2] !== 0) : shape.kind !== 'text' || shape.text.trim() !== '';

const EPS = 1e-9;

/** A pattern's families are AutoCAD's, so it becomes an item as a `.pat` file's does (D3). */
const patternItem = (item: PythagorasPattern): ReturnType<typeof patternSeed> =>
  patternSeed({
    name: item.name,
    description: item.group,
    families: item.families.map((f) => ({ angle: (f.angle * 180) / Math.PI, x: f.origin[0], y: f.origin[1], dx: f.shift[0], dy: f.shift[1], dashes: f.dashes })),
  });

/**
 * The items of a PYTHAGOR.LIB as seeds for a style drawing. A symbol's insertion point is the origin; a line style has
 * hotspots at the origin and at its period; a pattern at the corners of its tile. A fill becomes a solid hatch (in a line
 * style, whose off-axis shapes are drawn from their drafts, its outline), a text an MTEXT.
 */
export function importPythagorasLib(bytes: Uint8Array): PythagorasImport {
  const lib = parsePythagorasLib(bytes);
  const seeds: PythagorasSeed[] = [];
  const refused: { name: string; reason: SeedRefusal }[] = [];
  for (const item of lib.items) {
    const label = `${item.group}/${item.name}`;
    if (item.kind === 'pattern') {
      const made = patternItem(item);
      if ('seed' in made) seeds.push({ ...made.seed, group: item.group });
      else refused.push({ name: label, reason: made.refused });
      continue;
    }
    // A print-size item of Mercator's is in millimetres on paper; Pythagoras' is in metres on paper (styles PRD D57).
    const k = item.sizeFlag ? 1 : 1000;
    const shapes = item.shapes.filter(drawsSomething).map((shape) => seedShape(shape, k));
    if (shapes.length === 0) {
      refused.push({ name: label, reason: item.kind === 'lineStyle' ? 'noLength' : 'noTile' });
      continue;
    }
    const size = item.sizeFlag ? 'world' : 'print';
    if (item.kind === 'symbol') {
      seeds.push({ name: item.name, group: item.group, kind: 'symbol', size, display: 'printed', rotatable: item.rotatable, north: item.north, shapes: [hotspot(0, 0), ...shapes] });
    } else if (item.period > EPS) {
      seeds.push({ name: item.name, group: item.group, kind: 'lineStyle', size, display: 'printed', rotatable: false, north: false, shapes: [hotspot(0, 0), hotspot(item.period * k, 0), ...shapes] });
    } else {
      refused.push({ name: label, reason: 'noLength' });
    }
  }
  return { seeds, errors: [], refused, dropped: 0, problems: lib.errors, counts: lib.counts };
}
