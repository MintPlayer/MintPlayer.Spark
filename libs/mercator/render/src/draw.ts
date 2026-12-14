import {
  Arc, AttributeDefinition, AttributeFlags, BlockRecord, CadDocument, CadWipeoutBase, Circle, Color, Dimension, Ellipse, Entity, Face3D, Hatch,
  HatchArcEdge, HatchEllipseEdge, HatchLineEdge, HatchPolylineEdge, HatchSplineEdge, Insert, Layer, LayerFlags, Leader, Line,
  LineType, LineWeightType, LwPolyline, LwPolylineFlags, MLine, MLineFlags, MText, MultiLeader, Point, PolyfaceMesh, Polyline, Polyline2D,
  Polyline3D, PolylineFlags, Ray, Solid, Spline, SplineFlags, TextEntity, TextHorizontalAlignment, TextVerticalAlignmentType,
  STYLE_APP, VertexFlags, Viewport, Wipeout, XLine, XYZ, readKeyValues, type CadObject, type Transparency, type XDataValue,
} from '@mintplayer/mercator-cad';
import { dashedFamily } from './hatch';
import { DEFAULT_DRAWING_SCALE, LinetypeTable, type DisplayMode, type LinetypeRecord } from './linetypes';
import { FIXED_GLYPHS, type GlyphSource, layoutLine } from './text';

/**
 * How the library's entities become what the renderer draws (D16, D32, D33): segments, arcs, points, glyphs and fills,
 * in world coordinates, each with its style. The scene builder, an entity's box and snapping all take them through a
 * {@link DrawSink}, so they share one geometry.
 *
 * - 2D entities live in their object coordinate system (OCS): the normal's arbitrary axes, as DXF defines them. A normal
 *   of −Z (a mirrored arc, say) is a mirror in X.
 * - An INSERT draws its block's entities through its transform: insertion point, rotation, scale, the block's base
 *   point, and its rows and columns. A dimension, a table and a multileader's block draw the same way.
 * - Colour, linetype and layer follow AutoCAD: ByLayer takes the layer's, ByBlock the INSERT's, and an entity of a block
 *   on layer 0 takes the INSERT's layer.
 */

export type Rgb = readonly [r: number, g: number, b: number];
export type Vec2 = readonly [x: number, y: number];

/**
 * What a primitive is drawn with. `layer` indexes {@link DrawContext.layers}, -1 for none; `byLayer` marks a colour the
 * layer sets. `top` is the layer of the model-space entity it comes from, the INSERT's for a block's content: freezing
 * that layer hides it too (PRD §5.21).
 */
export interface DrawStyle {
  rgb: Rgb;
  linetype: number;
  /**
   * Its lineweight in millimetres, ByLayer, ByBlock and Default resolved as AutoCAD does (styles PRD D55); 0 is the
   * thinnest line.
   */
  weight: number;
  /** What its linetype's pattern is scaled by: its own linetype scale times the drawing's `$LTSCALE` (D55). */
  pattern: number;
  layer: number;
  byLayer: boolean;
  top: number;
}

/**
 * Which primitives a drawing sends, by the drawing's own layer state (PRD §5.21): the shown ones (the default), all of
 * them (boxes, and the viewer's scenes, whose layer state the GPU applies), or the hidden ones alone (a raster draws them
 * first, under the shown ones).
 */
export type LayerMode = 'shown' | 'all' | 'hidden';

/**
 * One family of a hatch pattern's lines, as the shader draws it: an angle in world radians and a spacing in world units.
 * A print-size family (styles PRD D4) also gives its spacing on paper, `mm`, and the display mode it is shown in
 * (D31): the shader then takes the spacing from those, and `spacing` keeps the drawing's size for the pattern's phase.
 */
export interface FillPattern {
  angle: number;
  spacing: number;
  mm?: number;
  display?: DisplayMode;
}

/** Where drawing goes. `dist` is the distance along the entity where a linetype's pattern stands at the start. */
export interface DrawSink {
  /** `chord`: a piece of a curve drawn as chords (an ellipse, a spline, a fill's edge), whose ends are not the curve's. */
  segment(a: Vec2, b: Vec2, dist: number, style: DrawStyle, chord?: boolean): void;
  /** An arc from `start`, sweeping `sweep` radians: positive counter-clockwise, negative clockwise. */
  arc(center: Vec2, radius: number, start: number, sweep: number, dist: number, style: DrawStyle): void;
  point(at: Vec2, style: DrawStyle): void;
  /** A glyph: its origin on the baseline, its height, rotation and width factor, and its cell in the glyph source. */
  glyph(at: Vec2, height: number, rotation: number, width: number, index: number, style: DrawStyle): void;
  /**
   * A filled area: the first loop is its boundary, the others holes, as flat x, y pairs. Null pattern: solid. `alpha`: its
   * opacity when the drawing sets one (a shading, a background colour), else the default: a solid is a light wash, a
   * pattern's lines are opaque.
   */
  fill(loops: number[][], style: DrawStyle, pattern: FillPattern | null, alpha?: number): void;
  /**
   * A block drawn through `matrix` (an INSERT's, a dimension's), offered whole before its entities: true when the sink
   * took it, and its entities are not drawn. An import's boxes take a block's box this way, its entities being out of
   * memory (D33).
   */
  block?(record: BlockRecord, matrix: Matrix): boolean;
  /**
   * What a line style's symbol draws (a complex linetype's geometry along a path) is given between `shape(true)` and
   * `shape(false)`, so a sink can tell it from the path itself.
   */
  shape?(inside: boolean): void;
}

/** A 2D affine transform: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

const apply = (m: Matrix, x: number, y: number): Vec2 => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
const rotate = (angle: number): Matrix => [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
const scale = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];

/**
 * The OCS of a normal, projected onto the XY plane, with the elevation along the normal. DXF's arbitrary axis algorithm:
 * the X axis is Wy × N when the normal is within 1/64 of the Z axis, else Wz × N; the Y axis is N × X.
 */
export function ocs(normal: XYZ, elevation = 0): Matrix {
  const length = Math.hypot(normal.x, normal.y, normal.z) || 1;
  const n = [normal.x / length, normal.y / length, normal.z / length];
  if (n[0] === 0 && n[1] === 0 && n[2] === 1 && elevation === 0) return IDENTITY;
  const near = Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64;
  // Wy × N, or Wz × N.
  let ax = near ? [n[2], 0, -n[0]] : [-n[1], n[0], 0];
  const al = Math.hypot(ax[0], ax[1], ax[2]);
  ax = [ax[0] / al, ax[1] / al, ax[2] / al];
  const ay = [n[1] * ax[2] - n[2] * ax[1], n[2] * ax[0] - n[0] * ax[2], n[0] * ax[1] - n[1] * ax[0]];
  return [ax[0], ax[1], ay[0], ay[1], n[0] * elevation, n[1] * elevation];
}

