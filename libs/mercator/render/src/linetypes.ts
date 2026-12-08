/**
 * How a print-size item is shown (styles PRD D4): as printed (it zooms with the drawing), fixed (constant on the screen),
 * or as printed but never smaller than {@link MIN_ELEMENT_PX}.
 */
export type DisplayMode = 'printed' | 'fixed' | 'printedMin';
/** The view-wide override of D30: each item's own mode ('item', the default), or one mode for them all. */
export type DisplayOverride = 'item' | DisplayMode;

/** The scale of a drawing that has none: 1:500, Pythagoras' import default (styles PRD D29). */
export const DEFAULT_DRAWING_SCALE = 500;
/** A millimetre on a 96 dpi screen, in CSS pixels (D31). */
export const PX_PER_MM = 96 / 25.4;
/**
 * "As printed, but at least 8 px" (D4, D31): the scale of a print-size pattern never drops below the one at which its
 * smallest element, which is its shortest dash or gap (a dot has no length) or, for a hatch, its line spacing, is this
 * many pixels. Below that it stops shrinking.
 */
export const MIN_ELEMENT_PX = 8;

/**
 * World units (metres) per millimetre of a print-size pattern, for the view's `pixel` (metres per pixel). The shader's
 * `sizeUnit` is this function, so a test here is a test of what is drawn.
 * `smallestMm`: the pattern's smallest element in millimetres.
 * `factor`: what a line's linetype pattern is scaled by, its own linetype scale times the drawing's (styles PRD D55);
 * the 8 px floor of `printedMin` is the scaled pattern's, so it stays readable.
 */
export function worldPerMm(own: DisplayMode, override: DisplayOverride, scale: number, pixel: number, smallestMm: number, factor = 1): number {
  const mode = override === 'item' ? own : override;
  const printed = (scale / 1000) * factor;
  if (mode === 'printed') return printed;
  if (mode === 'fixed') return PX_PER_MM * pixel * factor;
  return Math.max(printed, (MIN_ELEMENT_PX * pixel) / (smallestMm > 0 ? smallestMm : 1));
}

/**
 * How lines show their weights (styles PRD D55), each user's own choice, kept in their settings: as printed at the
 * drawing's scale, so a weight zooms with the drawing; fixed, its millimetres on a 96 dpi screen whatever the zoom; or
 * off, every line as thin as the renderer draws one.
 */
export type LineWeightDisplay = 'printed' | 'fixed' | 'off';
export const LINE_WEIGHT_DISPLAYS: readonly LineWeightDisplay[] = ['printed', 'fixed', 'off'];
/** A user who never chose sees the weights as printed. */
export const DEFAULT_LINE_WEIGHT_DISPLAY: LineWeightDisplay = 'printed';
/** The display as the shader's `u_weights`. */
export const LINE_WEIGHT_CODES: Readonly<Record<LineWeightDisplay, number>> = { off: 0, printed: 1, fixed: 2 };
/** The widest weight a drawing can hold, 2.11 mm: the margin a tile's box needs for its lines. */
export const MAX_LINE_WEIGHT_MM = 2.11;

/**
 * A line's width in pixels (D55): its weight in millimetres as the display shows it, never thinner than `thinnest`, the
 * renderer's line width. `scale` is the drawing's `1:n`, `pixel` the view's metres per pixel. The shader's `lineWidthPx`
 * is this function.
 */
export function lineWidthPx(display: LineWeightDisplay, weightMm: number, scale: number, pixel: number, thinnest: number): number {
  if (display === 'printed') return Math.max(thinnest, (weightMm * scale) / 1000 / pixel);
  if (display === 'fixed') return Math.max(thinnest, weightMm * PX_PER_MM);
  return thinnest;
}

/** The code of a mode in the data texture and in a hatch's bytes; 0 is a world-size pattern, which no mode touches. */
export const MODE_CODES: Readonly<Record<DisplayMode, number>> = { printed: 1, fixed: 2, printedMin: 3 };
/** The renderer's override as the shader's `u_display`: 0 leaves each item's own mode. */
export const OVERRIDE_CODES: Readonly<Record<DisplayOverride, number>> = { item: 0, ...MODE_CODES };

