// Older Pythagoras drawings written byte by byte, for tests: invented names and places, in the format the header comment of
// pyt-old-format.ts describes, for any version of it. Nothing here comes from a real drawing. What the reader passes over is
// filled with `JUNK`, not with zeros, so that a value read from the wrong place shows.

import { Bytes, type Element, type Pair } from './lib-synthetic';

/** The versions, times ten, from which something is written in another way. */
export const OLD_VERSIONS = [101, 102, 110, 111, 114, 120, 130, 140] as const;

const JUNK = 0x5a;
const PAGE = 8192;
/** A place that isn't there: the largest double. */
const NO_PLACE = Number.MAX_VALUE;

/** Two colours that every version can write: as an index before version 11, and as R G B. */
export const COLORS = { red: { index: 1, rgb: [255, 0, 0] }, blue: { index: 5, rgb: [0, 0, 255] } } as const;
export type Color = keyof typeof COLORS;

/** Big-endian bytes, written as the version writes them. */
export class OldBytes extends Bytes {
  constructor(readonly version: number) {
    super();
  }

  junk(count: number): this {
    return this.u8(...new Array<number>(count).fill(JUNK));
  }

  f32(value: number): this {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value);
    return this.u8(...new Uint8Array(view.buffer));
  }

  /** A string of a 16-bit length, filled up to an even one. */
  string(value: string): this {
    this.u16(value.length).u8(...[...value].map((c) => c.charCodeAt(0)));
    return value.length % 2 === 1 ? this.junk(1) : this;
  }

  text(value: string): this {
    if (this.version < 140) return this.string(value);
    const utf8 = new TextEncoder().encode(value);
    return this.u32(utf8.length).u8(...utf8);
  }

  number(value: string): this {
    if (this.version < 130 || this.version >= 140) return this.text(value);
    this.u16(value.length);
    for (const c of value) this.u16(c.charCodeAt(0));
    return this;
  }

  color(color?: Color): this {
    if (this.version < 110) return this.u16(color === undefined ? 0 : COLORS[color].index);
    return this.u8(...(color === undefined ? [0, 0, 0] : COLORS[color].rgb));
  }

  pen(pen: OldPen = {}): this {
    return this.u16(pen.lineStyle ?? 0).color(pen.color).u16(pen.width ?? 10).f32(pen.scale ?? 1);
  }

  size(value: number): this {
    return this.version < 130 ? this.u16(value) : this.f64(value);
  }
}

export interface OldPen {
  readonly lineStyle?: number;
  readonly color?: Color;
  readonly width?: number;
  readonly scale?: number;
}

/** What every object has: the number others refer to it by, its layer, its code, and whether it is on the sheet layout. */
export interface OldHead {
  readonly seq: number;
  readonly layer?: number;
  readonly code?: string;
  readonly sheet?: boolean;
}

/** An object, written into a stream. */
export type OldObject = (w: OldBytes) => void;

const head = (w: OldBytes, o: OldHead, kind: number): OldBytes => w.u32(o.seq).u16(1).u16(kind);

function tail(w: OldBytes, o: OldHead): OldBytes {
  w.u16(o.sheet ? 1 : 0);
  if (o.sheet) w.u16(1);
  w.u16(o.layer ?? 0).junk(w.version < 111 ? 10 : w.version < 140 ? 8 : 6).u32(o.seq + 1000).u16(o.code === undefined ? 0 : 1).junk(4);
  return o.code === undefined ? w : w.text(o.code);
}

export const oldLine = (o: OldHead & { from: Pair; to: Pair; points?: Pair; pen?: OldPen }): OldObject => (w) =>
  tail(head(w, o, 1).u32(o.points?.[0] ?? 0).u32(o.points?.[1] ?? 0).f64(...o.from, ...o.to).pen(o.pen).junk(2), o);