export interface DrawOptions {
  /** The glyphs text is laid out with: the atlas when rendering, fixed metrics (the default) for boxes and snapping. */
  glyphs?: GlyphSource;
  background?: 'dark' | 'light';
  /** Hatch pattern spacing in drawing units per unit of a hatch's scale, for patterns without lines of their own. */
  hatchSpacing?: number;
  /**
   * The INSERTs of print-size symbol blocks (styles PRD D4, D31) are left out of the tiles: the app draws them as GPU
   * instances (`Renderer.setSymbolInstances`), which follow the display modes. Rasters and exports leave it off.
   */
  instanceSymbols?: boolean;
}

/**
 * What drawing needs of a document: its layers by index, its linetypes for the shader, and the options. Built once per
 * document (the head, D33); block contents are read from the block records, so whatever of them is loaded is drawn.
 */
export class DrawContext {
  readonly layers: Layer[] = [];
  readonly linetypes: LinetypeTable;
  /** The drawing's `$LTSCALE`, which every linetype's pattern is scaled by (styles PRD D55). */
  readonly lineTypeScale: number;
  readonly background: 'dark' | 'light';
  readonly glyphs: GlyphSource;
  private readonly layerIndex = new Map<Layer, number>();
  private readonly layer0: Layer | null;

  constructor(readonly document: CadDocument, readonly options: DrawOptions = {}) {
    this.background = options.background ?? 'dark';
    this.glyphs = options.glyphs ?? FIXED_GLYPHS;
    for (const layer of document.layers.entries()) {
      this.layerIndex.set(layer, this.layers.length);
      this.layers.push(layer);
    }
    this.layer0 = document.layer('0');
    this.linetypes = new LinetypeTable(document.lineTypes.entries().map(linetypeRecord));
    const ltScale = document.header.lineTypeScale;
    this.lineTypeScale = Number.isFinite(ltScale) && ltScale > 0 ? ltScale : 1;
  }

  /**
   * The layer's index, or -1 for none. A layer the document gained after this context was made is indexed when first
   * met, after the others, so its state still hides what it holds (§5.24).
   */
  indexOf(layer: Layer | null): number {
    if (layer === null) return -1;
    let index = this.layerIndex.get(layer);
    if (index === undefined) {
      index = this.layers.length;
      this.layerIndex.set(layer, index);
      this.layers.push(layer);
    }
    return index;
  }

  /** Whether a layer hides what is on it: off or frozen. */
  hidden(layer: Layer | null): boolean {
    return layer !== null && (!layer.isOn || this.frozen(layer));
  }

  /** Whether a layer is frozen, which hides a block's whole content when it is its INSERT's. */
  frozen(layer: Layer | null): boolean {
    return layer !== null && (layer.layerFlags & LayerFlags.Frozen) !== 0;
  }

  /** Whether a layer is locked. */
  locked(layer: Layer | null): boolean {
    return layer !== null && (layer.layerFlags & LayerFlags.Locked) !== 0;
  }

  /** Whether the drawing's own layer state hides a primitive: its layer off or frozen, or its top-level layer frozen. */
  hides(style: DrawStyle): boolean {
    return this.hidden(this.layers[style.layer] ?? null) || this.frozen(this.layers[style.top] ?? null);
  }

  /** A colour as RGB, ACI 7 following the background as in AutoCAD. Null for ByLayer and ByBlock. */
  rgbOf(color: Color): Rgb | null {
    if (color.isByLayer || color.isByBlock) return null;
    if (color.isTrueColor) return [color.r, color.g, color.b];
    if (color.index === 7) return this.background === 'dark' ? [255, 255, 255] : [0, 0, 0];
    return [color.rgbAt(0), color.rgbAt(1), color.rgbAt(2)];
  }

  get layerZero(): Layer | null {
    return this.layer0;
  }
}

// What an INSERT passes to the entities of its block: its transform, what ByBlock and layer 0 resolve to, and the
// top-level entity's layer.
interface Parent {
  matrix: Matrix;
  layer: Layer | null;
  style: DrawStyle | null;
  linetype: LineType | null;
  top: Layer | null;
  depth: number;
  // The blocks being drawn, outermost first: a block that inserts itself is drawn once.
  blocks: BlockRecord[];
}

const TOP: Parent = { matrix: IDENTITY, layer: null, style: null, linetype: null, top: null, depth: 0, blocks: [] };

/** Draws one entity of a block record (model space, a layout, a block definition) into the sink. */
export function drawEntity(entity: Entity, sink: DrawSink, context: DrawContext, mode: LayerMode = 'shown'): void {
  const target = mode === 'all' ? sink : new LayerFilter(sink, context, mode === 'hidden');
  draw(entity, context.linetypes.hasShapes ? new ShapeSink(target, context) : target, context, TOP);
}

/** A linetype record as the table takes it: its elements, and Mercator's own keys on it (styles PRD D4, D25, D32). */
function linetypeRecord(lineType: LineType): LinetypeRecord {
  const item = readKeyValues(lineType, STYLE_APP);
  return {
    name: lineType.name,
    elements: lineType.segments.map((s) => s.length),
    size: item.get('size') === 'print' ? 'print' : 'world',
    printScale: numberOf(item, 'printScale'),
    display: displayOf(item.get('display')),
    shape: typeof item.get('shape') === 'string' ? (item.get('shape') as string) : undefined,
  };
}

const numberOf = (item: ReadonlyMap<string, XDataValue>, key: string): number | undefined => {
  const value = item.get(key);
  return typeof value === 'number' && value > 0 ? value : undefined;
};

const displayOf = (value: XDataValue | undefined): DisplayMode | undefined =>
  value === 'printed' || value === 'fixed' || value === 'printedMin' ? value : undefined;

// The most instances of a linetype's geometry along one primitive: a path this long for its period is not drawn with them.
const MAX_SHAPES = 5000;

/**
 * Draws a complex linetype's off-line geometry (D32): its block once per period along every primitive whose linetype has
 * one, placed at the start of each period and turned along the path. The primitive itself still goes to the sink, for its
 * dashes. The geometry goes in as ordinary entities with the continuous linetype, so it is clipped, filtered by layer and
 * cut into tiles like any other. Not used for boxes: the geometry stays within a period of the path it follows.
 */
class ShapeSink implements DrawSink {
  readonly block?: (record: BlockRecord, matrix: Matrix) => boolean;

  constructor(private readonly sink: DrawSink, private readonly context: DrawContext) {
    if (sink.block) this.block = (record, matrix) => sink.block!(record, matrix);
  }

