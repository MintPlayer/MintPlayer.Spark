// What Pythagoras' symbols and line styles are drawn with, the same in both of its files: the library's bytes
// (lib-format.ts) and a drawing's tagged tree (pyt-format.ts) hold the same elements, which a ShapeBuilder makes into
// shapes (docs/mercator_pythagoras_PRD.md F17, F19). Points are (x, y).

/** A pen: the width byte (hundredths of a millimetre on paper, `pythagorasLineWeight`) and the colour as 0xRRGGBB, or null for "the item's". */
export interface PythagorasPen {
  readonly width: number;
  readonly color: number | null;
}

/** A coordinate pair, (x, y). */
export type PythagorasPoint = readonly [number, number];

/** A corner of a filled area: its place, and the bulge of the side that leaves it (a polyline's: 0 for a straight one). */
export type PythagorasCorner = readonly [number, number, number];

/** A text of a symbol. */
export interface PythagorasText {
  readonly kind: 'text';
  readonly text: string;
  /** Where the point of it that `across` and `down` name sits, as the DWG export places its MTEXT. */
  readonly at: PythagorasPoint;
  /** The height of its letters, in the symbol's unit. */
  readonly height: number;
  /** Its angle, in radians. */
  readonly angle: number;
  /** 0 left, 1 centre, 2 right. */
  readonly across: number;
  /** 0 bottom, 1 middle, 2 top. */
  readonly down: number;
  readonly color: number | null;
}

export type PythagorasShape =
  | { readonly kind: 'path'; readonly points: readonly PythagorasPoint[]; readonly pen: PythagorasPen }
  /** Counter-clockwise from `start` to `end`, in radians. */
  | { readonly kind: 'arc'; readonly center: PythagorasPoint; readonly radius: number; readonly start: number; readonly end: number; readonly pen: PythagorasPen }
  | { readonly kind: 'circle'; readonly center: PythagorasPoint; readonly radius: number; readonly pen: PythagorasPen }
  /** One closed outline: the last corner's side runs to the first. */
  | { readonly kind: 'fill'; readonly outline: readonly PythagorasCorner[]; readonly pen: PythagorasPen }
  | PythagorasText;

/** An entry of a filled area's outline: a corner, an arc counter-clockwise round its centre, or a whole circle. */
export type PythagorasFillEntry =
  | { readonly corner: PythagorasPoint }
  | { readonly center: PythagorasPoint; readonly start: PythagorasPoint; readonly end: PythagorasPoint }
  | { readonly center: PythagorasPoint; readonly radius: number };

/** Beyond this a double is the largest there is: "without end". */
export const ENDLESS = 1e300;

const samePen = (a: PythagorasPen, b: PythagorasPen): boolean => a.width === b.width && a.color === b.color;

/** Whether two places are one, to a millionth of their distance from the origin, which an endless coordinate has no use for. */
function samePoint(a: readonly number[], b: readonly number[]): boolean {
  const reach = Math.hypot(b[0], b[1]);
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 * (reach < ENDLESS ? Math.max(1, reach) : 1);
}

/** The bulge of a counter-clockwise arc round a centre: the tangent of a quarter of its turn. */
function bulgeOf(center: PythagorasPoint, from: PythagorasPoint, to: PythagorasPoint): number {
  const turn = Math.atan2(to[1] - center[1], to[0] - center[0]) - Math.atan2(from[1] - center[1], from[0] - center[0]);
  return Math.tan((turn > 0 ? turn : turn + 2 * Math.PI) / 4);
}

/** The corners of a filled area. */
function outlineOf(entries: readonly PythagorasFillEntry[]): PythagorasCorner[] {
  const corners: [number, number, number][] = [];
  const add = (at: PythagorasPoint): void => {
    if (corners.length === 0 || !samePoint(corners[corners.length - 1], at)) corners.push([at[0], at[1], 0]);
  };
  for (const entry of entries) {
    if ('corner' in entry) add(entry.corner);
    else if ('radius' in entry) {
      const [x, y] = entry.center;
      corners.push([x - entry.radius, y, 1], [x + entry.radius, y, 1]);
    } else {
      const { center, start, end } = entry;
      const last = corners[corners.length - 1];
      // Walked against its turn, an arc is entered at its end.
      const back = last !== undefined && !samePoint(last, start) && samePoint(last, end);
      add(back ? end : start);
      corners[corners.length - 1][2] = back ? -bulgeOf(center, start, end) : bulgeOf(center, start, end);
      corners.push(back ? [start[0], start[1], 0] : [end[0], end[1], 0]);
    }
  }
  // Closed by its last corner being the first again.
  if (corners.length > 1 && samePoint(corners[0], corners[corners.length - 1])) corners.pop();
  return corners;
}

