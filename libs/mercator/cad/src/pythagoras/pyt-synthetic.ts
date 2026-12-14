// A writer of synthetic `.pyt` bytes for the tests: the container and the tagged tree of pyt-format.ts, with invented names
// and coordinates. It writes only what the reader reads.

export type Bytes = number[];

const varint = (n: number): Bytes => {
  const out: Bytes = [];
  let v = n;
  while (v >= 128) {
    out.push((v & 127) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
};

/** A group: its id, a varint count, the children. */
export const g = (id: number, ...kids: Bytes[]): Bytes => [id, ...varint(kids.length), ...kids.flat()];
/** A varint value of field f. */
export const v = (f: number, n: number): Bytes => [0x40 | f, ...varint(n)];
/** A double of field f. */
export const d = (f: number, x: number): Bytes => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, x, true);
  return [0x80 | f, ...b];
};
/** A string of field f (Latin-1). */
export const s = (f: number, text: string): Bytes => [0xc0 | f, ...varint(text.length), ...[...text].map((c) => c.charCodeAt(0))];

/** An object's header group; `sheet` writes v6 = 255, as Pythagoras marks the sheet layout's objects. */
export const header = (seq: number, id: number, layer: number | null = null, code: string | null = null, sheet = false): Bytes =>
  g(1, v(1, seq), v(2, 1), g(12), ...(code === null ? [] : [s(3, code)]), ...(sheet ? [v(6, 255)] : []), ...(layer === null ? [] : [v(8, layer)]), v(9, 10), v(10, id));

/** A pen; a width of null is left out, as Pythagoras leaves out a width of 1. */
export const pen = (lineStyle: number | null, rgb: readonly [number, number, number] | null, width: number | null): Bytes =>
  g(5, ...(lineStyle === null ? [] : [v(1, lineStyle)]), ...(rgb === null ? [] : [g(2, ...rgb.flatMap((c, i) => (c === 0 ? [] : [v(i + 1, c)])))]), ...(width === null ? [] : [v(3, width)]), d(4, 1));

/** A point; a symbol of null is left out, as Pythagoras leaves out symbol 1. */
export const point = (seq: number, x: number, y: number, z: number | null, symbol: number | null, options: { layer?: number; number?: string; code?: string; angle?: number; sheet?: boolean } = {}): Bytes =>
  g(
    1,
    header(seq, seq + 1000, options.layer ?? null, options.code ?? null, options.sheet ?? false),
    g(5, d(1, x), d(2, y)),
    ...(z === null ? [] : [d(6, z)]),
    ...(options.number === undefined ? [] : [s(8, options.number)]),
    ...(options.angle === undefined ? [] : [d(9, options.angle)]),
    g(7, ...(symbol === null ? [] : [v(1, symbol)])),
  );

export const line = (seq: number, a: readonly [number, number], b: readonly [number, number], options: { layer?: number; lineStyle?: number; points?: readonly [number, number] } = {}): Bytes =>
  g(2, header(seq, seq + 1000, options.layer ?? null), g(9, ...(options.lineStyle === undefined ? [] : [v(1, options.lineStyle)]), g(2, v(1, 165), v(2, 42), v(3, 42)), v(3, 10), d(4, 1)), v(5, options.points?.[0] ?? 1), v(6, options.points?.[1] ?? 2), g(7, d(1, a[0]), d(2, a[1])), g(8, d(1, b[0]), d(2, b[1])));

export interface Segment {
  readonly from?: readonly [number, number];
  readonly to: readonly [number, number];
  /** The heights of its two ends: 0 when left out, null for no height written. */
  readonly fromZ?: number | null;
  readonly toZ?: number | null;
  /** The two controls of a curve's step, or 'straight' for a step that Pythagoras writes with two empty ones. */
  readonly controls?: readonly [readonly [number, number], readonly [number, number]] | 'straight';
}