  // The period and the geometry follow the line's linetype factor, as its dashes do (styles PRD D55).
  segment(a: Vec2, b: Vec2, dist: number, style: DrawStyle, chord?: boolean): void {
    this.sink.segment(a, b, dist, style, chord);
    const shape = this.context.linetypes.shape(style.linetype);
    if (!shape) return;
    const period = shape.period * style.pattern;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length === 0 || length / period > MAX_SHAPES) return;
    const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    for (let at = Math.ceil(dist / period - 1e-9) * period - dist; at < length - 1e-9; at += period) {
      this.place(shape.block, a[0] + dx * Math.max(at, 0), a[1] + dy * Math.max(at, 0), dx, dy, style);
    }
  }

  arc(center: Vec2, radius: number, start: number, sweep: number, dist: number, style: DrawStyle): void {
    this.sink.arc(center, radius, start, sweep, dist, style);
    const shape = this.context.linetypes.shape(style.linetype);
    if (!shape) return;
    const period = shape.period * style.pattern;
    const length = radius * Math.abs(sweep);
    if (length === 0 || length / period > MAX_SHAPES) return;
    const direction = Math.sign(sweep);
    for (let at = Math.ceil(dist / period - 1e-9) * period - dist; at < length - 1e-9; at += period) {
      const angle = start + (direction * Math.max(at, 0)) / radius;
      this.place(shape.block, center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle), -direction * Math.sin(angle), direction * Math.cos(angle), style);
    }
  }

  point(at: Vec2, style: DrawStyle): void {
    this.sink.point(at, style);
  }

  glyph(at: Vec2, height: number, rotation: number, width: number, index: number, style: DrawStyle): void {
    this.sink.glyph(at, height, rotation, width, index, style);
  }

  fill(loops: number[][], style: DrawStyle, pattern: FillPattern | null, alpha?: number): void {
    this.sink.fill(loops, style, pattern, alpha);
  }

  /** One period's geometry at (x, y), its X axis along (dx, dy), scaled by the line's linetype factor. */
  private place(name: string, x: number, y: number, dx: number, dy: number, style: DrawStyle): void {
    const record = this.context.document.blockRecords.get(name);
    if (!record) return;
    const base = record.begin.basePoint;
    const s = style.pattern;
    const matrix = multiply([dx * s, dy * s, -dy * s, dx * s, x, y], translate(-base.x, -base.y));
    const layer = this.context.layers[style.layer] ?? null;
    const top = this.context.layers[style.top] ?? null;
    this.sink.shape?.(true);
    block(record, matrix, this.sink, this.context, { ...TOP, top }, layer, { ...style, linetype: 0 }, null);
    this.sink.shape?.(false);
  }
}

/**
 * The box of a block's contents through `matrix` (an INSERT's), as the drawing code draws them: the block's own entities,
 * a place mark left out. Null when it draws nothing. Hidden layers count: a box is geometry.
 */
export function blockBounds(record: BlockRecord, matrix: Matrix, context: DrawContext, box = new BoundsSink()): [number, number, number, number] | null {
  block(record, matrix, box, context, TOP, null, null, null);
  return box.bounds();
}

/** An entity's box, from what it draws, or null when it draws nothing. Hidden layers count: a box is geometry. */
export function entityBounds(entity: Entity, context: DrawContext, box = new BoundsSink()): [number, number, number, number] | null {
  draw(entity, box, context, TOP);
  return box.bounds();
}

/** Passes on the primitives the drawing's layer state shows, or those it hides (PRD §5.21). */
class LayerFilter implements DrawSink {
  readonly block?: (record: BlockRecord, matrix: Matrix) => boolean;

  constructor(private readonly sink: DrawSink, private readonly context: DrawContext, private readonly hidden: boolean) {
    if (sink.block) this.block = (record, matrix) => sink.block!(record, matrix);
    if (sink.shape) this.shape = (inside) => sink.shape!(inside);
  }

  readonly shape?: (inside: boolean) => void;

  private passes(style: DrawStyle): boolean {
    return this.context.hides(style) === this.hidden;
  }

  segment(a: Vec2, b: Vec2, dist: number, style: DrawStyle, chord?: boolean): void {
    if (this.passes(style)) this.sink.segment(a, b, dist, style, chord);
  }

  arc(center: Vec2, radius: number, start: number, sweep: number, dist: number, style: DrawStyle): void {
    if (this.passes(style)) this.sink.arc(center, radius, start, sweep, dist, style);
  }

  point(at: Vec2, style: DrawStyle): void {
    if (this.passes(style)) this.sink.point(at, style);
  }

  glyph(at: Vec2, height: number, rotation: number, width: number, index: number, style: DrawStyle): void {
    if (this.passes(style)) this.sink.glyph(at, height, rotation, width, index, style);
  }

  fill(loops: number[][], style: DrawStyle, pattern: FillPattern | null, alpha?: number): void {
    if (this.passes(style)) this.sink.fill(loops, style, pattern, alpha);
  }
}

/** A sink that only grows a box. A glyph counts as a square of 1.5 heights around its origin. */
export class BoundsSink implements DrawSink {
  minX = Infinity;
  minY = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;

  add(x: number, y: number, r = 0): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x - r < this.minX) this.minX = x - r;
    if (y - r < this.minY) this.minY = y - r;
    if (x + r > this.maxX) this.maxX = x + r;
    if (y + r > this.maxY) this.maxY = y + r;
  }

  segment(a: Vec2, b: Vec2): void {
    this.add(a[0], a[1]);
    this.add(b[0], b[1]);
  }

  arc(center: Vec2, radius: number, start: number, sweep: number): void {
    const from = sweep >= 0 ? start : start + sweep;
    const span = Math.abs(sweep);
    this.add(center[0] + radius * Math.cos(from), center[1] + radius * Math.sin(from));
    this.add(center[0] + radius * Math.cos(from + span), center[1] + radius * Math.sin(from + span));
    // The quadrant points the arc passes.
    for (let k = Math.ceil(from / (Math.PI / 2)); k * (Math.PI / 2) <= from + span; k++) {
      this.add(center[0] + radius * Math.cos(k * (Math.PI / 2)), center[1] + radius * Math.sin(k * (Math.PI / 2)));
    }
  }

  point(at: Vec2): void {
    this.add(at[0], at[1]);
  }

  glyph(at: Vec2, height: number): void {
    this.add(at[0], at[1], height * 1.5);
  }

  fill(loops: number[][]): void {
    for (const loop of loops) for (let i = 0; i < loop.length; i += 2) this.add(loop[i], loop[i + 1]);
  }

  bounds(): [number, number, number, number] | null {
    return this.minX <= this.maxX ? [this.minX, this.minY, this.maxX, this.maxY] : null;
  }
}

// The deepest nesting of blocks drawn; deeper inserts are left out.
const MAX_DEPTH = 16;

