import { BlockRecord, blockModelSpaceName, blockPaperSpaceName } from '../generated/blocks/blockrecord';
import { AppId } from '../generated/cadobject';
import { Color, colorByBlock } from '../generated/color';
import { CadDocument } from '../generated/document';
import type { Entity } from '../generated/entities/entity';
import { BoundaryPathFlags, Hatch, HatchArcEdge, HatchBoundaryPath, HatchLineEdge, HatchPattern, HatchPatternType, HatchPolylineEdge } from '../generated/entities/hatch';
import { Insert, Seqend } from '../generated/entities/insert';
import { Polyline3D, PolylineFlags, Vertex3D } from '../generated/entities/polyline';
import { Arc, Circle, Line } from '../generated/entities/line';
import { LwPolyline, LwPolylineVertex } from '../generated/entities/lwpolyline';
import { AttributeDefinition, AttributeEntity, MText } from '../generated/entities/text';
import { AttachmentPointType, AttributeFlags } from '../generated/entities/entityenums';
import type { EntityStream } from '../generated/io/documentbuilder';
import { LineWeightType } from '../generated/lineweight';
import { XY, XYZ } from '../generated/math/points';
import { Layer } from '../generated/tables/layer';
import { UnitsType } from '../generated/units';
import { LineType, LineTypeSegment } from '../generated/tables/linetype';
import { UCS } from '../generated/tables/views';
import { LAYER_APP, STYLE_APP, writeKeyValues } from '../mercator-xdata';
import { heightText, labelLayersOf, markLabelLayer, POINT_LABELS, pointLabelOf, type PointLabel } from '../survey-points';
import { pythagorasLineWeight, type PythagorasLib } from './lib-format';
import { mtextOf } from './pyt-text';
import type { PythagorasCorner, PythagorasPoint, PythagorasShape } from './shapes';
import {
  parsePythagorasDrawing,
  type PytArc,
  type PytCircle,
  type PytColor,
  type PytLabel,
  type PytLine,
  type PytPen,
  type PytPath,
  type PytPlane,
  type PytPoint,
  type PytPolyline,
  type PytRun,
  type PytSymbol,
  type PytText,
  type PytTextBox,
  type PytVertex,
  type PythagorasDrawing,
} from './pyt-format';
import { isOldPythagorasDrawing, parseOldPythagorasDrawing } from './pyt-old-format';

// A Pythagoras drawing as the library's own model, built as Pythagoras' DWG export builds it (its help,
// "export_autocad_drawing"): a layer per Pythagoras layer, one block per symbol the drawing uses, a point as an INSERT of
// its symbol's block with ATTRIBs (the point number, the height Z, the code), lines, polylines, arcs and circles as LINE,
// LWPOLYLINE, ARC and CIRCLE, a path as an open LWPOLYLINE, texts, text boxes and automatic labels as MTEXT (styles PRD D51),
// planes as solid HATCHes with the outline the export draws (D52), and a line style as an LTYPE of its dashes, with a block of
// what it draws beside the line (D32, docs/mercator_pythagoras_PRD.md D7). A user coordinate system, which the export leaves
// out, is a named UCS, as Mercator keeps its own (D5 there).
//
// What is not carried over, and said so in `notes`: a plane or a path whose members are not found, raster images, the objects
// of the sheet layout, and the layers' own colours (the file's objects carry their own).

export interface PytReadOptions {
  /** PYTHAGOR.LIB, parsed: the symbols the drawing uses by id (32 and up) but does not store. */
  readonly library?: PythagorasLib;
  /**
   * The document to build into: the new-drawing template (`libs/mercator/cad/templates/new-drawing.dxf`), read. Our
   * documents start bare, and the template brings the standard tables and objects (with their handles) that a stored
   * drawing needs; without it the drawing is built into a bare document, enough to read it but not to store it.
   */
  readonly document?: CadDocument;
  /**
   * The names of the layers the points' numbers, heights and codes go on (docs/mercator_surveying_PRD.md D7), so that each
   * kind can be switched off. Without them a label stands on its point's layer, as in Pythagoras' DWG export.
   */
  readonly labelLayers?: Readonly<Record<PointLabel, string>>;
}

export interface PytReadResult {
  readonly document: CadDocument;
  readonly notes: string[];
}

/** The built-in symbols' names, by id: the blocks of the DWG export. */
export const PYT_BUILTIN_SYMBOLS: readonly string[] = [
  'INVISIBLE',
  'CROSS',
  'XCROSS',
  'SLASH',
  'FILLED_CIRCLE',
  'CIRCLE',
  'FILLED_SQUARE',
  'SQUARE',
  'TRIANGLE',
  'ARROW',
  'BATTERPNT',
  'REFERENCEPNT',
  'HOTSPOT',
];

/** A built-in symbol's shape: a line, a circle round the origin, a filled polygon, or a filled disc. */
type Primitive =
  | { readonly l: readonly [number, number, number, number] }
  | { readonly c: number }
  | { readonly f: readonly (readonly [number, number])[] }
  | { readonly disc: number };

/**
 * A built-in symbol as Pythagoras 2025's own DWG export draws it (measured on its export of a survey, 2026-12-07; styles PRD
 * S12): its shapes, their line weight (hundredths of a millimetre), and a colour index where the symbol has one of its
 * own (otherwise ByBlock: the point's colour).
 */
interface BuiltIn {
  readonly shapes: readonly Primitive[];
  readonly weight: 9 | 20;
  readonly color?: number;
}