export const polyline = (seq: number, segments: readonly Segment[], options: { layer?: number; rgb?: readonly [number, number, number]; width?: number | null } = {}): Bytes =>
  g(
    16,
    header(seq, seq + 1000, options.layer ?? null),
    pen(1, options.rgb ?? null, options.width === undefined ? 20 : options.width),
    v(6, segments.length),
    g(7, d(1, 0), d(2, 0), d(3, 0)),
    g(8, d(1, 0), d(2, 0), d(3, 0)),
    ...segments.map((seg) =>
      g(
        10,
        ...(seg.from === undefined ? [] : [g(1, d(1, seg.from[0]), d(2, seg.from[1]), ...(seg.fromZ === null ? [] : [d(3, seg.fromZ ?? 0)]))]),
        g(2, d(1, seg.to[0]), d(2, seg.to[1]), ...(seg.toZ === null ? [] : [d(3, seg.toZ ?? 0)])),
        ...(seg.controls === undefined ? [] : seg.controls === 'straight' ? [v(3, 3), g(5), g(6)] : [v(3, 3), g(5, d(1, seg.controls[0][0]), d(2, seg.controls[0][1])), g(6, d(1, seg.controls[1][0]), d(2, seg.controls[1][1]))]),
      ),
    ),
  );

export const arc = (seq: number, center: readonly [number, number], radius: number, from: number, to: number): Bytes =>
  g(6, header(seq, seq + 1000), pen(null, null, 10), g(6, d(1, center[0]), d(2, center[1])), v(7, from), v(8, to), d(9, radius));

/** A text: its size (v8) and angle (d17, with the v16 that comes with it) are left out at their defaults, 10 and 0. */
export const text = (seq: number, at: readonly [number, number], value: string, options: { sheet?: boolean; size?: number; angle?: number; rgb?: readonly [number, number, number] } = {}): Bytes =>
  g(
    4,
    header(seq, seq + 1000, null, null, options.sheet ?? false),
    v(5, 2),
    v(7, 2),
    ...(options.size === undefined ? [] : [v(8, options.size)]),
    ...(options.rgb === undefined ? [] : [g(9, ...options.rgb.flatMap((c, i): Bytes[] => (c === 0 ? [] : [v(i + 1, c)])))]),
    v(10, 1),
    v(11, 1),
    g(15, d(1, at[0]), d(2, at[1])),
    ...(options.angle === undefined ? [] : [v(16, 255), d(17, options.angle)]),
    s(20, value),
  );

/**
 * An automatic label (group 17) of the object `parent`, showing `name` (`^Z`, `^PointNumber`, ...) as `value`. Its text
 * style g20 holds the size (v4) and the colour (g5); d24 its angle, written only for a label along its object.
 */
export const label = (
  seq: number,
  parent: number,
  at: readonly [number, number],
  name: string,
  value: string,
  options: { layer?: number; sheet?: boolean; size?: number; angle?: number; rgb?: readonly [number, number, number] } = {},
): Bytes =>
  g(
    17,
    header(seq, seq + 1000, options.layer ?? null, null, options.sheet ?? false),
    v(2, parent),
    v(3, 16777216),
    g(4, d(1, at[0]), d(2, at[1])),
    g(
      20,
      v(1, 2),
      v(2, 1),
      ...(options.size === undefined ? [] : [v(4, options.size)]),
      ...(options.rgb === undefined ? [] : [g(5, ...options.rgb.flatMap((c, i): Bytes[] => (c === 0 ? [] : [v(i + 1, c)])))]),
    ),
    ...(options.angle === undefined ? [] : [v(22, 255), d(24, options.angle)]),
    g(25, s(1, name), s(2, value)),
  );

const memberBlob = (members: readonly number[]): string => members.map((m) => String.fromCharCode(m & 255, (m >> 8) & 255, (m >> 16) & 255, (m >>> 24) & 255)).join('');
const rgbOf = (rgb: readonly [number, number, number]): Bytes[] => rgb.flatMap((c, i): Bytes[] => (c === 0 ? [] : [v(i + 1, c)]));

const xy = (id: number, at: readonly [number, number]): Bytes => g(id, d(1, at[0]), d(2, at[1]));