/** Makes shapes of elements, one after the other: each starts where the last move or line left the pen. */
export class ShapeBuilder {
  readonly shapes: PythagorasShape[] = [];
  private here: PythagorasPoint = [0, 0];
  private path: { points: PythagorasPoint[]; pen: PythagorasPen } | null = null;

  move(to: PythagorasPoint): void {
    this.path = null;
    this.here = to;
  }

  draw(to: PythagorasPoint, pen: PythagorasPen): void {
    if (this.path !== null && samePen(this.path.pen, pen)) this.path.points.push(to);
    else {
      this.path = { points: [this.here, to], pen };
      this.shapes.push({ kind: 'path', ...this.path });
    }
    this.here = to;
  }

  circle(radius: number, pen: PythagorasPen): void {
    this.path = null;
    if (radius > 0) this.shapes.push({ kind: 'circle', center: this.here, radius, pen });
  }

  /** An arc round the current point, counter-clockwise; its radius is its start's distance, as the DWG export takes it. */
  arc(from: PythagorasPoint, to: PythagorasPoint, pen: PythagorasPen): void {
    this.path = null;
    const center = this.here;
    const radius = Math.hypot(from[0] - center[0], from[1] - center[1]);
    const angle = (p: PythagorasPoint): number => Math.atan2(p[1] - center[1], p[0] - center[0]);
    if (samePoint(from, to)) this.circle(radius, pen);
    else if (radius > 0) this.shapes.push({ kind: 'arc', center, radius, start: angle(from), end: angle(to), pen });
  }

  fill(entries: readonly PythagorasFillEntry[], pen: PythagorasPen): void {
    this.path = null;
    const outline = outlineOf(entries);
    if (outline.length >= 3 || outline.some((corner) => corner[2] !== 0)) this.shapes.push({ kind: 'fill', outline, pen });
  }
}

/** A shape with its endless lengths brought back to `far`, and moved along x by `dx`. */
function placed(shape: PythagorasShape, far: number, dx: number): PythagorasShape {
  const x = (value: number): number => (value > ENDLESS ? far : value < -ENDLESS ? -far : value) + dx;
  switch (shape.kind) {
    case 'path':
      return { ...shape, points: shape.points.map((p) => [x(p[0]), p[1]] as const) };
    case 'fill':
      return { ...shape, outline: shape.outline.map((p) => [x(p[0]), p[1], p[2]] as const) };
    case 'arc':
    case 'circle':
      return { ...shape, center: [x(shape.center[0]), shape.center[1]] };
    case 'text':
      return { ...shape, at: [x(shape.at[0]), shape.at[1]] };
  }
}

/** One of the lines a line style draws side by side: its period, without end for one that just runs on, and its shapes. */
export interface PythagorasStyleLine {
  readonly period: number;
  readonly height: number;
  readonly shapes: readonly PythagorasShape[];
}

/** What one segment of a line style is. */
export interface PythagorasSegment {
  /** The shapes of one segment, of all the lines drawn side by side. */
  readonly shapes: readonly PythagorasShape[];
  /**
   * The length of one segment: the second hotspot is at (period, 0). A style of which no line repeats has none of its own:
   * it gets one that shows it well.
   */
  readonly period: number;
  readonly height: number;
  /**
   * Scale dependent (real size, in metres). Without it the style is sized on paper, its lengths in metres on paper (styles
   * PRD D57).
   */
  readonly sizeFlag: boolean;
}

/** The lines of a line style as one segment, as long as the longest that repeats: the others fill it. */
export function segmentOf(lines: readonly PythagorasStyleLine[], sizeFlag: boolean): PythagorasSegment {
  const height = Math.max(0, ...lines.map((line) => line.height));
  const repeating = lines.filter((line) => line.period < ENDLESS).map((line) => line.period);
  // Ten times as long as it is high, and a metre, or a centimetre on paper, at least.
  const period = repeating.length > 0 ? Math.max(...repeating) : Math.max(10 * height, sizeFlag ? 1 : 0.01);
  const shapes = lines.flatMap((line) => {
    const times = line.period > 0 && line.period < ENDLESS ? Math.max(1, Math.round(period / line.period)) : 1;
    return Array.from({ length: times }, (_, i) => line.shapes.map((shape) => placed(shape, period, times === 1 ? 0 : i * line.period))).flat();
  });
  return { shapes, period, height, sizeFlag };
}
