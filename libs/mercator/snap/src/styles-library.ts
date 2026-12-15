import { HatchPatternLine, transformDraft, XY, type Draft, type Similarity, type XDataValue } from '@mintplayer/mercator-cad';
import { distance, GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';

// Style drawings and the items they hold (docs/mercator_styles_symbols_PRD.md D2-D6, D23-D25). A style drawing is an
// ordinary drawing whose layers are items: a layer's STYLE_APP data says what it is (`kind`, `size`, `display`,
// `rotatable`, `north`), and its POINTs with a STYLE_APP `role` are its hotspots and snap points.
//
// Everything here is plain data in and out, so the worker reads a style drawing into `StyleDrawingData` and applies the
// plans this module returns with the cad library's record builders, as one command (D24). A plan holds the geometry as
// `Draft`s: a symbol's BLOCK, a line style's LTYPE (and its `$LT` block) and a pattern's line families.

/** What an item is (D3). */
export type StyleItemKind = 'symbol' | 'lineStyle' | 'pattern';
/** Real-world size, or print size: millimetres on paper, times the drawing's scale (D4). */
export type StyleSize = 'world' | 'print';
/** D4's three display modes: as printed, fixed on screen, as printed but never under about 8 px. */
export type StyleDisplay = 'printed' | 'fixed' | 'printedMin';

const KINDS: readonly StyleItemKind[] = ['symbol', 'lineStyle', 'pattern'];
const SIZES: readonly StyleSize[] = ['world', 'print'];
const DISPLAYS: readonly StyleDisplay[] = ['printed', 'fixed', 'printedMin'];

/** A layer of a style drawing, with its STYLE_APP pairs (`readKeyValues(layer, STYLE_APP)`). */
export interface StyleLayerData {
  /** The layer record's handle, hex: what a copied item names as its source (D25). */
  readonly handle: string;
  readonly name: string;
  readonly settings: ReadonlyMap<string, XDataValue>;
}

/** A shape of a style drawing: its geometry, the layer it is on, and its role when it is a hotspot or a snap point. */
export interface StyleShapeData {
  readonly handle: string;
  /** The layer's handle. */
  readonly layer: string;
  readonly draft: Draft;
  /** Only a POINT has one: `hotspot` or `snap`. */
  readonly role: 'hotspot' | 'snap' | null;
  /** A text, of which the draft is only the box: a symbol's block holds one, a line style or a pattern none. */
  readonly text?: string;
  /** The shape's own true colour, 0xRRGGBB, for the pictures (D18); absent when it takes its layer's or has an index colour. */
  readonly color?: number;
  /** Its own index colour. */
  readonly index?: number;
  /** Its own line weight; absent when it takes its layer's. */
  readonly weight?: number;
  /** True for a SOLID or a HATCH, which the pictures fill. */
  readonly filled?: true;
  /** A HATCH's other paths: `draft` is its first. */
  readonly holes?: readonly Draft[];
  /** Which of colour, linetype and lineweight the shape leaves to its layer. */
  readonly byLayer: { readonly color: boolean; readonly lineType: boolean; readonly lineWeight: boolean };
}

/** A style drawing as the worker reads it: its id and name (the group), its version, its layers and its shapes. */
export interface StyleDrawingData {
  readonly id: string;
  readonly name: string;
  /** Changes with every save; what a copy compares against (D25). */
  readonly version: string;
  readonly layers: readonly StyleLayerData[];
  readonly shapes: readonly StyleShapeData[];
}

/** Why an item is not offered anywhere (D23); the key shown is `itemReasonKey(reason)`. */
export type ItemReason =
  | 'noHotspot'
  | 'manyHotspots'
  | 'empty'
  | 'lineHotspots'
  | 'lineLength'
  | 'lineElements'
  | 'patternHotspots'
  | 'patternSize';

/** The translation key of a reason. */
export const itemReasonKey = (reason: ItemReason): string => `styleItem.reason.${reason}`;

/** The most elements an LTYPE holds (the `.lin` maximum, D22). */
export const MAX_LINETYPE_ELEMENTS = 12;

/** One item of a style drawing: what the Styles panel lists (D23). */
export interface StyleItem {
  /** `<group>$<name>`: the name of what it becomes in a drawing (D24). */
  readonly key: string;
  readonly group: string;
  readonly name: string;
  /** The item layer's handle. */
  readonly layer: string;
  readonly kind: StyleItemKind;
  readonly size: StyleSize;
  readonly display: StyleDisplay;
  readonly rotatable: boolean;
  readonly north: boolean;
  readonly hotspots: readonly Vec2[];
  readonly snapPoints: readonly Vec2[];
  /** Everything on the layer but the hotspots and snap points, and but the texts of a line style or a pattern. */
  readonly shapes: readonly StyleShapeData[];
  /** Null when the item is valid. */
  readonly invalid: ItemReason | null;
}

const pick = <T extends string>(value: XDataValue | undefined, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

/** A character the name of a layer, a block or a linetype cannot hold (`layer-add.ts`'s rule), replaced by `_`. */
const INVALID_NAME = /[<>/\\":;?*|,=`]/g;

/** A name as a layer, a block or a linetype can hold it, before one that is taken gets its number. */
export const styleItemName = (name: string): string => name.replace(INVALID_NAME, '_').trim().slice(0, 250);

/** The name an item's copy gets in a drawing: the library's own name can hold what a block's cannot (library update PRD D11). */
export const copyNameOf = (item: Pick<StyleItem, 'group' | 'name'>): string => `${styleItemName(item.group)}$${item.name}`;

/** An item as a choice names it: by its library and by what it is there (library update PRD D9). Its `key` is only a text. */
export const itemIdOf = (drawing: Pick<StyleDrawingData, 'id'>, item: Pick<StyleItem, 'layer'>): string => `${drawing.id}/${item.layer}`;

const at = (shape: StyleShapeData): Vec2 => (shape.draft.kind === 'point' ? [shape.draft.at[0], shape.draft.at[1]] : [0, 0]);

/**
 * The items of a style drawing, in layer order. Layer 0 and a layer without a (known) kind are scratch and give none
 * (D23). Invalid items are listed, with their reason, and are not offered anywhere.
 */
export function styleItems(drawing: StyleDrawingData): StyleItem[] {
  const items: StyleItem[] = [];
  for (const layer of drawing.layers) {
    const kind = layer.settings.get('kind');
    if (layer.name === '0' || typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind)) continue;
    const own = drawing.shapes.filter((shape) => shape.layer === layer.handle);
    const base = {
      key: `${drawing.name}$${layer.name}`,
      group: drawing.name,
      name: layer.name,
      layer: layer.handle,
      kind: kind as StyleItemKind,
      size: pick(layer.settings.get('size'), SIZES, 'world'),
      display: pick(layer.settings.get('display'), DISPLAYS, 'printed'),
      rotatable: layer.settings.get('rotatable') === true,
      north: layer.settings.get('north') === true,
      hotspots: own.filter((shape) => shape.role === 'hotspot').map(at),
      snapPoints: own.filter((shape) => shape.role === 'snap').map(at),
      shapes: own.filter((shape) => shape.role === null && (kind === 'symbol' || shape.text === undefined)),
    };
    items.push({ ...base, invalid: invalidity(base) });
  }
  return items;
}

/** The items a user can use: the valid ones. */
export const usableItems = (items: readonly StyleItem[]): StyleItem[] => items.filter((item) => item.invalid === null);

function invalidity(item: Omit<StyleItem, 'invalid'>): ItemReason | null {
  const [a, b] = item.hotspots;
  switch (item.kind) {
    case 'symbol':
      if (item.hotspots.length === 0) return 'noHotspot';
      if (item.hotspots.length > 1) return 'manyHotspots';
      return item.shapes.length === 0 ? 'empty' : null;
    case 'lineStyle': {
      if (item.hotspots.length !== 2) return 'lineHotspots';
      if (distance(a, b) <= GEOMETRY_TOLERANCE) return 'lineLength';
      if (item.shapes.length === 0) return 'empty';
      return lineSplit(item, a, b).elements.length > MAX_LINETYPE_ELEMENTS ? 'lineElements' : null;
    }
    case 'pattern':
      if (item.hotspots.length !== 2) return 'patternHotspots';
      // Two points on opposite corners of an axis-aligned rectangle differ in both coordinates.
      if (Math.abs(a[0] - b[0]) <= GEOMETRY_TOLERANCE || Math.abs(a[1] - b[1]) <= GEOMETRY_TOLERANCE) return 'patternSize';
      return item.shapes.length === 0 ? 'empty' : null;
  }
}

// ---- Sources (D25) ----

/** Where a copied item came from, kept on its BLOCK or LTYPE record (STYLE_APP). */
export interface StyleSource {
  /** The style drawing's id. */
  readonly source: string;
  /** The item layer's handle in it. */
  readonly layer: string;
  /** The style drawing's version when it was copied. */
  readonly version: string;
}

/** The STYLE_APP pairs of a copied item's record (D25): its source, the item it is there (library update PRD D3) and its settings. */
function dataOf(item: StyleItem, drawing: StyleDrawingData): Record<string, XDataValue> {
  return {
    source: drawing.id,
    layer: item.layer,
    version: drawing.version,
    group: item.group,
    item: item.name,
    kind: item.kind,
    size: item.size,
    display: item.display,
    rotatable: item.rotatable,
    north: item.north,
  };
}

// ---- Plans (D24) ----

/** A shape of a block, with the properties it takes from its INSERT instead of its layer. */
export interface BlockShape {
  readonly draft: Draft;
  /** True for each of colour, linetype and lineweight the style drawing left ByLayer: the block's shape is ByBlock. */
  readonly byBlock: { readonly color: boolean; readonly lineType: boolean; readonly lineWeight: boolean };
}

/**
 * A BLOCK to add. Every shape is on layer 0 (`BlockShape.byBlock` says which properties follow the INSERT), the base
 * point is the hotspot, and a snap point is a POINT with STYLE_APP `role` = `snap` (never drawn, never picked, D26).
 */
export interface BlockPlan {
  readonly name: string;
  readonly base: Vec2;
  readonly shapes: readonly BlockShape[];
  /** In the block's own coordinates. */
  readonly snapPoints: readonly Vec2[];
  /** The STYLE_APP pairs of the BLOCK record. */
  readonly data: Readonly<Record<string, XDataValue>>;
}

/** An LTYPE to add: elements in drawing units (positive dash, negative gap, 0 dot), summing to `length` (D24). */
export interface LineTypePlan {
  readonly name: string;
  readonly elements: readonly number[];
  /** The period, in drawing units. */
  readonly length: number;
  /** What is off the line between the hotspots: one period of it, from the origin along +X, in the item's own units. */
  readonly shape: BlockPlan | null;
  /** The STYLE_APP pairs of the LTYPE record: the source, and `printScale` or `shape` where they apply. */
  readonly data: Readonly<Record<string, XDataValue>>;
}

/** One line family of a HATCH pattern, as DXF has it: a line at `angle` through `origin`, repeated by `offset`. */
export interface PatternLineFamily {
  /** Radians, counter-clockwise from +X. */
  readonly angle: number;
  readonly origin: Vec2;
  /** Along the line, then perpendicular to it. */
  readonly offset: Vec2;
  /** Dashes (positive) and gaps (negative); none for a continuous line. */
  readonly dashes: readonly number[];
}

/** A HATCH pattern to add, in drawing units. */
export interface PatternPlan {
  readonly name: string;
  readonly size: StyleSize;
  readonly display: StyleDisplay;
  /** The tile's size. */
  readonly width: number;
  readonly height: number;
  readonly families: readonly PatternLineFamily[];
  /** How many families are chords of an arc or a circle. */
  readonly chords: number;
  /** Shapes a pattern cannot hold (points, ellipses, splines), left out. */
  readonly skipped: number;
  /**
   * True when a family's period is the tile's nearest lattice vector rather than an exact one: a chord at an angle that
   * is no ratio of the tile's sides repeats only approximately (styles PRD S2).
   */
  readonly approximate: boolean;
}

/**
 * A pattern's lines for a plane (D34): its families, already in drawing units, times `scale` and turned by `angle` about
 * the drawing's origin, as a HATCH stores them (DXF 41 and 52 applied). A family's offset is along its line, then across
 * it; a hatch's is a vector of the world.
 */
export function patternPlanLines(plan: PatternPlan, scale: number, angle: number): HatchPatternLine[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return plan.families.map((family) => {
    const line = new HatchPatternLine();
    const turn = family.angle + angle;
    const [ox, oy] = family.origin;
    const [along, across] = [family.offset[0] * scale, family.offset[1] * scale];
    line.angle = turn;
    line.basePoint = new XY((ox * cos - oy * sin) * scale, (ox * sin + oy * cos) * scale);
    line.offset = new XY(along * Math.cos(turn) - across * Math.sin(turn), along * Math.sin(turn) + across * Math.cos(turn));
    line.dashLengths = family.dashes.map((d) => d * scale);
    return line;
  });
}

export type ItemPlan =
  | { readonly kind: 'symbol'; readonly block: BlockPlan }
  | { readonly kind: 'lineStyle'; readonly lineType: LineTypePlan }
  | { readonly kind: 'pattern'; readonly pattern: PatternPlan };

const r12 = (x: number): number => Math.round(x * 1e12) / 1e12 + 0;

/** The BLOCK of a symbol: the hotspot is its base point, the shapes keep their places (D24). */
export function symbolPlan(item: StyleItem, drawing: StyleDrawingData, name: string = item.key): BlockPlan {
  return {
    name,
    base: item.hotspots[0],
    shapes: item.shapes.map((shape) => ({ draft: shape.draft, byBlock: { ...shape.byLayer } })),
    snapPoints: item.snapPoints,
    data: dataOf(item, drawing),
  };
}

// The unit and the normal of the line from A to B, and where a point stands along it and across it.
function frameOf(a: Vec2, b: Vec2) {
  const length = distance(a, b);
  const u: Vec2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return {
    length,
    u,
    along: (p: Vec2): number => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1],
    across: (p: Vec2): number => -(p[0] - a[0]) * u[1] + (p[1] - a[1]) * u[0],
  };
}

type Piece = { readonly dash: readonly [number, number] } | { readonly dot: number };

// The elements of the repeating segment between the hotspots, in the item's units, and the shapes that are off the line.
function lineSplit(item: Pick<StyleItem, 'shapes'>, a: Vec2, b: Vec2): { elements: number[]; off: StyleShapeData[] } {
  const f = frameOf(a, b);
  const tolerance = GEOMETRY_TOLERANCE * Math.max(1, f.length);
  const dashes: [number, number][] = [];
  const dots: number[] = [];
  const off: StyleShapeData[] = [];
  for (const shape of item.shapes) {
    const draft = shape.draft;
    if (draft.kind === 'line' && Math.abs(f.across(draft.from)) <= tolerance && Math.abs(f.across(draft.to)) <= tolerance) {
      const s = Math.max(0, Math.min(f.along(draft.from), f.along(draft.to)));
      const e = Math.min(f.length, Math.max(f.along(draft.from), f.along(draft.to)));
      if (e - s > tolerance) dashes.push([s, e]);
    } else if (draft.kind === 'point' && Math.abs(f.across(draft.at)) <= tolerance && f.along(draft.at) >= -tolerance && f.along(draft.at) <= f.length + tolerance) {
      // A dot at the end of the period is the next period's first.
      dots.push(f.along(draft.at) >= f.length - tolerance ? 0 : Math.max(0, f.along(draft.at)));
    } else {
      off.push(shape);
    }
  }
  dashes.sort((p, q) => p[0] - q[0]);
  const merged: [number, number][] = [];
  for (const dash of dashes) {
    const last = merged[merged.length - 1];
    if (last !== undefined && dash[0] <= last[1] + tolerance) last[1] = Math.max(last[1], dash[1]);
    else merged.push([dash[0], dash[1]]);
  }
  const pieces: Piece[] = merged.map((dash) => ({ dash }));
  for (const t of dots) {
    // A dot inside a dash is part of it.
    if (!merged.some(([s, e]) => t >= s - tolerance && t <= e + tolerance)) pieces.push({ dot: t });
  }
  const start = (piece: Piece): number => ('dash' in piece ? piece.dash[0] : piece.dot);
  pieces.sort((p, q) => start(p) - start(q));
  const elements: number[] = [];
  let cursor = 0;
  const gap = (to: number): void => {
    const g = to - cursor;
    if (g <= tolerance) return;
    if (elements.length > 0 && elements[elements.length - 1] < 0) elements[elements.length - 1] -= g;
    else elements.push(-g);
  };
  for (const piece of pieces) {
    gap(start(piece));
    if ('dash' in piece) {
      elements.push(piece.dash[1] - piece.dash[0]);
      cursor = piece.dash[1];
    } else {
      elements.push(0);
      cursor = piece.dot;
    }
  }
  gap(f.length);
  return { elements: elements.map(r12), off };
}

/** The factor from an item's own units to the units of a space: millimetres on paper times `scale / 1000`, where `scale` is the space's print scale (`printScaleOf`), or 1 (D4, D29). */
export const styleUnits = (size: StyleSize, scale: number): number => (size === 'print' ? scale / 1000 : 1);

/** The block with what is off a line style's line. */
export const shapeBlockName = (lineType: string): string => `${lineType}$LT`;

/**
 * The LTYPE of a line style (D24): dashes along the line between the two hotspots, gaps between them, a dot where a
 * POINT is on it; what is off it becomes the `<name>$LT` block of one period. A print-size line style is written in
 * drawing units at `scale` (1:scale), with `printScale` on its record, so other programs see the right size.
 */
export function lineTypePlan(item: StyleItem, drawing: StyleDrawingData, scale: number, name: string = item.key): LineTypePlan {
  const [a, b] = item.hotspots;
  const { elements, off } = lineSplit(item, a, b);
  const k = styleUnits(item.size, scale);
  const f = frameOf(a, b);
  let shape: BlockPlan | null = null;
  if (off.length > 0) {
    // A to the origin, B to (length, 0).
    const m: Similarity = [f.u[0], -f.u[1], f.u[1], f.u[0], -(a[0] * f.u[0] + a[1] * f.u[1]), a[0] * f.u[1] - a[1] * f.u[0]];
    shape = {
      name: shapeBlockName(name),
      base: [0, 0],
      shapes: off.map((s) => ({ draft: transformDraft(s.draft, m), byBlock: { ...s.byLayer } })),
      snapPoints: [],
      data: dataOf(item, drawing),
    };
  }
  const data: Record<string, XDataValue> = dataOf(item, drawing);
  if (item.size === 'print') data['printScale'] = scale;
  if (shape !== null) data['shape'] = shape.name;
  return { name, elements: elements.map((e) => r12(e * k)), length: r12(f.length * k), shape, data };
}

// ---- Patterns ----

/** The step of a chord: 15° of an arc. */
const CHORD_ANGLE = Math.PI / 12;

type Segment = { readonly a: Vec2; readonly b: Vec2; readonly chord: boolean };

// The points of a counter-clockwise arc from `start` by `sweep`, the ends included.
function arcPoints(center: readonly [number, number], radius: number, start: number, sweep: number): Vec2[] {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / CHORD_ANGLE - 1e-9));
  const points: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = start + (sweep * i) / n;
    points.push([center[0] + radius * Math.cos(t), center[1] + radius * Math.sin(t)]);
  }
  return points;
}