// Which primitives go out is the sink's to decide (`LayerFilter`, by each primitive's style): an INSERT on a layer that is
// merely off still draws what its block has on other layers.
function draw(entity: Entity, sink: DrawSink, context: DrawContext, parent: Parent): void {
  if (entity.isInvisible) return;
  const layer = entity.layer === null || (entity.layer === context.layerZero && parent.layer !== null) ? parent.layer ?? entity.layer : entity.layer;
  const name = entity.lineType?.name.toUpperCase();
  const linetypeOf = name === 'BYBLOCK' ? parent.linetype : name === 'BYLAYER' || name === undefined ? layer?.lineType ?? null : entity.lineType;
  const style = styleOf(entity, layer, linetypeOf, context, parent);
  const m = parent.matrix;

  if (entity instanceof Insert) {
    // A table is an INSERT of its own anonymous block, so it draws here too.
    // A hidden attribute is data, not drawing: a symbol's comment (styles PRD D42) is one.
    // An attribute on a layer of its own (a survey point's label) goes with its INSERT: freezing that one's layer hides it.
    const attached = entity.attributes.length === 0 ? parent : { ...parent, top: parent.top ?? layer };
    for (const attribute of entity.attributes) if ((attribute.flags & AttributeFlags.Hidden) === 0) draw(attribute, sink, context, attached);
    if (entity.block !== null && !(context.options.instanceSymbols === true && parent.depth === 0 && isPrintSymbol(entity.block))) {
      insert(entity, entity.block, sink, context, parent, layer, style, linetypeOf);
    }
    return;
  }
  if (entity instanceof Dimension) {
    if (entity.block !== null) block(entity.block, IDENTITY, sink, context, parent, layer, style, linetypeOf);
    return;
  }
  if (entity instanceof Line) {
    sink.segment(apply(m, entity.startPoint.x, entity.startPoint.y), apply(m, entity.endPoint.x, entity.endPoint.y), 0, style);
  } else if (entity instanceof Arc) {
    arc(sink, multiply(m, ocs(entity.normal)), entity.center, entity.radius, entity.startAngle, ccwSweep(entity.startAngle, entity.endAngle), 0, style);
  } else if (entity instanceof Circle) {
    arc(sink, multiply(m, ocs(entity.normal)), entity.center, entity.radius, 0, 2 * Math.PI, 0, style);
  } else if (entity instanceof LwPolyline) {
    const om = multiply(m, ocs(entity.normal, entity.elevation));
    const points = entity.vertices.map((v) => [v.location.x, v.location.y, v.bulge] as const);
    polyline(sink, om, points, (entity.flags & LwPolylineFlags.Closed) !== 0, style);
  } else if (entity instanceof Polyline) {
    polylineEntity(entity, sink, m, style);
  } else if (entity instanceof Point) {
    // A snap point or hotspot inside a block marks a place on the symbol: it is never drawn (styles PRD D23).
    if (parent.depth > 0 && isPlaceMark(entity)) return;
    sink.point(apply(m, entity.location.x, entity.location.y), style);
  } else if (entity instanceof Ellipse) {
    ellipse(sink, m, entity, style);
  } else if (entity instanceof Spline) {
    curve(sink, m, splinePoints(entity), (entity.flags & SplineFlags.Closed) !== 0, style);
  } else if (entity instanceof TextEntity) {
    // An attribute definition shows only where it stands itself, not in an INSERT of its block.
    if (entity instanceof AttributeDefinition && parent.depth > 0) return;
    text(entity, sink, context, m, style);
  } else if (entity instanceof MText) {
    mtext(sink, context, m, entity.insertPoint, entity.alignmentPoint, entity.value, entity.height, entity.rectangleWidth,
      entity.attachmentPoint, entity.lineSpacing, style);
  } else if (entity instanceof Hatch) {
    hatch(entity, sink, m, style, context);
  } else if (entity instanceof Solid) {
    // A SOLID's corners go 1, 2, 4, 3 around it (a TRACE is one too).
    const om = multiply(m, ocs(entity.normal));
    const c = [entity.firstCorner, entity.secondCorner, entity.fourthCorner, entity.thirdCorner];
    sink.fill([c.flatMap((p) => apply(om, p.x, p.y))], style, null);
  } else if (entity instanceof Face3D) {
    const c = [entity.firstCorner, entity.secondCorner, entity.thirdCorner, entity.fourthCorner];
    for (let i = 0; i < 4; i++) sink.segment(apply(m, c[i].x, c[i].y), apply(m, c[(i + 1) % 4].x, c[(i + 1) % 4].y), 0, style);
  } else if (entity instanceof Leader) {
    leader(entity, sink, m, style);
  } else if (entity instanceof MultiLeader) {
    multiLeader(entity, sink, context, parent, layer, style, linetypeOf);
  } else if (entity instanceof CadWipeoutBase) {
    image(entity, sink, m, style, context);
  } else if (entity instanceof Viewport) {
    const [cx, cy, w, h] = [entity.center.x, entity.center.y, entity.width / 2, entity.height / 2];
    polyline(sink, m, [[cx - w, cy - h, 0], [cx + w, cy - h, 0], [cx + w, cy + h, 0], [cx - w, cy + h, 0]], true, style);
  } else if (entity instanceof Ray) {
    const far = 1e7;
    sink.segment(apply(m, entity.startPoint.x, entity.startPoint.y),
      apply(m, entity.startPoint.x + entity.direction.x * far, entity.startPoint.y + entity.direction.y * far), 0, style);
  } else if (entity instanceof XLine) {
    const far = 1e7;
    sink.segment(apply(m, entity.firstPoint.x - entity.direction.x * far, entity.firstPoint.y - entity.direction.y * far),
      apply(m, entity.firstPoint.x + entity.direction.x * far, entity.firstPoint.y + entity.direction.y * far), 0, style);
  } else if (entity instanceof MLine) {
    // The reference line; its elements' offsets come with the MLINE style (Stage 4).
    const points = entity.vertices.map((v) => [v.position.x, v.position.y, 0] as const);
    polyline(sink, m, points, (entity.flags & MLineFlags.Closed) !== 0, style);
  }
  // Underlays (Stage 4), shapes, tolerances, meshes, regions, 3D solids and unknown entities draw nothing yet.
}

function styleOf(entity: Entity, layer: Layer | null, lineType: LineType | null, context: DrawContext, parent: Parent): DrawStyle {
  const linetype = context.linetypes.index(lineType?.name);
  const index = context.indexOf(layer);
  // The model-space entity's layer: this entity's own at the top, its INSERT's inside a block.
  const top = context.indexOf(parent.top ?? layer);
  const weight = weightOf(entity.lineWeight, layer, parent);
  const pattern = (entity.lineTypeScale > 0 ? entity.lineTypeScale : 1) * context.lineTypeScale;
  if (entity.color.isByBlock) {
    // The INSERT's colour; it still follows a layer only when that layer is this entity's own.
    return parent.style !== null
      ? { rgb: parent.style.rgb, linetype, weight, pattern, layer: index, byLayer: parent.style.byLayer && parent.style.layer === index, top }
      : { rgb: context.rgbOf(Color.fromIndex(7))!, linetype, weight, pattern, layer: index, byLayer: false, top };
  }
  const own = context.rgbOf(entity.color);
  if (own !== null) return { rgb: own, linetype, weight, pattern, layer: index, byLayer: false, top };
  const fromLayer = layer === null ? null : context.rgbOf(layer.color);
  return { rgb: fromLayer ?? context.rgbOf(Color.fromIndex(7))!, linetype, weight, pattern, layer: index, byLayer: true, top };
}

/** AutoCAD's `$LWDEFAULT`, the weight Default stands for: 0.25 mm. */
export const DEFAULT_LINE_WEIGHT_MM = 0.25;

/**
 * An entity's lineweight in millimetres (styles PRD D55): its own, its layer's for ByLayer, its INSERT's for ByBlock (the
 * default at the top), and Default's 0.25 mm. A layer holds a weight or Default, never ByLayer or ByBlock.
 */
export function weightOf(own: number, layer: Layer | null, parent: { readonly style: DrawStyle | null }): number {
  if (own === LineWeightType.ByBlock) return parent.style?.weight ?? DEFAULT_LINE_WEIGHT_MM;
  const weight = own === LineWeightType.ByLayer ? layer?.lineWeight ?? LineWeightType.Default : own;
  return weight >= 0 ? weight / 100 : DEFAULT_LINE_WEIGHT_MM;
}