const C = 0.125;
const S = 0.108333;
const X_CROSS: readonly Primitive[] = [{ l: [-C, -C, C, C] }, { l: [C, -C, -C, C] }];
const SQUARE_SIDES: readonly Primitive[] = [{ l: [-S, -S, S, -S] }, { l: [S, -S, S, S] }, { l: [S, S, -S, S] }, { l: [-S, S, -S, -S] }];
const BUILTINS: Record<string, BuiltIn> = {
  INVISIBLE: { shapes: [{ l: [-0.0125, 0, 0.0125, 0] }, { l: [0, -0.0125, 0, 0.0125] }], weight: 9 },
  CROSS: { shapes: [{ l: [-C, 0, C, 0] }, { l: [0, -C, 0, C] }], weight: 9 },
  XCROSS: { shapes: X_CROSS, weight: 9 },
  SLASH: { shapes: [{ l: [-C, -C, C, C] }], weight: 9 },
  FILLED_CIRCLE: { shapes: [{ c: C }, { disc: C }], weight: 20 },
  CIRCLE: { shapes: [{ c: C }], weight: 20 },
  FILLED_SQUARE: { shapes: [...SQUARE_SIDES, { f: [[-S, -S], [S, -S], [S, S], [-S, S]] }], weight: 20 },
  SQUARE: { shapes: SQUARE_SIDES, weight: 20 },
  TRIANGLE: { shapes: [{ l: [-C, -S, 0, S] }, { l: [0, S, C, -S] }, { l: [C, -S, -C, -S] }], weight: 20 },
  ARROW: { shapes: [{ l: [-0.35, 0.083333, 0, 0] }, { l: [0, 0, -0.35, -0.083333] }, { f: [[0, 0], [-0.35, -0.083333], [-0.3, 0], [-0.35, 0.083333]] }], weight: 9 },
  BATTERPNT: { shapes: X_CROSS, weight: 9, color: 5 },
  REFERENCEPNT: { shapes: X_CROSS, weight: 9, color: 6 },
  HOTSPOT: { shapes: X_CROSS, weight: 9, color: 1 },
};

/** An angle in [0, 2π). */
const normalAngle = (a: number): number => (a < 0 ? a + 2 * Math.PI : a);

/** An angle in (−π, π]. */
const signedAngle = (a: number): number => {
  const r = a % (2 * Math.PI);
  return r > Math.PI ? r - 2 * Math.PI : r <= -Math.PI ? r + 2 * Math.PI : r;
};

/** A text's height on paper per unit of its size, in metres: the DWG export's, h × scale / size on 49 texts of two surveys. */
const TEXT_HEIGHT_PER_SIZE = 0.00018875;
/** The scale a drawing without a sheet sizes its texts by: 1:200, the scale of the surveys we have. */
const DEFAULT_SHEET_SCALE = 0.005;

const weightOf = pythagorasLineWeight;

/** The point of an MTEXT that Pythagoras' pair names: 0 left, 1 centre, 2 right, and 0 bottom, 1 middle, 2 top. */
const attachmentOf = (across: number, down: number): AttachmentPointType => ((2 - Math.min(down, 2)) * 3 + Math.min(across, 2) + 1) as AttachmentPointType;

function lineWeightOf(pen: PytPen): number {
  if (pen.width === 10) return LineWeightType.ByLayer;
  return weightOf(pen.width);
}

const colorOf = (color: PytColor): Color | null => (color === null ? null : Color.fromRgb((color >> 16) & 255, (color >> 8) & 255, color & 255));

/**
 * The dashes and gaps of a line style's segment, from 0 to its period, and the shapes that are not on the line. None at all
 * for a line without a gap.
 */
function onLine(shapes: readonly PythagorasShape[], period: number): { elements: number[]; off: PythagorasShape[] } {
  const near = 1e-9 * Math.max(1, period);
  const dashes: [number, number][] = [];
  const off: PythagorasShape[] = [];
  for (const shape of shapes) {
    if (shape.kind === 'path' && shape.points.every((p) => Math.abs(p[1]) <= near)) {
      const xs = shape.points.map((p) => Math.min(Math.max(p[0], 0), period));
      dashes.push([Math.min(...xs), Math.max(...xs)]);
    } else off.push(shape);
  }
  dashes.sort((a, b) => a[0] - b[0]);
  const elements: number[] = [];
  let at = 0;
  let end = 0;
  // A dash that touches or overlaps the one before makes it longer.
  for (const [from, to] of [...dashes.filter(([a, b]) => b - a > near), [period, period] as const]) {
    if (from - end > near) {
      if (end > at) elements.push(end - at);
      elements.push(end - from);
      at = from;
    }
    end = Math.max(end, to);
  }
  if (elements.length > 0 && end - at > near) elements.push(end - at);
  // A complex style's period is the sum of its elements, so it has one even without a gap.
  return { elements: elements.length === 0 && off.length > 0 ? [period] : elements, off };
}

/** A shape at `scale` times its size. */
function scaled(shape: PythagorasShape, scale: number): PythagorasShape {
  const at = ([x, y]: PythagorasPoint): PythagorasPoint => [x * scale, y * scale];
  switch (shape.kind) {
    case 'path':
      return { ...shape, points: shape.points.map(at) };
    case 'fill':
      return { ...shape, outline: shape.outline.map(([x, y, bulge]) => [x * scale, y * scale, bulge] as const) };
    case 'arc':
    case 'circle':
      return { ...shape, center: at(shape.center), radius: shape.radius * scale };
    case 'text':
      return { ...shape, at: at(shape.at), height: shape.height * scale };
  }
}

const ARC_SAMPLES = 8;
/** How many pieces the fill of a plane that is bounded by a circle has for its edge. */
const CIRCLE_SAMPLES = 64;
/** Two heights closer than this are one. */
const LEVEL = 1e-9;

/**
 * The height of every vertex. One with no height has 0; a vertex a curve added has none of its own, so it takes one along the
 * length between its neighbours, and a curve alone never makes a polyline slope.
 */
function vertexHeights(vertices: readonly PytVertex[]): number[] {
  const out = vertices.map((v) => (v.curve ? NaN : (v.z ?? 0)));
  let i = 0;
  while (i < out.length) {
    if (!Number.isNaN(out[i])) {
      i++;
      continue;
    }
    let end = i;
    while (end < out.length && Number.isNaN(out[end])) end++;
    const a = i - 1;
    const b = end < out.length ? end : -1;
    const lengths = [0];
    for (let k = Math.max(a, 0) + 1; k <= (b < 0 ? out.length - 1 : b); k++) lengths.push(lengths[lengths.length - 1] + Math.hypot(vertices[k].x - vertices[k - 1].x, vertices[k].y - vertices[k - 1].y));
    const total = lengths[lengths.length - 1];
    for (let k = i; k < end; k++) {
      const low = a < 0 ? out[b] : out[a];
      const high = b < 0 ? low : out[b];
      const t = a < 0 || b < 0 || total === 0 ? 0 : lengths[k - a] / total;
      out[k] = low + (high - low) * t;
    }
    i = end;
  }
  return out.map((h) => (Number.isNaN(h) ? 0 : h));
}
/** The kinds the decoder counts but does not read, by what they are (docs/mercator_pythagoras_PRD.md F14, F15): one, many. */
const UNREAD_KINDS: Readonly<Record<string, readonly [string, string]>> = {
  '10': ['raster image', 'raster images'],
  '13': ['surface model', 'surface models'],
  '18': ['mesh', 'meshes'],
  '14': ['group', 'groups'],
};
/**
 * A point's attributes, named as Pythagoras' own DWG export names them: its import puts `Comment` back in the point's
 * comment, and leaves any other name beside the point as a loose text (docs/mercator_pythagoras_PRD.md F4, D2).
 */