const chordsOf = (points: readonly Vec2[]): Segment[] => points.slice(1).map((p, i) => ({ a: points[i], b: p, chord: true }));

// The straight segments a draft is made of, a curve as chords; null for what a pattern cannot hold.
function segmentsOf(draft: Draft): Segment[] | null {
  switch (draft.kind) {
    case 'line':
      return [{ a: [draft.from[0], draft.from[1]], b: [draft.to[0], draft.to[1]], chord: false }];
    case 'arc': {
      let sweep = draft.end - draft.start;
      while (sweep <= 0) sweep += 2 * Math.PI;
      return chordsOf(arcPoints(draft.center, draft.radius, draft.start, sweep));
    }
    case 'circle':
      return chordsOf(arcPoints(draft.center, draft.radius, 0, 2 * Math.PI));
    case 'polyline': {
      const v = draft.vertices;
      const segments: Segment[] = [];
      const count = draft.closed ? v.length : v.length - 1;
      for (let i = 0; i < count; i++) {
        const [ax, ay, bulge] = v[i];
        const [bx, by] = v[(i + 1) % v.length];
        if (bulge === 0) {
          segments.push({ a: [ax, ay], b: [bx, by], chord: false });
          continue;
        }
        // The arc through both ends: its sweep is 4·atan(bulge), its centre off the chord's middle.
        const sweep = 4 * Math.atan(bulge);
        const chord = Math.hypot(bx - ax, by - ay);
        if (chord <= 0) continue;
        const radius = chord / (2 * Math.sin(Math.abs(sweep) / 2));
        const towards = chord / 2 / Math.tan(sweep / 2);
        const center: [number, number] = [(ax + bx) / 2 - (towards * (by - ay)) / chord, (ay + by) / 2 + (towards * (bx - ax)) / chord];
        segments.push(...chordsOf(arcPoints(center, radius, Math.atan2(ay - center[1], ax - center[0]), sweep)));
      }
      return segments;
    }
    default:
      return null;
  }
}