export const oldPoint = (o: OldHead & { at: Pair; z?: number; symbol?: number; color?: Color; scale?: Pair; number?: string; angle?: number }): OldObject => (w) => {
  const symbol = o.symbol ?? 1;
  head(w, o, 2).f64(...o.at, o.z ?? 0).u16(symbol).color(o.color);
  if (symbol >= 32) w.f32(o.scale?.[0] ?? 1).f32(o.scale?.[1] ?? 1);
  w.number(o.number ?? '').u16(o.angle === undefined ? 0 : 1);
  if (o.angle !== undefined) w.f64(o.angle);
  if (w.version >= 111) w.junk(4);
  tail(w, o);
};

const members = (w: OldBytes, boundary: readonly number[]): void => boundary.forEach((seq) => w.u32(seq));

/** A plane with a colour of its own, and an outline in it when it is `outlined`. */
export const oldFilledPlane = (o: OldHead & { at: Pair; boundary: readonly number[]; color?: Color; outlined?: boolean }): OldObject => (w) => {
  head(w, o, 3).u16(o.boundary.length).junk(2).color(o.color).f64(...o.at).junk(12).u16(1).junk(8).u16(1).junk(16).junk(4).color('red').u16(o.outlined ? 1 : 0).junk(4);
  members(tail(w, o), o.boundary);
  if (w.version >= 130) w.junk(2);
};

export const oldPath = (o: OldHead & { at: Pair; members: readonly number[]; length?: number }): OldObject => (w) => {
  head(w, o, 9).u16(o.members.length).f64(...o.at).f32((o.length ?? 0) / 2).junk(8);
  members(tail(w, o), o.members);
  if (w.version < 110) w.u16(0);
};

export const oldText = (o: OldHead & { at: Pair; text: string; size?: number; angle?: number; color?: Color }): OldObject => (w) => {
  head(w, o, 4).junk(6).size(o.size ?? 10).color(o.color).junk(10).f64(...o.at).u16(o.angle === undefined ? 0 : 1);
  if (o.angle !== undefined) w.f64(o.angle).junk(2);
  tail(w.junk(2), o).text(o.text);
};

export const oldSystem = (o: OldHead & { from: number; to: number; origin: Pair; axis: Pair }): OldObject => (w) => tail(head(w, o, 5).u32(o.from).u32(o.to).f64(...o.origin, ...o.axis), o);

export const oldArc = (o: OldHead & { center: Pair; radius: number; from: number; to: number; pen?: OldPen }): OldObject => (w) =>
  tail(head(w, o, 6).pen(o.pen).f64(...o.center).u32(o.from).u32(o.to).f64(o.radius).junk(2), o);

export const oldCircle = (o: OldHead & { center: Pair; on: Pair; pen?: OldPen }): OldObject => (w) => tail(head(w, o, 7).pen(o.pen).f64(...o.center).junk(8).f64(...o.on).junk(8), o);

/** A polyline at one height, or with one for each point; `curved` is a curve through its points, cut from a longer one at `before` and `after`. */
export const oldPolyline = (o: OldHead & { points: readonly Pair[]; level?: number; heights?: readonly number[]; curved?: boolean; before?: Pair; after?: Pair; pen?: OldPen }): OldObject => (w) => {
  head(w, o, 8).u16(o.points.length).f64(o.level ?? 0).pen(o.pen).junk(32).u16(o.curved ? 5 : 0).u16(1).u16(o.heights === undefined ? 0 : 1);
  w.f64(...(o.before ?? [NO_PLACE, NO_PLACE]), ...(o.after ?? [NO_PLACE, NO_PLACE]));
  if (w.version >= 140) w.junk(2);
  tail(w, o).f64(...o.points.flat(), ...(o.heights ?? []));
};