/** A circle (group 7): its pen, its centre g6, and a point on it g7. */
export const circle = (seq: number, center: readonly [number, number], on: readonly [number, number], options: { layer?: number; lineStyle?: number } = {}): Bytes =>
  g(7, header(seq, seq + 1000, options.layer ?? null), pen(options.lineStyle ?? null, null, 10), xy(6, center), xy(7, on));

/** A user coordinate system (group 5) on two points: their sequence numbers v5 and v6, their places g7 and g8. */
export const system = (seq: number, from: number, to: number, origin: readonly [number, number], onAxis: readonly [number, number]): Bytes =>
  g(5, header(seq, seq + 1000, 4094), v(5, from), v(6, to), xy(7, origin), xy(8, onAxis));

/** A run of a text box: its text, its font's number, its size, and its flags (1 italic, 2 bold, 4 underlined). */
export interface SyntheticRun {
  readonly text: string;
  readonly font?: number;
  readonly size?: number;
  readonly flags?: number;
}

/**
 * A text box (group 12): its place g2, its size on paper d3 and d4, its anchor v5 (0 left, left out) and v6 (2 top), and its
 * text g13: the fonts by number, then a g7 per row of cells, each cell its row v4, its column v5 and its words.
 */
export const textBox = (
  seq: number,
  at: readonly [number, number],
  rows: readonly (readonly (readonly SyntheticRun[])[])[],
  options: { layer?: number; sheet?: boolean; width?: number; across?: number; down?: number; ascent?: number } = {},
): Bytes =>
  g(
    12,
    header(seq, seq + 1000, options.layer ?? null, null, options.sheet ?? false),
    xy(2, at),
    d(3, options.width ?? 0.05),
    d(4, 0.01),
    ...(options.across === undefined ? [] : [v(5, options.across)]),
    v(6, options.down ?? 2),
    v(12, 255),
    g(
      13,
      g(4, g(1, s(3, 'Courier')), g(1, s(3, 'Arial')), g(1)),
      ...rows.map((cells, row) =>
        g(
          7,
          v(1, cells.length),
          ...cells.map((runs, column) =>
            g(
              2,
              v(4, row + 1),
              v(5, column + 1),
              g(8, v(1, 1), g(2, d(5, options.ascent ?? 0), g(8, ...runs.map((run) => g(1, g(2, v(1, run.font ?? 1), v(2, run.size ?? 10), s(3, String.fromCharCode(run.flags ?? 0))), s(3, run.text)))))),
            ),
          ),
        ),
      ),
    ),
  );

/**
 * A plane of the second kind (group 3): its colour g7, a corner g8, its second colour g16, and its members in g20, whose v1
 * is 2 for a plane the DWG export outlines and 3 for one it does not (styles PRD S12).
 */
export const plane3 = (
  seq: number,
  members: readonly number[],
  options: { outlined: boolean; color: readonly [number, number, number]; second: readonly [number, number, number] },
): Bytes =>
  g(
    3,
    header(seq, seq + 1000),
    v(5, members.length),
    v(6, 11),
    g(7, ...rgbOf(options.color)),
    g(8, d(1, 0), d(2, 0)),
    d(9, 1),
    d(10, 1),
    g(14),
    g(16, ...rgbOf(options.second)),
    g(20, v(1, options.outlined ? 2 : 3), s(2, memberBlob(members))),
  );

/** A path along the objects `members` names, in a blue pen of 0.20 mm. The file holds half its length. */
export const path = (seq: number, members: readonly number[], length = 2): Bytes =>
  g(9, header(seq, seq + 1000), v(5, members.length), g(6, d(1, 0), d(2, 0)), d(7, length / 2), g(9, s(2, members.map((m) => String.fromCharCode(m & 255, (m >> 8) & 255, (m >> 16) & 255, (m >>> 24) & 255)).join(''))), g(10, g(2, v(3, 255)), v(3, 20), d(4, 1)));