// a·x + b·y = gcd for non-negative a, b.
function egcd(a: number, b: number): [number, number, number] {
  if (b === 0) return [a, 1, 0];
  const [g, x, y] = egcd(b, a % b);
  return [g, y, x - Math.floor(a / b) * y];
}

/**
 * The lattice vector (a·w, b·h) a line of direction `u` repeats along, as whole numbers (a ≥ 1, or a = 0 and b = 1),
 * and whether it is exactly parallel to `u`. A direction with no small ratio takes the nearest one.
 */
function repeatVector(u: Vec2, w: number, h: number): { a: number; b: number; exact: boolean } {
  let p = u[0] / w;
  let q = u[1] / h;
  if (Math.abs(q) <= 1e-9 * Math.abs(p)) return { a: 1, b: 0, exact: true };
  if (Math.abs(p) <= 1e-9 * Math.abs(q)) return { a: 0, b: 1, exact: true };
  if (p < 0) [p, q] = [-p, -q];
  const target = Math.atan2(q * h, p * w);
  let best = { a: 1, b: Math.round(q / p), error: Infinity };
  for (let a = 1; a <= 16; a++) {
    const b = Math.round((q / p) * a);
    const error = Math.abs(Math.atan2(b * h, a * w) - target);
    if (error < best.error - 1e-15) best = { a, b, error };
    if (error <= 1e-9) return { a, b, exact: true };
  }
  return { a: best.a, b: best.b, exact: false };
}