/** A picture with a cut-out of a polygon. */
export const oldPicture = (o: OldHead & { file?: string }): OldObject => (w) => {
  tail(head(w, o, 10).junk(42).u16(1).color('red').junk(2).u16(1).junk(4).junk(2).u16(1).junk(8), o).u16(o.file === undefined ? 0 : 1).string(o.file ?? '');
  if (o.file === undefined) w.junk(6);
  w.u16(1).junk(12).u16(2).u16(3).junk(12);
};

/** A surface model, which the reader can't tell the length of. */
export const oldSurface = (o: OldHead, length = 600): OldObject => (w) => void head(w, o, 13).junk(length);

export const oldGroup = (o: OldHead): OldObject => (w) => void tail(head(w, o, 14), o);

export interface OldRun {
  readonly text: string;
  readonly font?: number;
  readonly size?: number;
  /** 1 italic, 2 bold, 4 underlined. */
  readonly flags?: number;
}

/** A text box: rows of cells of lines of runs. Before version 12 it has one cell. `below` is a text under the table. */
export const oldTextBox = (o: OldHead & { at: Pair; width: number; height: number; across?: number; down?: number; fonts: readonly string[]; ascent?: number; rows: readonly (readonly (readonly OldRun[])[])[]; below?: readonly OldRun[] }): OldObject => (w) => {
  tail(head(w, o, 12).f64(...o.at, o.width, o.height).u16(o.across ?? 0).u16(o.down ?? 2).junk(4).u16(1).junk(10), o).junk(14);
  for (let i = 0; i < 256; i++) {
    const font = o.fonts[i];
    if (w.version < 140) w.string(font ?? '');
    else if (font === undefined) w.u16(2);
    else w.u16(0).text(font);
  }
  const style = (run: Partial<OldRun>): void => {
    w.u16(run.font ?? 0);
    if (w.version < 140) w.junk(2);
    w.size(run.size ?? 10).u8(run.flags ?? 0).junk(1).color();
  };
  const paragraph = (): void => {
    style({});
    w.junk(10);
  };
  // A cell is one line of runs, with an empty line after it.
  const cell = (runs: readonly OldRun[]): void => {
    w.u32(2);
    for (const line of [runs, []]) {
      paragraph();
      w.junk(6).f64(o.ascent ?? 0.005).junk(16).u16(line.length > 0 ? 1 : 0);
      for (const run of line) {
        w.u16(1);
        style(run);
        w.text(run.text);
      }
      if (line.length > 0) w.u16(0);
      w.junk(8);
    }
  };
  paragraph();
  if (w.version >= 120) w.u32(o.rows.flat().length + (o.below === undefined ? 0 : 1)).junk(18);
  o.rows.forEach((row, r) =>
    row.forEach((runs, i) => {
      if (r > 0 || i > 0) w.u16(0).junk(16).color('red').junk(2).color('red').junk(38).u32(r).junk(2);
      cell(runs);
    }),
  );
  if (o.below !== undefined) {
    w.u16(1).junk(16);
    cell(o.below);
  }
};

export interface OldSheet {
  readonly name: string;
  readonly size?: Pair;
  readonly scale?: number;
  readonly rotation?: number;
  /** How many corners its print area has, how long its printer's settings are, and how many windows on the drawing it shows. */
  readonly corners?: number;
  readonly printing?: number;
  readonly windows?: number;
  readonly mac?: boolean;
}

export interface OldSettings {
  /** The layers, by their index; an index without one is not used. */
  readonly layers: Readonly<Record<number, string>>;
  /** The sheets, by their number. */
  readonly sheets?: Readonly<Record<number, OldSheet>>;
  readonly current?: number;
  /** How many ways of showing the layers were kept under a name. */
  readonly views?: number;
  /** How many points tell how the drawing lies in the country's coordinates. */
  readonly fitted?: number;
}