/** The prelude every object stream starts with, and the tail that ends it. */
const PRELUDE: Bytes = [...g(30, v(1, 2)), ...g(63, g(1)), ...g(57, g(1), g(5)), ...g(17, ...Array.from({ length: 18 }, () => g(4)))];
const TAIL: Bytes = [0x1e, 0x00, ...new Array<number>(236).fill(7)];

/** An object stream: header, prelude, the objects, tail. */
export const objectStream = (id: number, objects: readonly Bytes[]): { type: number; id: number; payload: Bytes } => ({ type: 3, id, payload: [...PRELUDE, ...objects.flat(), ...TAIL] });

/** The settings stream: a layer table (slots of 8, the named ones first), and a sheet. */
/** The settings stream: the layer table, and one sheet per scale in `options.scales` (1:200 alone by default), `current` its v2. */
export const settingsStream = (layerNames: readonly string[], rotation = 0, options: { scales?: readonly number[]; current?: number } = {}): { type: number; id: number; payload: Bytes } => ({
  type: 1,
  id: 1,
  payload: [
    ...g(5, g(2, ...Array.from({ length: 8 }, (_, i) => (i < layerNames.length ? g(1, s(1, layerNames[i])) : g(1)))), g(3)),
    ...g(
      3,
      ...(options.current === undefined || options.current === 0 ? [] : [v(2, options.current)]),
      ...(options.scales ?? [0.005]).map((scale, i) => g(3, s(1, `Sheet_${i + 1}`), s(2, 'A4'), d(3, 0.21), d(4, 0.297), g(15, d(1, scale), d(2, rotation), d(3, 0), d(4, 0), d(5, 0), d(6, 0)))),
    ),
    ...TAIL,
  ],
});

/** A definitions stream: symbols (group 1) and line styles (group 2). */
export const definitionsStream = (items: readonly Bytes[]): { type: number; id: number; payload: Bytes } => ({ type: 2, id: 1, payload: [...items.flat(), ...TAIL] });

/**
 * A symbol's steps: a move, a line to (x, y) (in its own red, with `red`), an arc round the current position from `from` to
 * `to`, a circle round it, or a fill: of corners (written closed, as Pythagoras writes them), an arc round a centre from a
 * start to an end among them, or of one circle.
 */
export type SyntheticStep =
  | { move?: boolean; y: number; x: number; red?: boolean }
  | { arc: { from: readonly [number, number]; to: readonly [number, number] } }
  | { circle: number }
  | { fill: readonly (readonly [number, number] | { arc: readonly (readonly [number, number])[] })[]; red?: boolean }
  | { disc: readonly [number, number]; radius: number };

const RED = (): Bytes => g(4, v(1, 255));

/** A step's elements: in a symbol in group 5, in a line style's line in group 9. */
const stepBytes = (st: SyntheticStep, group = 5): Bytes[] => {
  const pair = (f: number, [x, y]: readonly [number, number]): Bytes => g(f, d(1, x), d(2, y));
  if ('arc' in st) return [g(group, v(2, 10), v(5, 3), pair(10, st.arc.from), pair(11, st.arc.to))];
  if ('circle' in st) return [g(group, v(2, 15), v(5, 2), d(9, st.circle))];
  // One entry: its count is left out.
  if ('disc' in st) return [g(group, v(5, 4), v(13, 11)), g(group, v(1, 1), v(14, 2), pair(21, st.disc), d(22, st.radius))];
  if ('fill' in st) {
    const closed = [...st.fill, st.fill[0]];
    const entry = (e: (typeof closed)[number]): Bytes => ('arc' in e ? g(group, v(1, 1), v(14, 1), ...e.arc.map((p, i) => pair(17 + i, p))) : g(group, v(1, 1), pair(15, e)));
    return [g(group, ...(st.red ? [RED()] : []), v(5, 4), v(12, closed.length), v(13, 11)), ...closed.map(entry)];
  }
  if (st.move) return [g(group, v(5, 0), d(6, st.y), d(7, st.x))];
  return [g(group, v(2, 10), ...(st.red ? [RED()] : []), d(6, st.y), d(7, st.x))];
};