// The line of one tile segment as a family: direction, where its dash starts, the offset to the next line and the dashes.
function familyOf(segment: Segment, corner: Vec2, w: number, h: number): { family: PatternLineFamily; exact: boolean } | null {
  const [p1, p2] = [segment.a, segment.b];
  const length = distance(p1, p2);
  if (length <= GEOMETRY_TOLERANCE) return null;
  const u: Vec2 = [(p2[0] - p1[0]) / length, (p2[1] - p1[1]) / length];
  const { a, b, exact } = repeatVector(u, w, h);
  const period = Math.hypot(a * w, b * h);
  // v2 completes (a, b) to a basis of the tile's lattice: a·d − b·c = 1.
  const [, x, y] = egcd(a, Math.abs(b));
  const d = x;
  const c = b < 0 ? y : -y;
  const v2: Vec2 = [c * w, d * h];
  let dx = v2[0] * u[0] + v2[1] * u[1];
  let dy = -v2[0] * u[1] + v2[1] * u[0];
  if (dy < 0) [dx, dy] = [-dx, -dy];
  dx = ((dx % period) + period) % period;
  const dashes = length >= period - GEOMETRY_TOLERANCE ? [] : [length, -(period - length)];
  return {
    family: { angle: Math.atan2(u[1], u[0]), origin: [p1[0] - corner[0], p1[1] - corner[1]], offset: [dx, dy], dashes },
    exact,
  };
}