/** Dash and gap elements per linetype: the `.lin` maximum (D22). */
export const MAX_ELEMENTS = 12;
/** A row of the data texture: a header texel (total, count, mode, smallest element), then three texels of elements. */
export const ROW_FLOATS = 16;
/**
 * The most distinct patterns: a primitive carries its linetype in one byte, 0 being continuous. The texture itself has
 * no limit; records of the same pattern share a row, so a drawing needs this many different ones to reach it.
 */
export const MAX_PATTERNS = 255;

/** A built-in linetype (styles PRD D20): data for the grouped list (D21) and for the LTYPE record a choice creates. */
export interface BuiltInLinetype {
  /** The record's name: `ISO02W100` … `ISO15W100`, or `Continuous`. */
  readonly name: string;
  /** The translation key of the list's label. */
  readonly labelKey: string;
  /** The ISO 128-2:2022 description, written to the record. */
  readonly description: string;
  /** Millimetres on paper for a 1 mm pen (the `W100`): positive draws, negative is a gap, 0 a dot. */
  readonly elements: readonly number[];
  readonly size: 'print';
}

/**
 * ISO 128-2:2022 Table 4 (S9): dot d, gap 3d, short dash 6d, dash 12d, long dash 24d, space 18d. The 1 mm pen makes d one
 * millimetre. The order of the elements follows each type's name in Table 1.
 */
const ISO: readonly [number, string, string, readonly number[]][] = [
  [2, 'app.linetypeDashed', 'Dashed line', [12, -3]],
  [3, 'app.linetypeIso03', 'Dashed spaced line', [12, -18]],
  [4, 'app.linetypeLongDashDot', 'Long-dashed dotted line', [24, -3, 1, -3]],
  [5, 'app.linetypeLongDashDotDot', 'Long-dashed double-dotted line', [24, -3, 1, -3, 1, -3]],
  [6, 'app.linetypeIso06', 'Long-dashed triplicate-dotted line', [24, -3, 1, -3, 1, -3, 1, -3]],
  [7, 'app.linetypeDotted', 'Dotted line', [1, -3]],
  [8, 'app.linetypeIso08', 'Long-dashed short-dashed line', [24, -3, 6, -3]],
  [9, 'app.linetypeIso09', 'Long-dashed double-short-dashed line', [24, -3, 6, -3, 6, -3]],
  [10, 'app.linetypeDashDot', 'Dashed dotted line', [12, -3, 1, -3]],
  [11, 'app.linetypeIso11', 'Double-dashed dotted line', [12, -3, 12, -3, 1, -3]],
  [12, 'app.linetypeDashDotDot', 'Dashed double-dotted line', [12, -3, 1, -3, 1, -3]],
  [13, 'app.linetypeIso13', 'Double-dashed double-dotted line', [12, -3, 12, -3, 1, -3, 1, -3]],
  [14, 'app.linetypeIso14', 'Dashed triplicate-dotted line', [12, -3, 1, -3, 1, -3, 1, -3]],
  [15, 'app.linetypeIso15', 'Double-dashed triplicate-dotted line', [12, -3, 12, -3, 1, -3, 1, -3, 1, -3]],
];

/** Mercator's own linetypes (D16, D20): Autodesk's acad.lin is never shipped. */
export const BUILT_IN_LINETYPES: readonly BuiltInLinetype[] = [
  { name: 'Continuous', labelKey: 'app.linetypeSolid', description: 'Continuous line', elements: [], size: 'print' },
  ...ISO.map(([number, labelKey, description, elements]): BuiltInLinetype => ({
    name: `ISO${String(number).padStart(2, '0')}W100`,
    labelKey,
    description,
    elements,
    size: 'print',
  })),
];

/** A built-in linetype's elements in drawing units for a drawing at `1:scale`: what its LTYPE record holds (D29). */
export function builtInElements(linetype: BuiltInLinetype, scale: number): number[] {
  return linetype.elements.map((mm) => (mm * scale) / 1000);
}