/** A symbol's text: the height is its line's; across and down are the point of it that is held (0, left out: left and bottom). */
export interface SyntheticText {
  readonly text: string;
  readonly at: readonly [number, number];
  readonly line: number;
  readonly across?: number;
  readonly down?: number;
  readonly angle?: number;
  readonly rgb?: readonly [number, number, number];
}

const textBytes = (t: SyntheticText): Bytes => {
  const some = (f: number, value: number | undefined): Bytes[] => (value === undefined ? [] : [v(f, value)]);
  const colour = t.rgb === undefined ? [] : [g(5, ...t.rgb.flatMap((c, i) => (c === 0 ? [] : [v(i + 1, c)])))];
  return g(6, g(1, d(1, t.at[0]), d(2, t.at[1])), g(3, v(1, 2), v(4, 9), ...colour, ...some(6, t.across), ...some(7, t.down)), d(4, t.line), v(5, 255), v(6, 255), ...(t.angle === undefined ? [] : [d(7, t.angle)]), s(8, t.text));
};

/** A stored symbol; it takes the point's colour (its head's v11 written as 0) unless `ownColors`. */
export const symbolDefinition = (id: number, name: string, steps: readonly SyntheticStep[], options: { ownColors?: boolean; texts?: readonly SyntheticText[] } = {}): Bytes =>
  g(
    1,
    v(1, id),
    s(2, 'DXF'),
    s(3, name),
    g(4, v(1, 255), ...(options.ownColors ? [] : [v(11, 0)]), g(4, d(1, -1), d(2, -1)), d(8, 1), v(9, steps.length), ...(options.texts === undefined ? [] : [v(10, options.texts.length)])),
    ...steps.flatMap((st) => stepBytes(st)),
    ...(options.texts ?? []).map(textBytes),
  );

/** A line style of one line of dashes and gaps, scale dependent. */
export const lineStyleDefinition = (id: number, name: string, period: number, steps: readonly { to: number; draw: boolean }[]): Bytes =>
  g(2, v(1, id), s(2, 'DXF'), s(3, name), v(10, 0), g(12, g(8, v(1, 2), v(6, 255), v(7, 255), d(8, period)), ...steps.map((st) => (st.draw ? g(9, d(7, st.to), v(8, 255)) : g(9, v(5, 0), d(7, st.to))))));

/** A line style of several lines side by side, each with its period; on paper unless `scaled`. */
export const complexLineStyle = (id: number, name: string, lines: readonly { period: number; height?: number; steps: readonly SyntheticStep[] }[], scaled = true): Bytes =>
  g(2, v(1, id), s(2, 'DXF'), s(3, name), ...lines.map((line) => g(12, g(8, ...(scaled ? [v(6, 255), v(7, 255)] : []), d(8, line.period), d(9, line.height ?? 0)), ...line.steps.flatMap((st) => stepBytes(st, 9)))));

/** A whole drawing: the container with its streams. */
export function drawingBytes(streams: readonly { type: number; id: number; payload: Bytes }[]): Uint8Array {
  const directoryAt = 0x142;
  const start = directoryAt + streams.length * 20;
  const bodies = streams.map((st) => {
    const b = new Uint8Array(16 + st.payload.length);
    const view = new DataView(b.buffer);
    view.setUint32(0, 0x4a3a2a1a, true);
    view.setUint32(4, st.type, true);
    view.setUint32(8, st.id, true);
    view.setUint32(12, 0x4b3b2b1b, true);
    b.set(st.payload, 16);
    return b;
  });
  const total = start + bodies.reduce((n, b) => n + b.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([...'SFS_ADW1'].map((c) => c.charCodeAt(0)), 0);
  view.setUint16(8, 3, true);
  view.setUint32(0x11e, streams.length, true);
  let at = start;
  streams.forEach((st, i) => {
    const e = directoryAt + i * 20;
    view.setUint32(e, st.type, true);
    view.setUint32(e + 4, st.id, true);
    view.setUint32(e + 8, at, true);
    view.setUint32(e + 16, bodies[i].length, true);
    out.set(bodies[i], at);
    at += bodies[i].length;
  });
  return out;
}