// An INSERT: its block through its transform, once per row and column.
function insert(entity: Insert, record: BlockRecord, sink: DrawSink, context: DrawContext, parent: Parent,
  layer: Layer | null, style: DrawStyle, linetype: LineType | null): void {
  const base = record.begin.basePoint;
  const place = multiply(ocs(entity.normal), multiply(translate(entity.insertPoint.x, entity.insertPoint.y), rotate(entity.rotation)));
  const shape = multiply(scale(entity.xScale, entity.yScale), translate(-base.x, -base.y));
  const rows = Math.max(1, entity.rowCount);
  const columns = Math.max(1, entity.columnCount);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const cell = multiply(place, multiply(translate(c * entity.columnSpacing, r * entity.rowSpacing), shape));
      block(record, cell, sink, context, parent, layer, style, linetype);
    }
  }
}

function block(record: BlockRecord, matrix: Matrix, sink: DrawSink, context: DrawContext, parent: Parent,
  layer: Layer | null, style: DrawStyle | null, linetype: LineType | null): void {
  if (parent.depth >= MAX_DEPTH || parent.blocks.includes(record)) return;
  const inner: Parent = {
    matrix: multiply(parent.matrix, matrix),
    layer,
    style,
    linetype,
    top: parent.top ?? layer,
    depth: parent.depth + 1,
    blocks: [...parent.blocks, record],
  };
  if (sink.block?.(record, inner.matrix)) return;
  for (const entity of record.entities) draw(entity, sink, context, inner);
}

/** The counter-clockwise sweep from one angle to another, in (0, 2π]. */
export function ccwSweep(start: number, end: number): number {
  let sweep = (end - start) % (2 * Math.PI);
  if (sweep <= 0) sweep += 2 * Math.PI;
  return sweep;
}

// An arc of the OCS through a matrix: still an arc when the matrix keeps shapes (a similarity, mirrored or not), else
// the ellipse it becomes, as chords.
function arc(sink: DrawSink, m: Matrix, center: XYZ | Vec2, radius: number, start: number, sweep: number, dist: number, style: DrawStyle): void {
  const cx = 'x' in center ? center.x : center[0];
  const cy = 'x' in center ? center.y : center[1];
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  const det = m[0] * m[3] - m[1] * m[2];
  const orthogonal = Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-9 * sx * sy;
  if (orthogonal && Math.abs(sx - sy) <= 1e-9 * sx) {
    const rotation = Math.atan2(m[1], m[0]);
    // A mirror reverses the direction: the start's image starts a clockwise arc.
    const startAngle = det >= 0 ? start + rotation : rotation - start;
    sink.arc(apply(m, cx, cy), radius * sx, startAngle, det >= 0 ? sweep : -sweep, dist, style);
    return;
  }
  const n = steps(sweep);
  const points: [number, number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = start + (sweep * i) / n;
    points.push([cx + radius * Math.cos(t), cy + radius * Math.sin(t), 0]);
  }
  polyline(sink, m, points, false, style, dist, true);
}

// The chord angle that stays within a thousandth of the radius of the curve: a pixel when the curve fills the screen.
const CHORD_ANGLE = 2 * Math.acos(1 - 1e-3);

// Chords for a sweep, 4 to 512 of them, a multiple of 4: a whole circle or ellipse then has a vertex at each axis end,
// so its box is exact.
function steps(sweep: number): number {
  return Math.min(512, Math.max(4, 4 * Math.ceil(Math.abs(sweep) / CHORD_ANGLE / 4)));
}

// A polyline of x, y, bulge vertices through a matrix: straight segments and arcs. `chord`: its segments are chords
// of a curve.
function polyline(sink: DrawSink, m: Matrix, vertices: readonly (readonly [number, number, number])[], closed: boolean,
  style: DrawStyle, start = 0, chord = false): void {
  const n = vertices.length;
  if (n === 0) return;
  if (n === 1) {
    sink.point(apply(m, vertices[0][0], vertices[0][1]), style);
    return;
  }
  let dist = start;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [ax, ay, bulge] = vertices[i];
    const [bx, by] = vertices[(i + 1) % n];
    if (bulge !== 0 && (ax !== bx || ay !== by)) {
      // The bulge is tan(sweep / 4); positive is counter-clockwise.
      const sweep = 4 * Math.atan(bulge);
      const chord = Math.hypot(bx - ax, by - ay);
      const radius = chord / (2 * Math.abs(Math.sin(sweep / 2)));
      const mid = [(ax + bx) / 2, (ay + by) / 2];
      const toCenter = radius * Math.cos(sweep / 2) * Math.sign(bulge);
      const cx = mid[0] - ((by - ay) / chord) * toCenter;
      const cy = mid[1] + ((bx - ax) / chord) * toCenter;
      const startAngle = Math.atan2(ay - cy, ax - cx);
      arc(sink, m, [cx, cy], radius, startAngle, sweep, dist, style);
      // In world units, as the segments' (exact for a uniform scale).
      dist += radius * Math.abs(sweep) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    } else {
      const a = apply(m, ax, ay);
      const b = apply(m, bx, by);
      sink.segment(a, b, dist, style, chord);
      dist += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }
}

function polylineEntity(entity: Polyline, sink: DrawSink, m: Matrix, style: DrawStyle): void {
  const closed = (entity.flags & PolylineFlags.ClosedPolylineOrClosedPolygonMeshInM) !== 0;
  if (entity instanceof PolyfaceMesh) {
    const positions = entity.vertices;
    for (const face of entity.faces) {
      const corners = [face.index1, face.index2, face.index3, face.index4].filter((i) => i !== 0);
      for (let i = 0; i < corners.length; i++) {
        // A negative index hides the edge that starts at it.
        if (corners[i] < 0) continue;
        const a = positions[Math.abs(corners[i]) - 1];
        const b = positions[Math.abs(corners[(i + 1) % corners.length]) - 1];
        if (a && b) sink.segment(apply(m, a.location.x, a.location.y), apply(m, b.location.x, b.location.y), 0, style);
      }
    }
    return;
  }
  if (entity instanceof Polyline3D) {
    const points = entity.vertices.filter((v) => (v.flags & VertexFlags.SplineFrameControlPoint) === 0)
      .map((v) => [v.location.x, v.location.y, 0] as const);
    polyline(sink, m, points, closed, style);
    return;
  }
  if (entity instanceof Polyline2D) {
    const om = multiply(m, ocs(entity.normal, entity.elevation));
    const points = entity.vertices.filter((v) => (v.flags & VertexFlags.SplineFrameControlPoint) === 0)
      .map((v) => [v.location.x, v.location.y, v.bulge] as const);
    polyline(sink, om, points, closed, style);
  }
  // A polygon mesh draws nothing yet.
}