/** What the table needs of a linetype record: its elements and the STYLE_APP keys of it. */
export interface LinetypeRecord {
  readonly name: string;
  /** In drawing units as written; at `printScale` when the size is print. */
  readonly elements: readonly number[];
  /** `world` (default, a drawing's own records) or `print` (styles PRD D4). */
  readonly size?: 'world' | 'print';
  /** The scale `1:n` the elements were written at, for a print-size record. */
  readonly printScale?: number;
  readonly display?: DisplayMode;
  /** The block that holds one period of off-line geometry (D32). */
  readonly shape?: string;
}

/** A complex linetype's geometry: its block's name and the period it repeats at, in drawing units. */
export interface LinetypeShape {
  readonly block: string;
  readonly period: number;
}

/**
 * The linetype table the shader reads (D22): names to an index (0 is continuous) and `data`, RGBA32F texels of one
 * `ROW_FLOATS` row per index. A row is the pattern's total length, its element count, its mode (0 world size; else a
 * `MODE_CODES` value, its elements then in millimetres) and its smallest element, then up to `MAX_ELEMENTS` elements.
 * Records of one pattern share a row. The table is built once; `data` is exactly its rows.
 */
export class LinetypeTable {
  readonly data: Float32Array;
  private readonly indices = new Map<string, number>();
  private readonly rowOf = new Map<string, number>();
  private readonly shapes = new Map<number, LinetypeShape>();
  private readonly pending: number[][] = [new Array<number>(ROW_FLOATS).fill(0)];

  /** `records`: a drawing's own linetypes, which win over the built-in ones of the same name. */
  constructor(records: readonly LinetypeRecord[] = []) {
    for (const record of records) this.add(record);
    for (const builtIn of BUILT_IN_LINETYPES) {
      if (builtIn.elements.length) this.add({ name: builtIn.name, elements: builtIn.elements, size: 'print', printScale: 1000 });
    }
    this.data = Float32Array.from(this.pending.flat());
  }

  /** The number of rows, row 0 being continuous. */
  get rows(): number {
    return this.pending.length;
  }

  /** The shader index of a linetype; 0 (continuous) for an unknown name. */
  index(name: string | undefined): number {
    if (!name) return 0;
    return this.indices.get(name.toUpperCase()) ?? 0;
  }

  /** The off-line geometry of a complex linetype (D32), by its shader index. */
  shape(index: number): LinetypeShape | undefined {
    return this.shapes.get(index);
  }

  /** Whether any linetype draws geometry along its path. */
  get hasShapes(): boolean {
    return this.shapes.size > 0;
  }

  private add(record: LinetypeRecord): void {
    const key = record.name.toUpperCase();
    if (this.indices.has(key) || record.elements.length === 0) return;
    // A shaped linetype is drawn at the size it is written: its geometry is in the tile and cannot follow a display mode.
    const print = record.size === 'print' && !record.shape;
    const mode = print ? MODE_CODES[record.display ?? 'printed'] : 0;
    const unit = print ? 1000 / (record.printScale || DEFAULT_DRAWING_SCALE) : 1;
    const elements = record.elements.slice(0, MAX_ELEMENTS).map((e) => e * unit);
    const signature = `${mode}|${record.shape ?? ''}|${elements.join(',')}`;
    let index = this.rowOf.get(signature);
    if (index === undefined) {
      if (this.pending.length > MAX_PATTERNS) return;
      index = this.pending.length;
      this.rowOf.set(signature, index);
      this.pending.push(row(elements, mode));
      if (record.shape) this.shapes.set(index, { block: record.shape, period: record.elements.reduce((total, e) => total + Math.abs(e), 0) });
    }
    this.indices.set(key, index);
  }
}

function row(elements: readonly number[], mode: number): number[] {
  // A dot (0) is drawn as a dash one pixel long by the shader; here it adds no length.
  let smallest = Infinity;
  for (const e of elements) if (e !== 0) smallest = Math.min(smallest, Math.abs(e));
  const cells = new Array<number>(ROW_FLOATS).fill(0);
  cells[0] = elements.reduce((total, e) => total + Math.abs(e), 0);
  cells[1] = elements.length;
  cells[2] = mode;
  cells[3] = Number.isFinite(smallest) ? smallest : 0;
  elements.forEach((e, i) => (cells[4 + i] = e));
  return cells;
}