function sheet(w: OldBytes, o: OldSheet): void {
  w.text(o.name);
  if (w.version >= 130) w.text('A4');
  w.f64(...(o.size ?? [0.21, 0.297])).junk(32 + (w.version < 130 ? 2 : 4) + 16).u16(o.corners ?? 0).junk(16 * (o.corners ?? 0));
  if (o.mac) w.u16(1).junk(120);
  else w.u16(0).text('driver').text('printer').text('port');
  const printing = o.printing ?? 0;
  w.u32(printing).junk(printing + (w.version < 140 ? printing % 2 : 0)).f64(o.scale ?? 0.005, o.rotation ?? 0).junk(48);
  if (w.version < 110) return;
  w.text('view').u16(2 ** (o.windows ?? 0) - 1);
  for (let i = 0; i < (o.windows ?? 0); i++) {
    w.junk(72 + (w.version < 130 ? 0 : w.version < 140 ? 2 : 4)).u16(i);
    if (i !== 0) w.junk(2);
    w.junk(w.version < 140 ? 2 : 4);
  }
  w.junk(w.version < 114 ? 2 : 4);
}

/** One way of showing the layers, with a colour when it has a name. */
function view(w: OldBytes, name: string): void {
  w.text(name).junk((w.version < 120 ? 0x1fe : w.version < 130 ? 0x200 : 0x202) + 1024).junk(w.version < 120 ? 8 : w.version < 130 ? 12 : 14);
  w.u16(name === '' ? 0 : 1);
  if (name !== '') w.junk(3);
  w.junk(w.version < 120 ? 6 : w.version < 130 ? 14 : 20);
}

function settings(w: OldBytes, o: OldSettings): void {
  w.junk(w.version < 140 ? 4 : 2);
  for (let i = 0; i < 9; i++) w.text(`project text ${i}`);
  const fitted = o.fitted ?? 0;
  w.junk(52).u16(fitted).junk(2 + 32 * (w.version < 120 ? 10 : fitted)).junk(w.version < 120 ? 28 : w.version < 140 ? 30 : 32);
  const sheets = Object.entries(o.sheets ?? {});
  w.u32(sheets.reduce((mask, [i]) => mask + 2 ** Number(i), 0)).u16(o.current ?? 0);
  for (const [, one] of sheets) sheet(w, one);
  if (w.version < 110) w.junk(0x20a + 1024);
  else {
    w.junk(w.version < 120 ? 6 : w.version < 130 ? 18 : w.version < 140 ? 28 : 32);
    view(w, '');
    const kept = o.views ?? 0;
    w.u16(kept);
    if (kept > 0) for (let i = 0; i <= kept; i++) view(w, i === 0 ? '' : `view ${i}`);
    w.junk(2);
  }
  for (let i = 0; i < 256; i++) w.text(o.layers[i] ?? '');
}

/** An element as an older drawing writes it: the library's, but for its pen and its tag. */
function element(w: OldBytes, { pen, body }: Element): void {
  w.u16(0).u16(pen.width ?? 0);
  const color = pen.rgb === undefined ? undefined : (Object.keys(COLORS) as Color[]).find((name) => COLORS[name].rgb.every((c, i) => c === pen.rgb![i]));
  w.u16(color === undefined ? 0 : 1);
  if (color !== undefined) w.color(color);
  w.u8(0).add(body);
}

const unitsOf = (elements: readonly Element[]): number => elements.reduce((sum, one) => sum + one.units, 0);

export interface OldSymbol {
  readonly id: number;
  readonly name: string;
  readonly radius?: number;
  readonly elements: readonly Element[];
  readonly texts?: readonly { text: string; at: Pair; line: number; across?: number; down?: number; angle?: number; color?: Color }[];
}

function symbol(w: OldBytes, o: OldSymbol): void {
  w.u16(o.id).text('Group').text(o.name).junk((w.version < 102 ? 4 : 6) + 64).f64(o.radius ?? 1).u16(unitsOf(o.elements)).u16(o.texts?.length ?? 0);
  for (const one of o.elements) element(w, one);
  for (const t of o.texts ?? []) {
    w.f64(...t.at).junk(8).size(10).color(t.color).u16(t.across ?? 0).u16(t.down ?? 0).junk(6).f64(t.line).junk(4).f64(t.angle ?? 0).text(t.text);
  }
}