function ellipse(sink: DrawSink, m: Matrix, entity: Ellipse, style: DrawStyle): void {
  const major = entity.majorAxisEndPoint;
  const nz = entity.normal.z >= 0 ? 1 : -1;
  const minor = [-nz * major.y * entity.radiusRatio, nz * major.x * entity.radiusRatio];
  const sweep = entity.endParameter > entity.startParameter ? entity.endParameter - entity.startParameter : ccwSweep(entity.startParameter, entity.endParameter);
  const n = steps(sweep);
  const points: [number, number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = entity.startParameter + (sweep * i) / n;
    points.push([entity.center.x + major.x * Math.cos(t) + minor[0] * Math.sin(t), entity.center.y + major.y * Math.cos(t) + minor[1] * Math.sin(t), 0]);
  }
  polyline(sink, m, points, false, style, 0, true);
}

/** A spline's points along it: its NURBS at evenly spaced parameters, or its fit points when it has no control points. */
export function splinePoints(spline: { degree: number; knots: number[]; controlPoints: XYZ[]; weights: number[]; fitPoints: { x: number; y: number }[] }): [number, number][] {
  const p = spline.degree;
  const control = spline.controlPoints;
  if (control.length < 2 || spline.knots.length !== control.length + p + 1) return spline.fitPoints.map((f) => [f.x, f.y]);
  const knots = spline.knots;
  const weights = spline.weights.length === control.length ? spline.weights : null;
  const lo = knots[p];
  const hi = knots[control.length];
  const n = Math.min(2048, Math.max(16, control.length * 8));
  const points: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const u = Math.min(hi, lo + ((hi - lo) * i) / n);
    // The span u lies in, and de Boor's algorithm over the homogeneous points.
    let k = p;
    while (k < control.length - 1 && u >= knots[k + 1]) k++;
    const d: [number, number, number][] = [];
    for (let j = 0; j <= p; j++) {
      const c = control[k - p + j];
      const w = weights ? weights[k - p + j] : 1;
      d.push([c.x * w, c.y * w, w]);
    }
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const left = knots[j + k - p];
        const right = knots[j + 1 + k - r];
        const alpha = right === left ? 0 : (u - left) / (right - left);
        d[j] = [(1 - alpha) * d[j - 1][0] + alpha * d[j][0], (1 - alpha) * d[j - 1][1] + alpha * d[j][1], (1 - alpha) * d[j - 1][2] + alpha * d[j][2]];
      }
    }
    points.push([d[p][0] / d[p][2], d[p][1] / d[p][2]]);
  }
  return points;
}

function curve(sink: DrawSink, m: Matrix, points: [number, number][], closed: boolean, style: DrawStyle): void {
  polyline(sink, m, points.map(([x, y]) => [x, y, 0] as const), closed, style, 0, true);
}

/** DXF's text codes: %%c, %%d and %%p as their signs; underline and overline switches left out. */
export function plainText(value: string): string {
  return value.replace(/%%([cdpCDP])/g, (_, code: string) => ({ c: 'Ø', d: '°', p: '±' })[code.toLowerCase() as 'c' | 'd' | 'p'])
    .replace(/%%[uoUOkK]/g, '').replace(/%%%/g, '%');
}

function text(entity: TextEntity, sink: DrawSink, context: DrawContext, m: Matrix, style: DrawStyle): void {
  const value = plainText(entity.value);
  if (value.trim() === '') return;
  const om = multiply(m, ocs(entity.normal));
  const h = entity.horizontalAlignment;
  const v = entity.verticalAlignment;
  let height = entity.height;
  let width = entity.widthFactor || 1;
  let rotation = entity.rotation;
  let anchor = entity.insertPoint;
  const line = layoutLine(value, context.glyphs);
  let shiftX = 0;
  let shiftY = 0;
  if (h === TextHorizontalAlignment.Aligned || h === TextHorizontalAlignment.Fit) {
    // The baseline runs from the insertion point to the alignment point; aligned keeps the proportions, fit the height.
    const dx = entity.alignmentPoint.x - entity.insertPoint.x;
    const dy = entity.alignmentPoint.y - entity.insertPoint.y;
    const length = Math.hypot(dx, dy);
    if (length > 0 && line.advance > 0) {
      rotation = Math.atan2(dy, dx);
      const factor = length / (line.advance * height * width);
      if (h === TextHorizontalAlignment.Aligned) height *= factor;
      else width *= factor;
    }
  } else if (h !== TextHorizontalAlignment.Left || v !== TextVerticalAlignmentType.Baseline) {
    anchor = entity.alignmentPoint;
    const advance = line.advance * height * width;
    shiftX = h === TextHorizontalAlignment.Center || h === TextHorizontalAlignment.Middle ? -advance / 2 : h === TextHorizontalAlignment.Right ? -advance : 0;
    shiftY = h === TextHorizontalAlignment.Middle || v === TextVerticalAlignmentType.Middle ? -height / 2
      : v === TextVerticalAlignmentType.Top ? -height : v === TextVerticalAlignmentType.Bottom ? height * 0.25 : 0;
  }
  glyphs(sink, om, anchor.x, anchor.y, rotation, height, width, line.glyphs, shiftX, shiftY, style);
}

// Places a laid-out line: each glyph at its advance along the baseline, shifted, rotated, through the matrix.
function glyphs(sink: DrawSink, m: Matrix, x: number, y: number, rotation: number, height: number, width: number,
  placed: readonly { index: number; advance: number }[], shiftX: number, shiftY: number, style: DrawStyle): void {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const sx = Math.hypot(m[0], m[1]);
  const worldRotation = rotation + Math.atan2(m[1], m[0]);
  let along = 0;
  for (const g of placed) {
    const dx = along + shiftX;
    const dy = shiftY;
    if (g.index >= 0) sink.glyph(apply(m, x + dx * cos - dy * sin, y + dx * sin + dy * cos), height * sx, worldRotation, width, g.index, style);
    along += g.advance * height * width;
  }
}