const ATTRIBUTE_TAGS = ['Pointnumber', 'Comment', 'Z'] as const;
/**
 * Pythagoras' own line styles, which a drawing names by number without storing them, as its DWG export writes them: it
 * always writes all five, with dashes as long as the current sheet draws them. The lengths here are on paper, in metres
 * (docs/mercator_old_pythagoras_PRD.md F9).
 */
const STOCK_LINETYPES: readonly (readonly [style: number, name: string, dashes: readonly number[]])[] = [
  [5, 'INVISIBLE', [0, -0.0025]],
  [1, 'DASHED', [0.004, -0.0005]],
  [2, 'DOT', [0, -0.0005]],
  [3, 'DASHDOT', [0.004, -0.0005, 0, -0.0005]],
  [4, 'DASHDOTDOT', [0.004, -0.0005, 0, -0.0005, 0, -0.0005]],
];
const ATTRIBUTE_HEIGHT = 0.4;
/** What a table entry's name may not hold in a DXF. */
const UNNAMEABLE = /[<>/\\":;,?*|=`]|\p{Cc}/gu;

/** What a plane's boundary and a path can name. */
type Anchor = PytPoint | PytArc | PytLine | PytPolyline | PytCircle;

/** A corner of a polyline, with the bulge of the side that starts there. */
interface Corner {
  readonly x: number;
  readonly y: number;
  bulge: number;
}

/** Builds the model; `emit` receives every entity with the block that owns it. */
class Builder {
  readonly document: CadDocument;
  readonly notes: string[] = [];
  private handle: number;
  private readonly places = new Map<BlockRecord, number>();
  private readonly layerByIndex = new Map<number, Layer>();
  private readonly blockBySymbol = new Map<number, BlockRecord>();
  private readonly lineTypeByStyle = new Map<number, LineType>();
  private readonly lineTypeNames = new Set<string>();
  private model!: BlockRecord;
  private zero!: Layer;
  private labelLayers: { [label in PointLabel]?: Layer } = {};
  readonly pendingBlockEntities: { entity: Entity; owner: BlockRecord }[] = [];

  constructor(
    readonly drawing: PythagorasDrawing,
    private readonly options: PytReadOptions,
    private readonly emit: (entity: Entity, owner: BlockRecord, place: number) => void,
  ) {
    this.document = options.document ?? new CadDocument();
    // Pythagoras' model is in metres (units PRD D25), so the drawing says so: it never shows as an assumed unit.
    this.document.header.insUnits = UnitsType.Meters;
    this.handle = Math.max(0x100, this.document.header.handleSeed);
  }

  private next(): number {
    return this.handle++;
  }

  /** A table entry of the template's, or a new one with the next handle. */
  private existing<T extends { handle: number }>(found: T | null, make: () => T, add: (made: T) => void): T {
    if (found !== null) return found;
    const made = make();
    made.handle = this.next();
    add(made);
    return made;
  }

  /** The tables and the blocks: everything but the model space's entities. */
  head(): void {
    const { document, drawing } = this;
    this.zero = this.existing(document.layer('0'), () => new Layer('0'), (made) => document.layers.add(made));
    this.layerByIndex.set(-1, this.zero);
    const seen = new Set<string>(document.layers.entries().map((l) => l.name.toLowerCase()));
    for (const layer of drawing.layers) {
      let name = layer.name.replace(UNNAMEABLE, '_').trim();
      if (name === '') name = `Layer ${layer.index}`;
      while (seen.has(name.toLowerCase())) name += '_';
      seen.add(name.toLowerCase());
      const made = new Layer(name);
      made.handle = this.next();
      document.layers.add(made);
      this.layerByIndex.set(layer.index, made);
    }
    if (this.options.labelLayers !== undefined) this.makeLabelLayers(this.options.labelLayers, seen);
    const stock: readonly (readonly [number | null, string, readonly number[]])[] = [[null, 'Continuous', []], ...STOCK_LINETYPES, [null, 'ByBlock', []], [null, 'ByLayer', []]];
    for (const type of document.lineTypes.entries()) this.lineTypeNames.add(type.name.toLowerCase());
    for (const [style, name, dashes] of stock) {
      // A document that has one of that name keeps its own, as an import does with every other table entry.
      const type = this.existing(document.lineTypes.get(name), () => new LineType(name), (made) => {
        for (const length of dashes) {
          const s = new LineTypeSegment();
          s.length = length * this.paper();
          made.segments.push(s);
        }
        document.lineTypes.add(made);
      });
      this.lineTypeNames.add(name.toLowerCase());
      if (style !== null && !drawing.lineStyles.some((own) => own.id === style)) this.lineTypeByStyle.set(style, type);
    }
    this.model = this.existing(document.blockRecord(blockModelSpaceName), () => new BlockRecord(blockModelSpaceName), (made) => document.blockRecords.add(made));
    this.existing(document.blockRecord(blockPaperSpaceName), () => new BlockRecord(blockPaperSpaceName), (made) => document.blockRecords.add(made));

    // The DWG export always has the built-in symbols' blocks.
    const usedSymbols = new Set<number>(PYT_BUILTIN_SYMBOLS.map((_, i) => i));
    const usedStyles = new Set<number>();
    for (const o of drawing.objects) {
      if (o.kind === 'point') usedSymbols.add(o.symbol);
      if (o.kind === 'line' || o.kind === 'polyline' || o.kind === 'arc' || o.kind === 'circle' || o.kind === 'path') if (o.pen.lineStyle !== null) usedStyles.add(o.pen.lineStyle);
    }
    for (const id of [...usedStyles].sort((a, b) => a - b)) this.lineType(id);
    for (const id of [...usedSymbols].sort((a, b) => a - b)) this.block(id);
    this.systems();
    document.header.handleSeed = this.handle;
  }

  // The points' label layers the document lacks, each under a name no layer of the drawing has.
  private makeLabelLayers(names: Readonly<Record<PointLabel, string>>, seen: Set<string>): void {
    this.existing(this.document.appIds.get(LAYER_APP), () => new AppId(LAYER_APP), (made) => this.document.appIds.add(made));
    this.labelLayers = labelLayersOf(this.document);
    for (const label of POINT_LABELS) {
      if (this.labelLayers[label] !== undefined) continue;
      let name = names[label].replace(UNNAMEABLE, '_');
      while (seen.has(name.toLowerCase())) name += '_';
      seen.add(name.toLowerCase());
      const made = new Layer(name);
      made.handle = this.next();
      markLabelLayer(made, label);
      this.document.layers.add(made);
      this.labelLayers[label] = made;
    }
  }

  /**
   * The user coordinate systems, each named after its two points' numbers, as Pythagoras lists it (`12-15`), or by its place
   * in the file when one of them has no number.
   */
  private systems(): void {
    const systems = this.drawing.objects.filter((o) => o.kind === 'system');
    if (systems.length === 0) return;
    const wanted = new Set(systems.flatMap((o) => [o.from, o.to]));
    const numbers = new Map<number, string | null>();
    for (const o of this.drawing.objects) if (o.kind === 'point' && wanted.has(o.seq)) numbers.set(o.seq, o.number);
    const names = new Set<string>(this.document.ucss.entries().map((u) => u.name.toLowerCase()));
    systems.forEach((o, i) => {
      const [from, to] = [numbers.get(o.from) ?? '', numbers.get(o.to) ?? ''];
      const own = `${from}-${to}`.replace(UNNAMEABLE, '_').trim();
      const name = from === '' || to === '' ? `System ${i + 1}` : own;
      let unique = name;
      for (let n = 2; names.has(unique.toLowerCase()); n++) unique = `${name} (${n})`;
      names.add(unique.toLowerCase());
      const ucs = new UCS(unique);
      ucs.handle = this.next();
      ucs.origin = new XYZ(o.x, o.y, 0);
      ucs.xAxis = new XYZ(Math.cos(o.angle), Math.sin(o.angle), 0);
      ucs.yAxis = new XYZ(-Math.sin(o.angle), Math.cos(o.angle), 0);
      this.document.ucss.add(ucs);
    });
  }

  private lineType(id: number): LineType | null {
    const known = this.lineTypeByStyle.get(id);
    if (known !== undefined) return known;
    const style = this.drawing.lineStyles.find((s) => s.id === id);
    if (style === undefined) {
      this.lineTypeByStyle.set(id, null as unknown as LineType);
      this.notes.push(`line style ${id} is not stored in the drawing (a library style): its lines are solid`);
      return null;
    }
    let name = style.name;
    while (this.lineTypeNames.has(name.toLowerCase())) name += '_';
    this.lineTypeNames.add(name.toLowerCase());
    const type = new LineType(name);
    type.handle = this.next();
    type.description = style.group;
    // Lengths on paper are as long as the current sheet draws them, as a text is high (D7).
    const { elements, off } = onLine(style.shapes, style.period);
    const scale = style.sizeFlag ? 1 : this.paper();
    for (const length of elements) {
      const s = new LineTypeSegment();
      s.length = length * scale;
      type.segments.push(s);
    }
    if (off.length > 0) {
      // What is off the line is drawn once a period, from a block (styles PRD D32).
      const record = this.record(`${name}$LT`);
      this.shapes(off.map((shape) => scaled(shape, scale)), record, colorByBlock, LineWeightType.ByBlock);
      this.existing(this.document.appIds.get(STYLE_APP), () => new AppId(STYLE_APP), (made) => this.document.appIds.add(made));
      writeKeyValues(type, STYLE_APP, { shape: record.name });
    }
    this.document.lineTypes.add(type);
    this.lineTypeByStyle.set(id, type);
    return type;
  }

  private attDefs(block: BlockRecord): void {
    ATTRIBUTE_TAGS.forEach((tag, i) => {
      const def = new AttributeDefinition();
      def.tagName = tag;
      def.prompt = tag;
      def.height = ATTRIBUTE_HEIGHT;
      def.insertPoint = new XYZ(0, -0.6 - i * ATTRIBUTE_HEIGHT, 0);
      def.flags = AttributeFlags.None;
      this.addBlockEntity(def, block);
    });
  }

  private addBlockEntity(entity: Entity, owner: BlockRecord): void {
    entity.layer = this.zero;
    entity.handle = this.next();
    entity.owner = owner;
    this.pendingBlockEntities.push({ entity, owner });
  }

  private block(id: number): BlockRecord {
    const known = this.blockBySymbol.get(id);
    if (known !== undefined) return known;
    const stored: PytSymbol | undefined = this.drawing.symbols.find((s) => s.id === id);
    const library = this.options.library?.items.find((i) => i.kind === 'symbol' && i.id === id);
    let name: string;
    if (stored !== undefined) name = stored.name;
    else if (id >= 0 && id < PYT_BUILTIN_SYMBOLS.length) name = PYT_BUILTIN_SYMBOLS[id];
    else if (library !== undefined) name = library.name;
    else name = `Symbol ${id}`;
    const record = this.record(name);
    this.blockBySymbol.set(id, record);
    // A shape without a colour of its own is black (colour 7) in a symbol with its own colours, and the point's in any other (styles PRD S12).
    if (stored !== undefined) this.shapes(stored.shapes, record, stored.ownColors ? Color.fromIndex(7) : colorByBlock);
    else if (id >= 0 && id < PYT_BUILTIN_SYMBOLS.length) this.builtin(PYT_BUILTIN_SYMBOLS[id], record);
    else if (library !== undefined && library.kind === 'symbol') this.shapes(library.shapes, record, colorByBlock);
    else this.notes.push(`symbol ${id} is a library symbol that was not given: its block has no geometry`);
    this.attDefs(record);
    return record;
  }

  /** A new block of this name, or of one like it when it is taken. */
  private record(wanted: string): BlockRecord {
    const names = new Set(this.document.blockRecords.entries().map((b) => b.name.toLowerCase()));
    let name = wanted;
    while (names.has(name.toLowerCase())) name += '_';
    const record = new BlockRecord(name);
    record.handle = this.next();
    record.blockEntity.handle = this.next();
    record.blockEnd.handle = this.next();
    this.document.blockRecords.add(record);
    return record;
  }

  private line(owner: BlockRecord, x1: number, y1: number, x2: number, y2: number): Line {
    const line = new Line();
    line.startPoint = new XYZ(x1, y1, 0);
    line.endPoint = new XYZ(x2, y2, 0);
    this.addBlockEntity(line, owner);
    return line;
  }

  private solid(owner: BlockRecord, points: readonly (readonly [number, number])[]): Hatch {
    const hatch = new Hatch();
    const path = new HatchBoundaryPath();
    path.storedFlags = BoundaryPathFlags.External;
    for (let i = 0; i < points.length; i++) {
      const edge = new HatchLineEdge();
      edge.start = new XY(points[i][0], points[i][1]);
      edge.end = new XY(points[(i + 1) % points.length][0], points[(i + 1) % points.length][1]);
      path.edges.push(edge);
    }
    hatch.paths.push(path);
    this.solidPattern(hatch);
    this.addBlockEntity(hatch, owner);
    return hatch;
  }

  private builtin(name: string, owner: BlockRecord): void {
    const builtIn = BUILTINS[name];
    if (builtIn === undefined) return;
    const color = builtIn.color === undefined ? colorByBlock : Color.fromIndex(builtIn.color);
    const styled = (entity: Entity): void => {
      entity.color = color;
      entity.lineWeight = builtIn.weight as LineWeightType;
    };
    for (const p of builtIn.shapes) {
      if ('l' in p) styled(this.line(owner, p.l[0], p.l[1], p.l[2], p.l[3]));
      else if ('c' in p) {
        const circle = new Circle();
        circle.center = new XYZ(0, 0, 0);
        circle.radius = p.c;
        styled(circle);
        this.addBlockEntity(circle, owner);
      } else if ('disc' in p) styled(this.disc(owner, p.disc));
      else styled(this.solid(owner, p.f));
    }
  }

  /** A solid disc round the origin, as the export fills FILLED_CIRCLE: one path of two half-circle arc edges. */
  private disc(owner: BlockRecord, radius: number): Hatch {
    const hatch = new Hatch();
    const path = new HatchBoundaryPath();
    path.storedFlags = BoundaryPathFlags.External;
    for (const [start, end] of [[0, Math.PI], [Math.PI, 2 * Math.PI]]) {
      const edge = new HatchArcEdge();
      edge.center = new XY(0, 0);
      edge.radius = radius;
      edge.startAngle = start;
      edge.endAngle = end;
      edge.counterClockWise = true;
      path.edges.push(edge);
    }
    hatch.paths.push(path);
    this.solidPattern(hatch);
    this.addBlockEntity(hatch, owner);
    return hatch;
  }

  private solidPattern(hatch: Hatch): void {
    hatch.isSolid = true;
    hatch.patternType = HatchPatternType.SolidFill;
    hatch.pattern = new HatchPattern('SOLID');
  }

  /**
   * The shapes of a symbol or a line style in its block, as the DWG export draws a symbol: each line at its pen's weight
   * (styles PRD D56; `plain` for a pen without a width) and in its pen's colour, or else in `color`; a filled area solid.
   */
  private shapes(shapes: readonly PythagorasShape[], owner: BlockRecord, color: Color, plain: LineWeightType = weightOf(0)): void {
    for (const shape of shapes) {
      const own = colorOf(shape.kind === 'text' ? shape.color : shape.pen.color) ?? color;
      const styled = (entity: Entity): void => {
        entity.color = own;
        if (shape.kind !== 'text') entity.lineWeight = shape.pen.width === 0 ? plain : weightOf(shape.pen.width);
      };
      if (shape.kind === 'path') {
        for (let i = 0; i + 1 < shape.points.length; i++) styled(this.line(owner, ...shape.points[i], ...shape.points[i + 1]));
      } else if (shape.kind === 'circle' || shape.kind === 'arc') {
        const curve = shape.kind === 'arc' ? new Arc() : new Circle();
        curve.center = new XYZ(shape.center[0], shape.center[1], 0);
        curve.radius = shape.radius;
        if (shape.kind === 'arc') {
          (curve as Arc).startAngle = normalAngle(shape.start);
          (curve as Arc).endAngle = normalAngle(shape.end);
        }
        styled(curve);
        this.addBlockEntity(curve, owner);
      } else if (shape.kind === 'text') {
        const text = new MText();
        text.value = mtextOf(shape.text);
        text.height = shape.height;
        text.insertPoint = new XYZ(shape.at[0], shape.at[1], 0);
        text.alignmentPoint = new XYZ(Math.cos(shape.angle), Math.sin(shape.angle), 0);
        text.attachmentPoint = attachmentOf(shape.across, shape.down);
        text.color = own;
        this.addBlockEntity(text, owner);
      } else {
        // A filled area has no line of its own, so no weight either.
        this.area(owner, shape.outline).color = own;
      }
    }
  }

  /** A solid area with this outline: line edges as the DWG export writes them, or a polyline when a side is an arc. */
  private area(owner: BlockRecord, outline: readonly PythagorasCorner[]): Hatch {
    if (outline.every((corner) => corner[2] === 0)) return this.solid(owner, outline.map(([x, y]) => [x, y] as const));
    const hatch = this.solid(owner, []);
    const edge = new HatchPolylineEdge();
    edge.isClosed = true;
    edge.vertices = outline.map(([x, y, bulge]) => new XYZ(x, y, bulge));
    hatch.paths[0].edges.push(edge);
    return hatch;
  }

  private layerOf(index: number): Layer {
    return this.layerByIndex.get(index) ?? this.zero;
  }

  /** Puts a finished entity in the model space: nothing may change it after this, for `emit` may have stored it. */
  private put(entity: Entity, layer: Layer, pen: PytPen | null, color: PytColor): void {
    entity.layer = layer;
    entity.handle = this.next();
    entity.owner = this.model;
    const c = colorOf(color ?? pen?.color ?? null);
    if (c !== null) entity.color = c;
    if (pen !== null) {
      entity.lineWeight = lineWeightOf(pen);
      if (pen.lineStyle !== null) {
        const type = this.lineTypeByStyle.get(pen.lineStyle);
        if (type !== undefined && type !== null) entity.lineType = type;
      }
    }
    const place = this.places.get(this.model) ?? 0;
    this.places.set(this.model, place + 1);
    this.emit(entity, this.model, place);
  }

  /** Streams the entities of the blocks. */
  blocks(): void {
    for (const { entity, owner } of this.pendingBlockEntities) {
      const place = this.places.get(owner) ?? 0;
      this.places.set(owner, place + 1);
      this.emit(entity, owner, place);
    }
    this.pendingBlockEntities.length = 0;
  }

  /** Streams the model space's entities, in the drawing's order. */
  model_(): void {
    let sheetObjects = 0;
    let planes = 0;
    let paths = 0;
    // The objects that a plane's boundary and a path name, by sequence number.
    const wanted = new Set<number>();
    for (const o of this.drawing.objects) if (o.kind === 'plane' || o.kind === 'path') for (const m of o.kind === 'plane' ? o.boundary : o.members) wanted.add(m);
    const anchors = new Map<number, Anchor>();
    if (wanted.size > 0) for (const o of this.drawing.objects) if ((o.kind === 'point' || o.kind === 'arc' || o.kind === 'line' || o.kind === 'polyline' || o.kind === 'circle') && wanted.has(o.seq)) anchors.set(o.seq, o);
    // A line's heights are those of its two points. Lines often come before their points, so they are looked up here, once all is read.
    const heights = new Map<number, number>();
    for (const o of this.drawing.objects) if (o.kind === 'point') heights.set(o.seq, o.z ?? 0);
    for (const o of this.drawing.objects) {
      // The sheet layout is drawn in the sheet's own metres: carried into the survey, it would sit near the origin.
      if (o.onSheet) {
        sheetObjects++;
        continue;
      }
      switch (o.kind) {
        case 'point':
          this.insert(o);
          break;
        case 'line': {
          const line = new Line();
          const l: PytLine = o;
          // A point that is missing, or has no height, gives 0.
          line.startPoint = new XYZ(l.x1, l.y1, heights.get(l.fromPoint) ?? 0);
          line.endPoint = new XYZ(l.x2, l.y2, heights.get(l.toPoint) ?? 0);
          this.put(line, this.layerOf(l.layer), l.pen, null);
          break;
        }
        case 'polyline':
          this.polyline(o);
          break;
        case 'arc':
          this.arc(o);
          break;
        case 'circle':
          this.circle(o);
          break;
        case 'system':
          // A table entry, not an entity: `systems` made it.
          break;
        case 'text':
          this.text(o);
          break;
        case 'textBox':
          this.textBox(o);
          break;
        case 'label':
          this.label(o);
          break;
        case 'plane':
          if (!this.plane(o, anchors)) planes++;
          break;
        case 'path':
          if (!this.path(o, anchors)) paths++;
          break;
      }
    }
    if (sheetObjects > 0) this.notes.push(`${sheetObjects} objects of the sheet layout (frames, legend, scale box) are not carried over`);
    if (planes > 0) this.notes.push(`${planes} planes are not carried over: their boundaries could not be resolved`);
    if (paths > 0) this.notes.push(paths === 1 ? '1 path is not carried over: its points could not be found' : `${paths} paths are not carried over: their points could not be found`);
    for (const [group, count] of Object.entries(this.drawing.unread)) {
      const named = UNREAD_KINDS[group];
      const what = named === undefined ? `${count === 1 ? 'object' : 'objects'} of kind ${group}` : count === 1 ? named[0] : named[1];
      this.notes.push(`${count} ${what} ${count === 1 ? 'is' : 'are'} not carried over`);
    }
    this.document.header.handleSeed = this.handle;
  }

  /**
   * The line that runs along the objects that `members` names, in their order: as points, an arc sampled between its ends, and
   * as corners, an arc a bulge on the corner it starts from.
   */
  private along(members: readonly number[], anchors: ReadonlyMap<number, Anchor>): { ring: [number, number][]; corners: Corner[] } {
    const ring: [number, number][] = [];
    const corners: Corner[] = [];
    const add = (x: number, y: number): void => {
      const last = ring[ring.length - 1];
      if (last === undefined || Math.hypot(last[0] - x, last[1] - y) > 1e-9) ring.push([x, y]);
    };
    const corner = (x: number, y: number): { bulge: number } => {
      const last = corners[corners.length - 1];
      if (last !== undefined && Math.hypot(last.x - x, last.y - y) <= 1e-9) return last;
      const made = { x, y, bulge: 0 };
      corners.push(made);
      return made;
    };
    for (const member of members) {
      const a = anchors.get(member);
      if (a === undefined) continue;
      if (a.kind === 'point') {
        add(a.x, a.y);
        corner(a.x, a.y);
        continue;
      }
      if (a.kind === 'circle') {
        // All of a boundary, as two halves.
        for (const side of [1, -1]) {
          corner(a.x + side * a.radius, a.y).bulge = 1;
          for (let i = 0; i < CIRCLE_SAMPLES / 2; i++) {
            const t = (2 * Math.PI * i) / CIRCLE_SAMPLES;
            add(a.x + side * a.radius * Math.cos(t), a.y + side * a.radius * Math.sin(t));
          }
        }
        continue;
      }
      let pieces: [number, number][];
      let sweep = 0;
      if (a.kind === 'arc') {
        if (a.startAngle === null || a.endAngle === null) continue;
        sweep = a.endAngle - a.startAngle;
        if (sweep <= 0) sweep += 2 * Math.PI;
        pieces = [];
        for (let i = 0; i <= ARC_SAMPLES; i++) {
          const t = a.startAngle + (sweep * i) / ARC_SAMPLES;
          pieces.push([a.x + a.radius * Math.cos(t), a.y + a.radius * Math.sin(t)]);
        }
      } else if (a.kind === 'line') pieces = [[a.x1, a.y1], [a.x2, a.y2]];
      else pieces = a.vertices.map((v) => [v.x, v.y] as [number, number]);
      const last = ring[ring.length - 1];
      const end = pieces[pieces.length - 1];
      const reversed = last !== undefined && Math.hypot(last[0] - pieces[0][0], last[1] - pieces[0][1]) > Math.hypot(last[0] - end[0], last[1] - end[1]);
      if (reversed) pieces.reverse();
      for (const [x, y] of pieces) add(x, y);
      if (a.kind === 'arc') {
        // Counter-clockwise from its start, so clockwise when the boundary runs it backwards.
        const [head, tail] = [pieces[0], pieces[pieces.length - 1]];
        corner(head[0], head[1]).bulge = (reversed ? -1 : 1) * Math.tan(sweep / 4);
        corner(tail[0], tail[1]);
      } else for (const [x, y] of pieces) corner(x, y);
    }
    return { ring, corners };
  }

  /** A plane as a solid HATCH over its boundary. */
  private plane(plane: PytPlane, anchors: ReadonlyMap<number, Anchor>): boolean {
    const { ring, corners } = this.along(plane.boundary, anchors);
    if (ring.length < 3) return false;
    const hatch = new Hatch();
    const path = new HatchBoundaryPath();
    path.storedFlags = BoundaryPathFlags.External;
    for (let i = 0; i < ring.length; i++) {
      const edge = new HatchLineEdge();
      edge.start = new XY(ring[i][0], ring[i][1]);
      edge.end = new XY(ring[(i + 1) % ring.length][0], ring[(i + 1) % ring.length][1]);
      path.edges.push(edge);
    }
    hatch.paths.push(path);
    hatch.isSolid = true;
    hatch.patternType = HatchPatternType.SolidFill;
    this.put(hatch, this.layerOf(plane.layer), null, plane.pen.color);
    // Its outline, drawn over its fill as the DWG export draws it (styles PRD D52).
    if (plane.outline !== null) this.chain(corners, true, plane.layer, plane.outline);
    return true;
  }

  /** A path as the DWG export draws it: an open polyline, without a fill (docs/mercator_old_pythagoras_PRD.md F10). */
  private path(path: PytPath, anchors: ReadonlyMap<number, Anchor>): boolean {
    const { corners } = this.along(path.members, anchors);
    return this.chain(corners, false, path.layer, path.pen);
  }

  /**
   * A polyline over corners, in the pen's colour and as heavy as its width (a width of 10 is 0.09 mm here, not ByLayer as a
   * line's). One that comes back to its start closes on it.
   */
  private chain(corners: readonly Corner[], closed: boolean, layer: number, pen: PytPen): boolean {
    const first = corners[0];
    const last = corners[corners.length - 1];
    const back = corners.length > 2 && Math.hypot(first.x - last.x, first.y - last.y) <= 1e-9;
    const kept = back ? corners.slice(0, -1) : corners;
    if (kept.length < 2) return false;
    const polyline = new LwPolyline();
    for (const c of kept) {
      const vertex = new LwPolylineVertex(new XY(c.x, c.y));
      vertex.bulge = c.bulge;
      polyline.vertices.push(vertex);
    }
    polyline.isClosed = closed || back;
    polyline.lineWeight = weightOf(pen.width);
    const type = pen.lineStyle === null ? undefined : this.lineTypeByStyle.get(pen.lineStyle);
    if (type) polyline.lineType = type;
    this.put(polyline, this.layerOf(layer), null, pen.color);
    return true;
  }

  private insert(p: PytPoint): void {
    const block = this.block(p.symbol);
    const insert = new Insert();
    insert.block = block;
    // The height too, which the export leaves out when its "Objecten in 2D" is on: Pythagoras reads a point's Z here alone,
    // and takes 0 as none (docs/mercator_pythagoras_PRD.md F4, F5, D3).
    insert.insertPoint = new XYZ(p.x, p.y, p.z ?? 0);
    // The symbols are drawn turned by the drawing's rotation, then by the point's own angle.
    insert.rotation = (((p.angle + this.drawing.rotation) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    if (Number.isFinite(p.scaleX) && p.scaleX !== 0) insert.xScale = p.scaleX;
    if (Number.isFinite(p.scaleY) && p.scaleY !== 0) insert.yScale = p.scaleY;
    const layer = this.layerOf(p.layer);
    // A point without a number has an empty one, which makes it a survey point all the same; one without a height has no `Z`
    // (docs/mercator_surveying_PRD.md D1, D2).
    const values: Record<string, string | null> = { Pointnumber: p.number ?? '', Comment: p.code, Z: p.z === null ? null : heightText(p.z) };
    ATTRIBUTE_TAGS.forEach((tag, i) => {
      const value = values[tag];
      if (value === null || value === undefined) return;
      const attribute = new AttributeEntity();
      attribute.tagName = tag;
      attribute.value = value;
      attribute.height = ATTRIBUTE_HEIGHT;
      attribute.insertPoint = new XYZ(p.x, p.y - 0.6 - i * ATTRIBUTE_HEIGHT, 0);
      const label = pointLabelOf(tag);
      attribute.layer = (label === null ? undefined : this.labelLayers[label]) ?? layer;
      attribute.handle = this.next();
      attribute.owner = insert;
      insert.attributes.push(attribute);
    });
    // Last, with its attributes on it: the app's import stores an entity the moment it gets it.
    this.put(insert, layer, null, p.color);
  }

  /**
   * A polyline. One that ends where it starts is a closed one without its last vertex, as the DWG export writes it: 1,228
   * of the 1,230 rings of a survey (S12).
   */
  private polyline(p: PytPolyline): void {
    const first = p.vertices[0];
    const last = p.vertices[p.vertices.length - 1];
    const ring = p.vertices.length >= 4 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-9;
    const kept = ring ? p.vertices.slice(0, -1) : p.vertices;
    const heights = vertexHeights(p.vertices).slice(0, kept.length);
    const layer = this.layerOf(p.layer);
    // Level corners make a flat polyline at their height, other corners a 3D one (docs/mercator_leftovers_PRD.md D7).
    if (heights.every((h) => Math.abs(h - heights[0]) < LEVEL)) {
      const flat = new LwPolyline();
      for (const v of kept) flat.vertices.push(new LwPolylineVertex(new XY(v.x, v.y)));
      flat.isClosed = ring;
      flat.elevation = heights[0];
      this.put(flat, layer, p.pen, null);
      return;
    }
    const solid = new Polyline3D();
    kept.forEach((v, i) => {
      const vertex = new Vertex3D();
      vertex.location = new XYZ(v.x, v.y, heights[i]);
      vertex.layer = layer;
      vertex.handle = this.next();
      vertex.owner = solid;
      solid.vertices.push(vertex);
    });
    if (ring) solid.setFlags(PolylineFlags.ClosedPolylineOrClosedPolygonMeshInM);
    const seqend = new Seqend();
    seqend.layer = layer;
    seqend.handle = this.next();
    seqend.owner = solid;
    solid.seqend = seqend;
    this.put(solid, layer, p.pen, null);
  }

  private arc(a: PytArc): void {
    if (a.startAngle === null || a.endAngle === null) return;
    const arc = new Arc();
    arc.center = new XYZ(a.x, a.y, 0);
    arc.radius = a.radius;
    arc.startAngle = a.startAngle;
    arc.endAngle = a.endAngle;
    this.put(arc, this.layerOf(a.layer), a.pen, null);
  }

  private circle(c: PytCircle): void {
    const circle = new Circle();
    circle.center = new XYZ(c.x, c.y, 0);
    circle.radius = c.radius;
    this.put(circle, this.layerOf(c.layer), c.pen, null);
  }

  /**
   * A text as the DWG export writes it (S12, measured on two surveys, 49 texts): an MTEXT centred on its point, its
   * height the size on paper (0.18875 mm per unit) over the current sheet's scale, and its angle turned half a turn when it
   * would read upside down on the sheet, which is turned by the drawing's rotation.
   */
  private text(t: PytText): void {
    const angle = Math.abs(signedAngle(t.angle - this.drawing.rotation)) > Math.PI / 2 ? t.angle + Math.PI : t.angle;
    this.put(this.centred(t.text, t.x, t.y, t.size, angle), this.layerOf(t.layer), null, t.color);
  }

  /**
   * An automatic label as the text it shows, as the DWG export writes one (S12, 374 labels of two surveys): centred on its
   * place, along its own angle or else the drawing's, never turned half a turn. Black, or no colour, is index 7: black on
   * paper, as the export writes it. The text is the one the file stores, not worked out again from the labelled object.
   */
  private label(l: PytLabel): void {
    const text = this.centred(l.text, l.x, l.y, l.size, l.angle ?? this.drawing.rotation);
    if (l.color === null || l.color === 0) text.color = Color.fromIndex(7);
    this.put(text, this.layerOf(l.layer), null, l.color === 0 ? null : l.color);
  }

  /**
   * A text box as the DWG export writes one (docs/mercator_pythagoras_PRD.md F13, measured on one box): an MTEXT as wide as
   * the box, held at the box's own anchor, its text in the first run's size and the other sizes and styles inside it. Under a
   * top anchor the first line hangs its ascent down, where an MTEXT hangs its height, so it goes down by the difference. A
   * table's cells become its rows' lines, tabs between them. A box has no angle of its own: it lies along the sheet.
   */
  private textBox(box: PytTextBox): void {
    const size = box.rows.flat(2)[0]?.size;
    if (size === undefined) return;
    const text = new MText();
    text.height = size * TEXT_HEIGHT_PER_SIZE * this.paper();
    text.value = box.rows.map((row) => row.map((cell) => cell.map((run) => this.styled(run, size)).join('')).join('\t')).join('\\P');
    text.rectangleWidth = box.width * this.paper();
    text.attachmentPoint = attachmentOf(box.across, box.down);
    const angle = this.drawing.rotation;
    const drop = box.down === 2 ? Math.max(0, box.ascent * this.paper() - text.height) : 0;
    text.insertPoint = new XYZ(box.x + drop * Math.sin(angle), box.y - drop * Math.cos(angle), 0);
    text.alignmentPoint = new XYZ(Math.cos(angle), Math.sin(angle), 0);
    this.put(text, this.layerOf(box.layer), null, null);
  }

  /** A run as an MTEXT's inline codes, in a group of its own when it is bold, italic, underlined or of another size. */
  private styled(run: PytRun, size: number): string {
    const codes = [
      run.bold || run.italic ? `\\f${run.font ?? 'Arial'}|b${run.bold ? 1 : 0}|i${run.italic ? 1 : 0};` : '',
      run.size === size ? '' : `\\H${+(run.size * TEXT_HEIGHT_PER_SIZE * this.paper()).toFixed(6)};`,
      run.underlined ? '\\L' : '',
    ].join('');
    return codes === '' ? mtextOf(run.text) : `{${codes}${mtextOf(run.text)}}`;
  }

  /** How much a length on paper is in the model: the current sheet's scale, turned round. */
  private paper(): number {
    const sheet = this.drawing.sheets[this.drawing.currentSheet];
    return 1 / (sheet !== undefined && sheet.scale > 0 ? sheet.scale : DEFAULT_SHEET_SCALE);
  }

  /** A text centred on (x, y), as high as Pythagoras draws a text of `size` on the current sheet, along `angle`. */
  private centred(value: string, x: number, y: number, size: number, angle: number): MText {
    const text = new MText();
    text.value = mtextOf(value);
    text.insertPoint = new XYZ(x, y, 0);
    text.height = size * TEXT_HEIGHT_PER_SIZE * this.paper();
    text.attachmentPoint = AttachmentPointType.MiddleCenter;
    text.alignmentPoint = new XYZ(Math.cos(angle), Math.sin(angle), 0);
    return text;
  }
}

function problemNotes(drawing: PythagorasDrawing, notes: string[]): void {
  if (drawing.problems.length === 0) return;
  notes.push(`${drawing.problems.length} problems while reading: ${drawing.problems.slice(0, 5).map((p) => p.message).join('; ')}`);
}

/** The drawing in a file of either format: the one of Pythagoras 15 and later, or the older one. */
const parse = (bytes: Uint8Array): PythagorasDrawing => (isOldPythagorasDrawing(bytes) ? parseOldPythagorasDrawing(bytes) : parsePythagorasDrawing(bytes));

/**
 * Reads a Pythagoras drawing into a document, as its DWG export would build it. Every entity has an owner, a layer and a
 * handle (from 0x100; the header's handle seed is the next free one). Whatever does not carry over is listed in `notes`.
 */
export function readPythagorasDrawing(bytes: Uint8Array, options: PytReadOptions = {}): PytReadResult {
  const drawing = parse(bytes);
  const builder = new Builder(drawing, options, (entity, owner) => {
    owner.entities.push(entity);
  });
  builder.head();
  builder.blocks();
  builder.model_();
  problemNotes(drawing, builder.notes);
  return { document: builder.document, notes: builder.notes };
}

/**
 * The same, as a stream: `begin(document)` once the tables and blocks exist, then `entity(entity, owner, place)` for each
 * entity, the blocks' first and the model space's after (`place` counts per owner), as `streamDxf` does. The entities are not
 * kept in the document.
 */
export function streamPyt(bytes: Uint8Array, stream: EntityStream, options: PytReadOptions = {}): PytReadResult {
  const drawing = parse(bytes);
  const builder = new Builder(drawing, options, (entity, owner, place) => {
    stream.entity(entity, owner, place);
  });
  builder.head();
  stream.begin(builder.document);
  builder.blocks();
  builder.model_();
  problemNotes(drawing, builder.notes);
  return { document: builder.document, notes: builder.notes };
}