/**
 * The HATCH pattern of a pattern item (D24): each straight line of the tile is a family spaced by the tile's size, a
 * curve's chords are families too. The tile is the rectangle of the two hotspots, which sit on opposite corners.
 */
export function patternPlan(item: StyleItem, scale: number, name: string = item.key): PatternPlan {
  const [a, b] = item.hotspots;
  const corner: Vec2 = [Math.min(a[0], b[0]), Math.min(a[1], b[1])];
  const [w, h] = [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
  const k = styleUnits(item.size, scale);
  const families: PatternLineFamily[] = [];
  let chords = 0;
  let skipped = 0;
  let approximate = false;
  for (const shape of item.shapes) {
    const segments = segmentsOf(shape.draft);
    if (segments === null) {
      skipped++;
      continue;
    }
    for (const segment of segments) {
      const made = familyOf(segment, corner, w, h);
      if (made === null) continue;
      if (segment.chord) chords++;
      if (!made.exact) approximate = true;
      families.push(made.family);
    }
  }
  return { name, size: item.size, display: item.display, width: r12(w * k), height: r12(h * k), families: scaledFamilies(families, k), chords, skipped, approximate };
}

/** A pattern's families `k` times as large. */
export const scaledFamilies = (families: readonly PatternLineFamily[], k: number): PatternLineFamily[] =>
  families.map(({ angle, origin, offset, dashes }) => ({
    angle,
    origin: [r12(origin[0] * k), r12(origin[1] * k)],
    offset: [r12(offset[0] * k), r12(offset[1] * k)],
    dashes: dashes.map((dash) => r12(dash * k)),
  }));

/** What an item becomes (D24). `name` replaces `group$name`, where a suffix settled a clash. Throws for an invalid item. */
export function planItem(item: StyleItem, drawing: StyleDrawingData, scale: number, name: string = item.key): ItemPlan {
  if (item.invalid !== null) throw new Error(`The item ${item.key} is not valid: ${item.invalid}.`);
  switch (item.kind) {
    case 'symbol':
      return { kind: 'symbol', block: symbolPlan(item, drawing, name) };
    case 'lineStyle':
      return { kind: 'lineStyle', lineType: lineTypePlan(item, drawing, scale, name) };
    case 'pattern':
      return { kind: 'pattern', pattern: patternPlan(item, scale, name) };
  }
}

// ---- Copy on use (D25) ----

/**
 * A definition the target drawing has: its name, and what it is a copy of. `kind` is null for what is no item of its own: the
 * drawing's own definitions, and the block with a line style's extra shapes, which carries the line style's source.
 */
export interface TargetDefinition {
  readonly name: string;
  readonly kind: StyleItemKind | null;
  readonly source: StyleSource | null;
}

/** What the worker applies as one command. */
export interface ItemApplication {
  /** The definitions to add, each with the item it copies. */
  readonly add: readonly { readonly item: StyleItem; readonly plan: ItemPlan }[];
  /** The name each item has in the drawing, which an insert or a style names, by the item's id (`itemIdOf`). */
  readonly names: ReadonlyMap<string, string>;
}

/**
 * Copy on use (D25). For each item: the drawing's copy of it (the same source drawing and layer) is used as it is, whatever its
 * version, which copying never replaces; with none, the item is added as `group$name`, with a numeric suffix (`_2`, `_3`, ...)
 * where that name is taken by a different definition.
 */
export function applyItems(items: readonly StyleItem[], drawing: StyleDrawingData, target: readonly TargetDefinition[], scale: number): ItemApplication {
  const taken = new Set(target.map((definition) => definition.name.toUpperCase()));
  const add: { item: StyleItem; plan: ItemPlan }[] = [];
  const names = new Map<string, string>();
  for (const item of items) {
    const copy = target.find(({ kind, source }) => kind === item.kind && source?.source === drawing.id && source.layer === item.layer);
    if (copy !== undefined) {
      names.set(itemIdOf(drawing, item), copy.name);
      continue;
    }
    const wanted = copyNameOf(item);
    // A line style can bring a block with its extra shapes, under the name of its own.
    const isTaken = (name: string): boolean => taken.has(name.toUpperCase()) || (item.kind === 'lineStyle' && taken.has(shapeBlockName(name).toUpperCase()));
    let name = wanted;
    for (let n = 2; isTaken(name); n++) name = `${wanted}_${n}`;
    taken.add(name.toUpperCase());
    names.set(itemIdOf(drawing, item), name);
    add.push({ item, plan: planItem(item, drawing, scale, name) });
  }
  return { add, names };
}

// ---- Placing symbols (D27, D28) ----

/**
 * The symbol the app's picker chose, which `CommandIo.symbol()` gives the Insert symbol command (D27): what the command
 * needs to ask and to preview, in the block's own coordinates. The worker finds the item by `item`, copies it on use
 * (`applyItems`) and writes the INSERT.
 */
export interface SymbolChoice {
  /** The item's id (`itemIdOf`). */
  readonly item: string;
  readonly size: StyleSize;
  /** Asks a rotation (D27). */
  readonly rotatable: boolean;
  readonly north: boolean;
  /** The hotspot: the block's base point. */
  readonly base: Vec2;
  readonly snapPoints: readonly Vec2[];
  /** What the symbol draws, for the preview. */
  readonly outline: readonly Draft[];
  /** The print scale of the space the symbol goes into (`printScaleOf`): the units of that space in one metre of paper (D4, D29). */
  readonly printScale: number;
}

/** What a symbol command asks the worker to do (styles PRD D23, D27, D28), as `Modification`'s `symbol` kind. */
export type SymbolOp =
  /** A new INSERT of the item, its hotspot at `at`. `scale` is the INSERT's (`insertScale`). */
  | { readonly op: 'insert'; readonly item: string; readonly at: Vec2; readonly rotation: number; readonly scale: number }
  /** A new POINT with a STYLE_APP role on the current layer: the Hotspot and Snap point commands (D23). */
  | { readonly op: 'mark'; readonly role: 'hotspot' | 'snap'; readonly at: Vec2 }
  /** Replaces the selected POINTs by INSERTs of the item, in place (D28; `pointToInsert`). */
  | { readonly op: 'toSymbol'; readonly item: string; readonly rotation: number; readonly scale: number }
  /** Replaces the selected symbol INSERTs by POINTs, `$PDMODE` again (D28; `insertToPoint`). */
  | { readonly op: 'toPoint' };

/** The scale of an INSERT of the symbol for the user's `factor`: a print-size block is in millimetres, so `printScale / 1000` times it (D4, D29). */
export const insertScale = (choice: Pick<SymbolChoice, 'size' | 'printScale'>, factor = 1): number => (choice.size === 'print' ? (factor * choice.printScale) / 1000 : factor);