/** Multiline text's content without its formatting: paragraphs as lines, stacked fractions as a/b, codes left out. */
export function mtextLines(value: string): string[] {
  const text = value
    // The escaped characters first, set aside: what follows an escaped backslash is text, not a code.
    .replace(/\\\\/g, '\u0000')
    .replace(/\\\{/g, '\u0001')
    .replace(/\\\}/g, '\u0002')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\S([^;]*?)[\^/#]([^;]*?);/g, '$1/$2')
    .replace(/\\[ACcFfHhQTtWp][^;]*;/g, '')
    .replace(/\\[LlOoKkNX]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/\\[Pp]/g, '\n')
    .replace(/[{}]/g, '')
    .replace(/\u0000/g, '\\')
    .replace(/\u0001/g, '{')
    .replace(/\u0002/g, '}');
  return plainText(text).split('\n');
}

function mtext(sink: DrawSink, context: DrawContext, m: Matrix, insertPoint: XYZ, direction: XYZ, value: string, height: number,
  rectangleWidth: number, attachment: number, lineSpacing: number, style: DrawStyle): void {
  if (height <= 0) return;
  // The direction is the text's X axis in world coordinates; a zero vector means none.
  const rotation = direction.x === 0 && direction.y === 0 ? 0 : Math.atan2(direction.y, direction.x);
  // Words wrap at the box's width, when it has one.
  const lines: { glyphs: { index: number; advance: number }[]; advance: number }[] = [];
  for (const paragraph of mtextLines(value)) {
    const whole = layoutLine(paragraph, context.glyphs);
    if (rectangleWidth <= 0 || whole.advance * height <= rectangleWidth) {
      lines.push(whole);
      continue;
    }
    let current = '';
    for (const word of paragraph.split(' ')) {
      const tried = current === '' ? word : `${current} ${word}`;
      if (current !== '' && layoutLine(tried, context.glyphs).advance * height > rectangleWidth) {
        lines.push(layoutLine(current, context.glyphs));
        current = word;
      } else {
        current = tried;
      }
    }
    lines.push(layoutLine(current, context.glyphs));
  }
  const step = height * (5 / 3) * (lineSpacing || 1);
  const column = (attachment - 1) % 3;
  const row = Math.floor((attachment - 1) / 3);
  const total = height + step * (lines.length - 1);
  // The first baseline: one height under the top, then the block moves up for middle and bottom attachments.
  const top = row === 0 ? 0 : row === 1 ? total / 2 : total;
  lines.forEach((line, i) => {
    const advance = line.advance * height;
    const shiftX = column === 0 ? 0 : column === 1 ? -advance / 2 : -advance;
    glyphs(sink, m, insertPoint.x, insertPoint.y, rotation, height, 1, line.glyphs, shiftX, top - height - step * i, style);
  });
}

/**
 * A hatch's outlines as flat x, y pairs, its arcs as chords: the largest loop, its boundary, first and the holes after it
 * (D16, S7). `om` is the hatch's own plane in the drawing.
 */
export function hatchLoops(entity: Hatch, om: Matrix = ocs(entity.normal, entity.elevation)): number[][] {
  const loops: number[][] = [];
  for (const path of entity.paths) {
    const loop: number[] = [];
    const add = (x: number, y: number): void => {
      const [wx, wy] = apply(om, x, y);
      const n = loop.length;
      if (n >= 2 && Math.abs(loop[n - 2] - wx) < 1e-12 && Math.abs(loop[n - 1] - wy) < 1e-12) return;
      loop.push(wx, wy);
    };
    for (const edge of path.edges) {
      if (edge instanceof HatchPolylineEdge) {
        const vs = edge.vertices;
        for (let i = 0; i < vs.length; i++) {
          add(vs[i].x, vs[i].y);
          // A polyline edge keeps each vertex's bulge as its Z.
          const next = vs[(i + 1) % vs.length];
          if (vs[i].z !== 0 && (i < vs.length - 1 || edge.isClosed)) chordsOfBulge(vs[i].x, vs[i].y, next.x, next.y, vs[i].z, add);
        }
      } else if (edge instanceof HatchLineEdge) {
        add(edge.start.x, edge.start.y);
        add(edge.end.x, edge.end.y);
      } else if (edge instanceof HatchArcEdge) {
        const sweep = ccwSweep(edge.startAngle, edge.endAngle);
        const n = steps(sweep);
        for (let i = 0; i <= n; i++) {
          // A clockwise arc edge keeps its angles mirrored: the points run the other way round.
          const t = edge.startAngle + (sweep * i) / n;
          const s = edge.counterClockWise ? t : -t;
          add(edge.center.x + edge.radius * Math.cos(s), edge.center.y + edge.radius * Math.sin(s));
        }
      } else if (edge instanceof HatchEllipseEdge) {
        const major = edge.majorAxisEndPoint;
        const minor = [-major.y * edge.radiusRatio, major.x * edge.radiusRatio];
        const sweep = ccwSweep(edge.startAngle, edge.endAngle);
        const n = steps(sweep);
        for (let i = 0; i <= n; i++) {
          const t = edge.startAngle + (sweep * i) / n;
          const s = edge.counterClockWise ? t : -t;
          add(edge.center.x + major.x * Math.cos(s) + minor[0] * Math.sin(s), edge.center.y + major.y * Math.cos(s) + minor[1] * Math.sin(s));
        }
      } else if (edge instanceof HatchSplineEdge) {
        const points = splinePoints({ degree: edge.degree, knots: edge.knots, controlPoints: edge.controlPoints,
          weights: edge.isRational ? edge.controlPoints.map((c) => c.z || 1) : [], fitPoints: edge.fitPoints });
        for (const [x, y] of points) add(x, y);
      }
    }
    if (loop.length >= 6) loops.push(loop);
  }
  const area = (loop: number[]): number => {
    let a = 0;
    for (let i = 0; i < loop.length; i += 2) a += loop[i] * loop[(i + 3) % loop.length] - loop[(i + 2) % loop.length] * loop[i + 1];
    return Math.abs(a / 2);
  };
  return loops.sort((a, b) => area(b) - area(a));
}

function hatch(entity: Hatch, sink: DrawSink, m: Matrix, style: DrawStyle, context: DrawContext): void {
  const om = multiply(m, ocs(entity.normal, entity.elevation));
  const loops = hatchLoops(entity, om);
  if (loops.length === 0) return;
  const item = readKeyValues(entity, STYLE_APP);
  const opacity = opacityOf(entity.transparency);
  if (entity.isSolid) {
    sink.fill(loops, style, null, opacity);
    return;
  }
  // A plane whose fill is None (styles PRD D34, S2): a pattern with no lines of its own, and said so.
  if (entity.pattern.lines.length === 0 && item.get('fill') === 'none') return;
  const background = backgroundOf(item, context);
  if (background) sink.fill(loops, { ...style, rgb: background, byLayer: false }, null, opacity ?? 1);

  // A HATCH's pattern lines are already scaled and rotated (DXF 53, 45, 46): the spacing is the offset across the lines.
  // Every family is drawn, each its own fill; a pattern without lines gets the default spacing at 45°.
  const scale = Math.hypot(om[0], om[1]);
  const rotation = Math.atan2(om[1], om[0]);
  const print = item.get('size') === 'print';
  const printScale = numberOf(item, 'printScale') ?? DEFAULT_DRAWING_SCALE;
  const display = displayOf(item.get('display')) ?? 'printed';
  const families = entity.pattern.lines.length > 0 ? entity.pattern.lines : [undefined];
  for (const family of families) {
    const across = family ? Math.abs(-Math.sin(family.angle) * family.offset.x + Math.cos(family.angle) * family.offset.y) : 0;
    const spacing = (across > 0 ? across : (context.options.hatchSpacing ?? 0.125) * (entity.patternScale || 1)) * scale;
    const angle = (family ? family.angle : entity.patternAngle + Math.PI / 4) + rotation;
    // A family with dashes is made of them here: the shader draws whole lines (the hatch's dashes are in the entity, so
    // not in the linetype table) and a dashed family keeps the size it was written at in every display mode.
    const period = family ? family.dashLengths.reduce((total, d) => total + Math.abs(d), 0) * scale : 0;
    if (family && period > 0) {
      const base = apply(om, family.basePoint.x, family.basePoint.y);
      const offset: Vec2 = [om[0] * family.offset.x + om[2] * family.offset.y, om[1] * family.offset.x + om[3] * family.offset.y];
      const dashes = dashedFamily(loops, { angle, base, offset, dashes: family.dashLengths.map((d) => d * scale) }, period * 0.05, MAX_DASH_SEGMENTS);
      if (dashes) {
        const plain = { ...style, linetype: 0 };
        for (const dash of dashes) sink.segment(dash.a, dash.b, 0, plain);
        continue;
      }
    }
    const pattern: FillPattern = { angle, spacing };
    if (print) {
      pattern.mm = (spacing * 1000) / printScale;
      pattern.display = display;
    }
    sink.fill(loops, style, pattern, opacity);
  }
}

// The most dashes one family of a hatch is made of; a family needing more is drawn as plain lines by the shader.
const MAX_DASH_SEGMENTS = 20000;

/** A hatch's opacity from its transparency, 0 to 1; undefined for ByLayer, ByBlock and none, which take the default look. */
function opacityOf(transparency: Transparency): number | undefined {
  if (transparency.isByLayer || transparency.isByBlock || transparency.value <= 0) return undefined;
  return (100 - transparency.value) / 100;
}

/**
 * The colour behind a hatch's pattern (DXF 63). The model does not read that group yet, so Mercator's own STYLE_APP key
 * `background` carries it: an index colour (1 to 255), or a true colour as 0xRRGGBB above that.
 */
function backgroundOf(item: ReadonlyMap<string, XDataValue>, context: DrawContext): Rgb | null {
  const value = item.get('background');
  if (typeof value !== 'number' || value < 1) return null;
  return value > 255 ? [(value >> 16) & 255, (value >> 8) & 255, value & 255] : context.rgbOf(Color.fromIndex(value));
}

/** Whether a POINT is a snap point or a hotspot of a symbol (styles PRD D23). */
/** Whether a block is a symbol of print size (styles PRD D4, D24): its INSERTs are instances, not tile geometry. */
export function isPrintSymbol(block: CadObject): boolean {
  const item = readKeyValues(block, STYLE_APP);
  return item.get('kind') === 'symbol' && item.get('size') === 'print';
}

function isPlaceMark(point: CadObject): boolean {
  const role = readKeyValues(point, STYLE_APP).get('role');
  return role === 'snap' || role === 'hotspot';
}

function chordsOfBulge(ax: number, ay: number, bx: number, by: number, bulge: number, add: (x: number, y: number) => void): void {
  const sweep = 4 * Math.atan(bulge);
  const chord = Math.hypot(bx - ax, by - ay);
  if (chord === 0) return;
  const radius = chord / (2 * Math.abs(Math.sin(sweep / 2)));
  const toCenter = radius * Math.cos(sweep / 2) * Math.sign(bulge);
  const cx = (ax + bx) / 2 - ((by - ay) / chord) * toCenter;
  const cy = (ay + by) / 2 + ((bx - ax) / chord) * toCenter;
  const start = Math.atan2(ay - cy, ax - cx);
  const n = steps(sweep);
  for (let i = 1; i < n; i++) {
    const t = start + (sweep * i) / n;
    add(cx + radius * Math.cos(t), cy + radius * Math.sin(t));
  }
}

function leader(entity: Leader, sink: DrawSink, m: Matrix, style: DrawStyle): void {
  const vs = entity.vertices;
  polyline(sink, m, vs.map((v) => [v.x, v.y, 0] as const), false, style);
  if (!entity.arrowHeadEnabled || vs.length < 2) return;
  const size = (entity.style?.arrowSize ?? 0.18) * (entity.style?.scaleFactor || 1);
  arrowhead(sink, m, vs[0].x, vs[0].y, vs[1].x, vs[1].y, size, style);
}

// A closed, filled arrowhead with its tip at (tx, ty), pointing away from (fx, fy).
function arrowhead(sink: DrawSink, m: Matrix, tx: number, ty: number, fx: number, fy: number, size: number, style: DrawStyle): void {
  const length = Math.hypot(fx - tx, fy - ty);
  if (length === 0 || size <= 0) return;
  const ux = (fx - tx) / length;
  const uy = (fy - ty) / length;
  const bx = tx + ux * size;
  const by = ty + uy * size;
  const w = size / 6;
  const corners = [[tx, ty], [bx - uy * w, by + ux * w], [bx + uy * w, by - ux * w]];
  sink.fill([corners.flatMap(([x, y]) => apply(m, x, y))], style, null);
}

function multiLeader(entity: MultiLeader, sink: DrawSink, context: DrawContext, parent: Parent, layer: Layer | null,
  style: DrawStyle, linetype: LineType | null): void {
  const m = parent.matrix;
  const data = entity.contextData;
  for (const root of data.leaderRoots) {
    for (const line of root.lines) {
      const points = [...line.points.map((p) => [p.x, p.y, 0] as const), [root.connectionPoint.x, root.connectionPoint.y, 0] as const];
      polyline(sink, m, points, false, style);
      if (points.length >= 2) arrowhead(sink, m, points[0][0], points[0][1], points[1][0], points[1][1], data.arrowheadSize * (data.scaleFactor || 1), style);
    }
  }
  if (data.hasTextContents && data.textLabel !== '') {
    mtext(sink, context, m, data.textLocation, data.direction.x === 0 && data.direction.y === 0 ? new XYZ(1, 0, 0) : data.direction,
      data.textLabel, data.textHeight, data.boundaryWidth, data.textAttachmentPoint || 1, data.lineSpacingFactor || 1, style);
  }
  if (data.hasContentsBlock && data.blockContent !== null) {
    const base = data.blockContent.begin.basePoint;
    const s = data.blockContentScale;
    const placement = multiply(translate(data.blockContentLocation.x, data.blockContentLocation.y),
      multiply(rotate(data.blockContentRotation), multiply(scale(s.x || 1, s.y || 1), translate(-base.x, -base.y))));
    block(data.blockContent, placement, sink, context, parent, layer, style, linetype);
  }
}

// An image's frame, or a wipeout filled with the background. ezdxf's formula: the clip boundary is in pixels from the
// image's upper left corner, and the insertion point is a pixel's centre.
function image(entity: CadWipeoutBase, sink: DrawSink, m: Matrix, style: DrawStyle, context: DrawContext): void {
  const u = entity.uVector;
  const v = entity.vVector;
  const height = entity.size.y;
  const ox = entity.insertPoint.x + u.x * 0.5 - v.x * 0.5;
  const oy = entity.insertPoint.y + u.y * 0.5 - v.y * 0.5;
  let boundary = entity.clipBoundaryVertices.map((p) => [p.x, p.y] as const);
  if (boundary.length === 2) {
    const [[x0, y0], [x1, y1]] = boundary;
    boundary = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  }
  if (boundary.length < 3) {
    const w = entity.size.x;
    boundary = [[-0.5, -0.5], [w - 0.5, -0.5], [w - 0.5, height - 0.5], [-0.5, height - 0.5]];
  }
  const world = boundary.map(([px, py]) => apply(m, ox + u.x * px + v.x * (height - py), oy + u.y * px + v.y * (height - py)));
  if (entity instanceof Wipeout) {
    const background: Rgb = context.background === 'dark' ? [0, 0, 0] : [255, 255, 255];
    sink.fill([world.flatMap((p) => [p[0], p[1]])], { ...style, rgb: background, byLayer: false }, null);
    return;
  }
  // An image shows its frame; its pixels come with the image definitions (Stage 4).
  for (let i = 0; i < world.length; i++) sink.segment(world[i], world[(i + 1) % world.length], 0, style);
}