export interface OldLineStyle {
  readonly id: number;
  readonly name: string;
  readonly lines: readonly { readonly period: number; readonly height?: number; readonly elements: readonly Element[] }[];
  /** Whether its lengths are in the drawing, and not on paper. */
  readonly scaled?: boolean;
}

function lineStyle(w: OldBytes, o: OldLineStyle): void {
  w.u16(o.id).text('Group').text(o.name).junk(18).u16(o.lines.length);
  for (const line of o.lines) {
    w.u16(unitsOf(line.elements)).junk(20).u16(o.scaled ? 1 : 0).junk(2).f64(line.period, line.height ?? 0);
    for (const one of line.elements) element(w, one);
  }
}

export interface OldStreamSpec {
  readonly type: number;
  readonly id: number;
  readonly bytes: OldBytes;
}

/** The container: each stream's pages from the last to the first, so that the page tables have to be followed. */
export function oldContainer(version: number, streams: readonly OldStreamSpec[]): Uint8Array {
  const directory = new OldBytes(version).u16(1).u16(streams.length);
  streams.forEach((stream, i) => directory.u16(i + 1).u16(stream.type).u16(stream.id));
  const all = [directory, ...streams.map((stream) => stream.bytes)].map((bytes) => new Uint8Array(bytes.out));
  const pages: Uint8Array[] = [new Uint8Array(PAGE), new Uint8Array(PAGE), new Uint8Array(PAGE)];
  const put = (page: number, at: number, value: number): void => new DataView(pages[page].buffer).setUint32(at, value);
  pages[0].set([...'SFS_ADW0'].map((c) => c.charCodeAt(0)));
  new DataView(pages[0].buffer).setUint16(0x14, version);
  all.forEach((bytes, n) => {
    const count = Math.ceil(bytes.length / PAGE);
    const root = pages.length;
    pages.push(new Uint8Array(PAGE), new Uint8Array(PAGE));
    put(2, n * 8, bytes.length);
    put(2, n * 8 + 4, root);
    put(root, 0, root + 1);
    for (let i = 0; i < count; i++) put(root + 1, i * 4, root + 1 + count - i);
    for (let i = count - 1; i >= 0; i--) {
      const page = new Uint8Array(PAGE).fill(JUNK);
      page.set(bytes.subarray(i * PAGE, (i + 1) * PAGE));
      pages.push(page);
    }
  });
  const out = new Uint8Array(pages.length * PAGE);
  pages.forEach((page, i) => out.set(page, i * PAGE));
  return out;
}

export interface OldDrawing extends Partial<OldSettings> {
  readonly symbols?: readonly OldSymbol[];
  readonly lineStyles?: readonly OldLineStyle[];
  readonly objects?: readonly OldObject[];
}

/** A whole drawing as the program of `version` wrote it. */
export function oldDrawing(version: number, o: OldDrawing): Uint8Array {
  const stream = (type: number, id: number, write: (w: OldBytes) => void): OldStreamSpec => {
    const bytes = new OldBytes(version);
    write(bytes);
    return { type, id, bytes };
  };
  return oldContainer(version, [
    stream(0, 0, (w) => settings(w, { layers: {}, ...o })),
    stream(1, 0, (w) => {
      w.u16(o.symbols?.length ?? 0);
      for (const one of o.symbols ?? []) symbol(w, one);
    }),
    stream(1, 1, (w) => {
      w.u16(o.lineStyles?.length ?? 0);
      for (const one of o.lineStyles ?? []) lineStyle(w, one);
    }),
    // Patterns, which the reader passes over.
    stream(1, 2, (w) => w.junk(40)),
    stream(2, 1, (w) => {
      for (const object of o.objects ?? []) object(w);
    }),
  ]);
}
