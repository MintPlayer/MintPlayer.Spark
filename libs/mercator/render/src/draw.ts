import {
  Arc, AttributeDefinition, AttributeFlags, BackgroundFillFlags, BlockRecord, CadDocument, CadWipeoutBase, Circle, Color, ColumnType, Dimension,
  Ellipse, Entity, Face3D, Hatch, HatchArcEdge, HatchEllipseEdge, HatchLineEdge, HatchPolylineEdge, HatchSplineEdge, Insert, Layer, LayerFlags,
  boardOfSpace, boardSignalEnds, copperLayersOf, instrumentTerminals, PcbBoardSymbol, PcbInstrument, PcbJunction, PcbLabel, PcbLayerRole, PcbNoConnect, PcbPad, PcbPadKind, PcbPadShape, PcbPin, PcbSheetSymbol, PcbVia, markTextEntity, pinMark, schematicMark,
  Leader, Line, LineType, LineWeightType, LwPolyline, LwPolylineFlags, MLine, MLineFlags, MLineJustification, MLineStyleFlags, MText, MultiLeader, PdfUnderlay, Point, PolyfaceMesh,
  Polyline, Polyline2D, Polyline3D, PolylineFlags, RasterImage, Ray, Solid, Spline, SplineFlags, TextEntity, TextHorizontalAlignment,
  TextMirrorFlag, TextStyle, TextVerticalAlignmentType, STYLE_APP, VertexFlags, Viewport, Wipeout, XLine, XYZ, readKeyValues,
  type CadObject, type PcbBoard, type Transparency, type XDataValue,
  geometryOfMultiLeader, isTickArrow, layoutLeader, layoutMultiLeader, type LeaderPart,
} from '@mintplayer/mercator-cad';
import type { Font, RunColor, TextEngine, TextLayout, TextStyleInfo } from '@mintplayer/mercator-text';
import { BlockOrders } from './draw-order';
import { dashedFamily, hatchLines } from './hatch';
import { DEFAULT_DRAWING_SCALE, LinetypeTable, type DisplayMode, type LinetypeRecord } from './linetypes';
import { FIXED_GLYPHS, FixedTextEngine, flattenShape, fontOf, glyphHeightOf, mtextLines, plainContent, plainText, type GlyphSource } from './text';

// The text helpers moved to text.ts (they are the default text engine's); they stay importable from here.
export { mtextLines, plainText };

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
  /** Its own width in world units, which a print draws in its weight's place: a line of a PCB's layer, as a track is. */
  width?: number;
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

/** A character of a font: what a sink draws, or a PDF writes, for one glyph (annotation PRD D2, D13). */
export interface GlyphRef {
  char: string;
  font: Font;
}

/**
 * How a sink wants text: `glyphs` (the default) one `glyph` call per character; `strokes` the same, but a stroke font's
 * glyphs come as segments, with the text's line weight, which a plot draws crisp at any size; `outlines` as `strokes`,
 * and an outline font's glyphs come as filled loops too, for a sink that cannot write fonts (SVG paths, a PNG).
 */
export type TextMode = 'glyphs' | 'strokes' | 'outlines';

/**
 * Where drawing goes. `dist` is the distance along the entity where a linetype's pattern stands at the start.
 *
 * What a plot may rely on (annotation PRD D13):
 * - **Order.** Primitives come in the order of `drawEntity` calls, and within an entity in the order the drawing code
 *   makes them: a hatch's background fill, then its lines; a text's background mask, its glyphs, then its rules. The
 *   caller decides the order of entities (`entitiesInOrder` gives SORTENTSTABLE's).
 * - **Continuity.** The segments and arcs of one polyline, ellipse, spline or fill edge come one after the other, and
 *   consecutive pieces of one shape share their end points exactly: the end of one is the start of the next (for an
 *   arc, its `center + radius * (cos, sin)` of `start + sweep`, which a sink may take as equal within rounding). A closed
 *   shape ends where it began. A sink that chains pieces into one path breaks the chain where an end differs from the next
 *   start, where the style changes, or at `shape` and `text` calls. A chain then keeps one dash pattern: `dist` of the first
 *   piece is where it starts.
 * - **Chords.** `chord` marks a piece of a curve cut into chords: join them round.
 * - **Colours** come resolved (`style.rgb`, ACI 7 by the context's background); `weight` is in millimetres, 0 the thinnest.
 */
export interface DrawSink {
  /** `chord`: a piece of a curve drawn as chords (an ellipse, a spline, a fill's edge), whose ends are not the curve's. */
  segment(a: Vec2, b: Vec2, dist: number, style: DrawStyle, chord?: boolean): void;
  /** An arc from `start`, sweeping `sweep` radians: positive counter-clockwise, negative clockwise. */
  arc(center: Vec2, radius: number, start: number, sweep: number, dist: number, style: DrawStyle): void;
  point(at: Vec2, style: DrawStyle): void;
  /**
   * A glyph. `matrix` takes glyph space to world coordinates: glyph space is in text heights (a capital is 1 high), its
   * origin on the baseline at the pen position, x along the line, y up (`Font.shape` is in it). The matrix holds the text's
   * height, width factor, lean, rotation and mirror, and every transform of the INSERTs the text is in. A glyph is drawn
   * with the font's shape through it; its colour is `style.rgb`, a run's own colour included.
   */
  glyph(matrix: Matrix, glyph: GlyphRef, style: DrawStyle): void;
  /**
   * One text begins (`true`, with its plain content: paragraphs separated by a line feed, formatting left out) or ends
   * (`false`), around its glyph, segment and fill calls, so a PDF can write searchable text (D14). Optional.
   */
  text?(begin: boolean, content?: string): void;
  /**
   * The pen position of the glyph whose segments and fills follow, in a text drawn as vectors (`textMode` 'strokes' or
   * 'outlines'). A sink that files its pieces by place (the scene's tiles) keeps them where the glyph's atlas instance is, so a
   * tile's vector twin holds exactly the glyphs the tile's atlas instances are. Optional.
   */
  pen?(x: number, y: number): void;
  /** How this sink wants text; absent means `glyphs`. */
  readonly textMode?: TextMode;
  /**
   * A raster image. `matrix` takes the unit square to world coordinates: (0, 0) is the lower left corner of the picture
   * and (1, 1) the upper right, so a pixel (px, py) counted from the upper left is at (px / width, 1 - py / height) and
   * the picture is as wide as `matrix` makes the unit. `clip`: the visible area as flat world x, y pairs, null for the
   * whole picture. The entity's `clipMode` says whether the clip is inverted (1: the picture shows outside the boundary; all 151 clipped
   * pictures of the corpus have 0, polygons included, so 0 is the ordinary clip). The entity
   * has the brightness, contrast, fade and `definition.fileName`; `style.layer` and the rest are the entity's. Optional:
   * a sink without it gets the picture's frame (when frames are shown).
   */
  image?(matrix: Matrix, entity: RasterImage, clip: number[] | null, style: DrawStyle): void;
  /**
   * A PDF underlay's page. `matrix` takes page units (1/72 inch, origin the lower left of the page's crop box, y up) to
   * world coordinates, so its scale is the underlay's own factor to drawing units. `clip` as for `image`; the entity has
   * contrast and fade and `definition.file` and `.page`. Optional.
   */
  underlay?(matrix: Matrix, entity: PdfUnderlay, clip: number[] | null, style: DrawStyle): void;
  /**
   * A sink that asks for it gets a hatch pattern as its real lines (every family cut by the loops, dashes included) as
   * `segment` calls, where the others get one `fill` with the pattern. A solid fill is a `fill` either way. Optional.
   */
  readonly hatchLines?: boolean;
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
  /**
   * The glyphs the default text engine lays out with and the scene's cells come from: the atlas when rendering, fixed
   * metrics (the default) for boxes and snapping.
   */
  glyphs?: GlyphSource;
  /**
   * Lays texts out in their real fonts and formatting (annotation PRD D2, D3; `@mintplayer/mercator-text`). The default
   * is {@link FixedTextEngine} over `glyphs`: one font, no codes, as before.
   */
  text?: TextEngine;
  /**
   * A view's correction factor for texts and line weights (D22): a text is drawn with its height divided by it around its
   * anchor, and a line weight too. 1 (the default) leaves them as the file says. See `viewportCorrection`.
   */
  correction?: number;
  /** Whether an image's and an underlay's frame is drawn: on screen yes (the default), in a plot as IMAGEFRAME says. */
  frames?: boolean;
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
  /** What lays texts out: the options' engine, else fixed metrics over the glyph source. */
  readonly engine: TextEngine;
  /** The view's correction factor for texts and weights (D22), 1 for none. */
  readonly correction: number;
  /** The draw order of block definitions that have a SORTENTSTABLE, sorted once per block (annotation PRD D13). */
  readonly blockOrder = new BlockOrders();
  private readonly layerIndex = new Map<Layer, number>();
  private readonly layer0: Layer | null;

  constructor(readonly document: CadDocument, readonly options: DrawOptions = {}) {
    this.background = options.background ?? 'dark';
    this.glyphs = options.glyphs ?? FIXED_GLYPHS;
    this.engine = options.text ?? new FixedTextEngine(fontOf(this.glyphs));
    this.correction = options.correction !== undefined && Number.isFinite(options.correction) && options.correction > 0 ? options.correction : 1;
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
  hides(style: Pick<DrawStyle, 'layer' | 'top'>): boolean {
    return this.hidden(this.layers[style.layer] ?? null) || this.frozen(this.layers[style.top] ?? null);
  }

  /** A colour as RGB, ACI 7 following the background as in AutoCAD. Null for ByLayer and ByBlock. */
  rgbOf(color: Color): Rgb | null {
    if (color.isByLayer || color.isByBlock) return null;
    if (color.isTrueColor) return this.trueColor(color.r, color.g, color.b);
    if (color.index === 7) return this.background === 'dark' ? [255, 255, 255] : [0, 0, 0];
    return [color.rgbAt(0), color.rgbAt(1), color.rgbAt(2)];
  }

  /**
   * A true colour as the screen has it. On the dark screen a true white is one step below the white of colour 7 (254 and not 255): nobody
   * sees it, and a sheet's light copy of the tiles (annotation PRD D9) turns exactly the 255 black, as AutoCAD does the colour 7, and keeps
   * a true white white, as it plots it. A light background has no such step.
   */
  trueColor(r: number, g: number, b: number): Rgb {
    return this.background === 'dark' && r === 255 && g === 255 && b === 255 ? [254, 254, 254] : [r, g, b];
  }

  get layerZero(): Layer | null {
    return this.layer0;
  }

  private mirrored: Map<Layer, Layer> | null = null;

  /**
   * The layer a part on the bottom draws a block layer's entity on (docs/mercator_pcb_PRD.md §5.7 F7): the other side's layer of the
   * same PCB role (top silk, bottom silk; ...), copper k the mirrored copper n-1-k. A layer with no counterpart is its own. The map is
   * built on the first flipped footprint, once per context, so a drawing without one pays nothing.
   */
  mirror(layer: Layer): Layer {
    if (this.mirrored === null) this.mirrored = this.mirrorMap();
    return this.mirrored.get(layer) ?? layer;
  }

  private outerCopper: readonly Layer[] | null = null;

  /** The copper a part's leads are soldered on (docs/mercator_pcb_quality_PRD.md Q-D14): the bottom one, or the top one for a part on the bottom. */
  solderSide(bottom: boolean): Layer | null {
    this.outerCopper ??= copperLayersOf(this.document);
    return this.outerCopper.at(bottom ? 0 : -1) ?? null;
  }

  private mirrorMap(): Map<Layer, Layer> {
    const pairs: [number, number][] = [
      [PcbLayerRole.SilkTop, PcbLayerRole.SilkBottom],
      [PcbLayerRole.MaskTop, PcbLayerRole.MaskBottom],
      [PcbLayerRole.PasteTop, PcbLayerRole.PasteBottom],
      [PcbLayerRole.FabTop, PcbLayerRole.FabBottom],
      [PcbLayerRole.CourtyardTop, PcbLayerRole.CourtyardBottom],
    ];
    const byRole = new Map<number, Layer>();
    const copper = new Map<number, Layer>();
    let deepest = -1;
    for (const layer of this.document.layers.entries()) {
      const pcb = layer.pcb;
      if (pcb === null || pcb.role === PcbLayerRole.None) continue;
      if (pcb.role === PcbLayerRole.Copper) {
        if (pcb.copper < 0) continue;
        copper.set(pcb.copper, layer);
        deepest = Math.max(deepest, pcb.copper);
      } else if (!byRole.has(pcb.role)) {
        byRole.set(pcb.role, layer);
      }
    }
    const map = new Map<Layer, Layer>();
    for (const [top, bottom] of pairs) {
      const a = byRole.get(top);
      const b = byRole.get(bottom);
      if (a !== undefined && b !== undefined) {
        map.set(a, b);
        map.set(b, a);
      }
    }
    for (const [k, layer] of copper) {
      const other = copper.get(deepest - k);
      if (other !== undefined) map.set(layer, other);
    }
    return map;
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
  // Inside a footprint on the bottom: the block's own layers are swapped by PCB role (`DrawContext.mirror`).
  flip: boolean;
  // Inside a footprint on a board: that board, whose maker can plate the hole of a lead or not.
  board: PcbBoard | null;
  // Set where the drawing is drawn in space: it takes every entity, and the matrix is not used.
  space: Space | null;
}

const TOP: Parent = { matrix: IDENTITY, layer: null, style: null, linetype: null, top: null, depth: 0, blocks: [], flip: false, board: null, space: null };

/**
 * Who draws in space instead of in the plan (docs/mercator_3d_views_PRD.md D24). The walk through the blocks, the layers and the styles is
 * the plan's; only the places differ. It keeps its own place, since a matrix here has two dimensions.
 */
export interface Space {
  /**
   * An entity that is no INSERT and no DIMENSION, whose blocks are walked here. `flat` draws one that lies in a plane as the plan would, into
   * the given sink: give it with its coordinates in that plane, the normal Z and no elevation.
   */
  entity(entity: Entity, style: DrawStyle, flat: (lying: Entity, sink: DrawSink) => void): void;
  /** The space inside one copy of an INSERT's block. */
  within(insert: Insert, column: number, row: number): Space;
}

// What a sink gets where a space takes everything.
const NOWHERE: DrawSink = { segment: () => undefined, arc: () => undefined, point: () => undefined, glyph: () => undefined, fill: () => undefined };

/** Draws one entity in space, whatever its layer's state: `style` has the layers (`DrawContext.hides`). */
export function drawEntityInSpace(entity: Entity, space: Space, context: DrawContext): void {
  draw(entity, NOWHERE, context, { ...TOP, space });
}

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
  readonly text?: (begin: boolean, content?: string) => void;
  readonly pen?: (x: number, y: number) => void;
  readonly image?: DrawSink['image'];
  readonly underlay?: DrawSink['underlay'];

  constructor(private readonly sink: DrawSink, private readonly context: DrawContext) {
    if (sink.block) this.block = (record, matrix) => sink.block!(record, matrix);
    if (sink.text) this.text = (begin, content) => sink.text!(begin, content);
    if (sink.pen) this.pen = (x, y) => sink.pen!(x, y);
    if (sink.image) this.image = (matrix, entity, clip, style) => sink.image!(matrix, entity, clip, style);
    if (sink.underlay) this.underlay = (matrix, entity, clip, style) => sink.underlay!(matrix, entity, clip, style);
  }

  get textMode(): TextMode | undefined {
    return this.sink.textMode;
  }

  get hatchLines(): boolean | undefined {
    return this.sink.hatchLines;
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

  glyph(matrix: Matrix, glyph: GlyphRef, style: DrawStyle): void {
    this.sink.glyph(matrix, glyph, style);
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
    if (sink.text) this.text = (begin, content) => sink.text!(begin, content);
    if (sink.pen) this.pen = (x, y) => sink.pen!(x, y);
    if (sink.image) this.image = (matrix, entity, clip, style) => this.passes(style) && sink.image!(matrix, entity, clip, style);
    if (sink.underlay) this.underlay = (matrix, entity, clip, style) => this.passes(style) && sink.underlay!(matrix, entity, clip, style);
  }

  readonly shape?: (inside: boolean) => void;
  readonly text?: (begin: boolean, content?: string) => void;
  readonly pen?: (x: number, y: number) => void;
  readonly image?: DrawSink['image'];
  readonly underlay?: DrawSink['underlay'];

  get textMode(): TextMode | undefined {
    return this.sink.textMode;
  }

  get hatchLines(): boolean | undefined {
    return this.sink.hatchLines;
  }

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

  glyph(matrix: Matrix, glyph: GlyphRef, style: DrawStyle): void {
    if (this.passes(style)) this.sink.glyph(matrix, glyph, style);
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

  /** A glyph counts as its advance wide, from a quarter of a height under the baseline to 1.1 above it, through its matrix. */
  glyph(matrix: Matrix, glyph: GlyphRef): void {
    const advance = Math.max(glyph.font.advance(glyph.char), 0.3);
    for (const [x, y] of [[0, -0.25], [advance, -0.25], [advance, 1.1], [0, 1.1]] as const) {
      const [wx, wy] = apply(matrix, x, y);
      this.add(wx, wy);
    }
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
  const inherits = entity.layer === null || (entity.layer === context.layerZero && parent.layer !== null);
  // A footprint on the bottom draws its own layers on the other side's (F7); a layer taken from the INSERT is the board's, not the block's.
  const own = inherits ? parent.layer ?? entity.layer : parent.flip ? context.mirror(entity.layer!) : entity.layer;
  const layer = entity instanceof PcbPad && isBareLead(entity, parent.board) ? context.solderSide(parent.flip) ?? own : own;
  const name = entity.lineType?.name.toUpperCase();
  const linetypeOf = name === 'BYBLOCK' ? parent.linetype : name === 'BYLAYER' || name === undefined ? layer?.lineType ?? null : entity.lineType;
  const style = styleOf(entity, layer, linetypeOf, context, parent);
  const m = parent.matrix;

  if (entity instanceof Insert) {
    // A table is an INSERT of its own anonymous block, so it draws here too.
    // A hidden attribute is data, not drawing: a symbol's comment (styles PRD D42) is one.
    // An attribute on a layer of its own (a survey point's label) goes with its INSERT: freezing that one's layer hides it.
    // A footprint's designator and value on the bottom go on the bottom's layers, as its block does (F7).
    const attached = entity.attributes.length === 0 ? parent : { ...parent, top: parent.top ?? layer, flip: parent.flip !== (entity.pcb?.part?.bottom === true) };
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
  if (parent.space !== null) {
    parent.space.entity(entity, style, (lying, plane) => draw(lying, plane, context, { ...parent, matrix: IDENTITY, space: null }));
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
    const wide = entity.constantWidth > 0 && (entity.layer?.pcb ?? null) !== null;
    polyline(sink, om, points, (entity.flags & LwPolylineFlags.Closed) !== 0, wide ? { ...style, width: entity.constantWidth * Math.hypot(m[0], m[1]) } : style);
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
    mtext(sink, context, multiply(m, ocs(entity.normal)), {
      insertPoint: entity.insertPoint,
      direction: entity.alignmentPoint,
      value: entity.value,
      height: entity.height,
      rectangleWidth: entity.rectangleWidth,
      attachment: entity.attachmentPoint,
      lineSpacing: entity.lineSpacing,
      exactSpacing: entity.lineSpacingStyle === 2,
      textStyle: entity.style,
      columns: entity.columnData.columnType === ColumnType.NoColumns ? undefined
        : { count: Math.max(1, entity.columnData.columnCount), width: entity.columnData.width, gutter: entity.columnData.gutter, heights: [...entity.columnData.heights] },
      background: entity.backgroundFillFlags !== BackgroundFillFlags.None ? {
        scale: entity.backgroundScale || 1.5,
        color: entity.backgroundColor,
        useWindow: (entity.backgroundFillFlags & BackgroundFillFlags.UseDrawingWindowColor) !== 0,
        fill: (entity.backgroundFillFlags & (BackgroundFillFlags.UseBackgroundFillColor | BackgroundFillFlags.UseDrawingWindowColor)) !== 0,
        frame: (entity.backgroundFillFlags & BackgroundFillFlags.TextFrame) !== 0,
        transparency: opacityOf(entity.backgroundTransparency),
      } : undefined,
    }, style);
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
    leader(entity, sink, context, parent, layer, style, linetypeOf);
  } else if (entity instanceof MultiLeader) {
    multiLeader(entity, sink, context, parent, layer, style, linetypeOf);
  } else if (entity instanceof CadWipeoutBase) {
    image(entity, sink, m, style, context);
  } else if (entity instanceof Viewport) {
    // The paper's own viewport (ID 1) is the sheet itself, no view: AutoCAD draws no frame for it, and the plot leaves it out
    // (`representsPaper` in plot's sheet.ts). A new sheet's is as high as its paper stood upright, so on a sheet in landscape its
    // frame stood above the paper, and a click there picked it (annotation PRD D34).
    if (entity.representsPaper()) return;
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
    mline(entity, sink, multiply(m, ocs(entity.normal)), style, context);
  } else if (entity instanceof PdfUnderlay) {
    underlay(entity, sink, m, style, context);
  } else if (entity instanceof PcbPad) {
    pcbPad(entity, sink, m, style);
  } else if (entity instanceof PcbVia) {
    pcbVia(entity, sink, m, style);
  } else if (entity instanceof PcbPin) {
    pcbPin(entity, sink, context, m, style);
  } else if (entity instanceof PcbJunction || entity instanceof PcbNoConnect || entity instanceof PcbLabel || entity instanceof PcbSheetSymbol || entity instanceof PcbBoardSymbol || entity instanceof PcbInstrument) {
    schematicEntity(entity, sink, context, m, style);
  }
  // Shapes, tolerances, meshes, regions, 3D solids and unknown entities draw nothing yet.
}

type PcbVertex = readonly [number, number, number];

// A stadium about the origin, `length` along x and `width` across (the longer side first): two semicircles, as bulge vertices.
function stadium(length: number, width: number): PcbVertex[] {
  const r = width / 2;
  const h = Math.max(length / 2 - r, 0);
  return [[-h, -r, 0], [h, -r, 1], [h, r, 0], [-h, r, 1]];
}

// A rectangle about the origin with its corners rounded by `r`, as bulge vertices.
function roundRect(w: number, h: number, r: number): PcbVertex[] {
  const x = w / 2;
  const y = h / 2;
  if (r <= 0) return [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0]];
  const b = Math.tan(Math.PI / 8);
  return [
    [-x + r, -y, 0], [x - r, -y, b], [x, -y + r, 0], [x, y - r, b],
    [x - r, y, 0], [-x + r, y, b], [-x, y - r, 0], [-x, -y + r, b],
  ];
}

// A regular-ish octagon about the origin: the box with its corners cut by a third of the smaller side.
function octagon(w: number, h: number): PcbVertex[] {
  const x = w / 2;
  const y = h / 2;
  const c = Math.min(w, h) / 3;
  return [[-x + c, -y, 0], [x - c, -y, 0], [x, -y + c, 0], [x, y - c, 0], [x - c, y, 0], [-x + c, y, 0], [-x, y - c, 0], [-x, -y + c, 0]];
}

// The straight chords of bulge vertices, as flat x, y pairs through a matrix, for a fill.
function flatten(m: Matrix, vertices: readonly PcbVertex[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < vertices.length; i++) {
    const [ax, ay, bulge] = vertices[i];
    const [bx, by] = vertices[(i + 1) % vertices.length];
    out.push(...apply(m, ax, ay));
    if (bulge === 0 || (ax === bx && ay === by)) continue;
    const sweep = 4 * Math.atan(bulge);
    const chord = Math.hypot(bx - ax, by - ay);
    const radius = chord / (2 * Math.abs(Math.sin(sweep / 2)));
    const toCenter = radius * Math.cos(sweep / 2) * Math.sign(bulge);
    const cx = (ax + bx) / 2 - ((by - ay) / chord) * toCenter;
    const cy = (ay + by) / 2 + ((bx - ax) / chord) * toCenter;
    const start = Math.atan2(ay - cy, ax - cx);
    const n = Math.max(2, steps(sweep) / 4);
    for (let k = 1; k < n; k++) out.push(...apply(m, cx + radius * Math.cos(start + (sweep * k) / n), cy + radius * Math.sin(start + (sweep * k) / n)));
  }
  return out;
}

// A circle about the origin as a closed loop of chords through a matrix.
function circleLoop(m: Matrix, diameter: number): number[] {
  const n = steps(2 * Math.PI);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(...apply(m, (diameter / 2) * Math.cos((2 * Math.PI * i) / n), (diameter / 2) * Math.sin((2 * Math.PI * i) / n)));
  return out;
}

// A hole's outline and its fill loop: a circle, or a slot of `slotLength` along x.
function pcbHole(sink: DrawSink, m: Matrix, drill: number, slotLength: number, style: DrawStyle): number[] {
  if (slotLength > drill) {
    const shape = stadium(slotLength, drill);
    polyline(sink, m, shape, true, style);
    return flatten(m, shape);
  }
  arc(sink, m, [0, 0], drill / 2, 0, 2 * Math.PI, 0, style);
  return circleLoop(m, drill);
}

// The matrix of a footprint item at `at`, turned by `rotation` radians, inside the parent's.
function placed(m: Matrix, at: XYZ, rotation: number): Matrix {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  return multiply(m, [c, s, -s, c, at.x, at.y]);
}

/**
 * The style of a copper or drill outline: the thinnest line (PCB PRD §5.4 L6). The outline is exact geometry, drawn so its edges
 * snap; at the entity's pen it showed a pad a pen's width larger than its copper.
 */
const hairline = (style: DrawStyle): DrawStyle => ({ ...style, weight: 0 });

/**
 * A pad (PCB PRD D18): its copper shape turned by `rotation` (radians) about the location, filled, with the outline drawn as a
 * hairline so its edges snap; a plated hole or hole adds its drill (a circle, or a slot along the pad's x axis) as a hole in the
 * fill; an aperture draws its outline only. The centre is a node snap.
 */
function pcbPad(pad: PcbPad, sink: DrawSink, m: Matrix, style: DrawStyle): void {
  const pm = placed(m, pad.location, pad.rotation);
  const drilled = (pad.kind === PcbPadKind.ThroughHole || pad.kind === PcbPadKind.Hole) && pad.drill > 0;
  const outline = hairline(style);
  const loops: number[][] = [];
  if (pad.kind !== PcbPadKind.Hole) {
    const w = pad.sizeX;
    const h = pad.sizeY;
    if (pad.shape === PcbPadShape.Round && Math.abs(w - h) <= 1e-9 * Math.max(w, h)) {
      arc(sink, pm, [0, 0], w / 2, 0, 2 * Math.PI, 0, outline);
      loops.push(circleLoop(pm, w));
    } else {
      let shape: PcbVertex[];
      if (pad.shape === PcbPadShape.Custom && pad.outline.length >= 6) {
        shape = [];
        for (let i = 0; i + 1 < pad.outline.length; i += 2) shape.push([pad.outline[i], pad.outline[i + 1], 0]);
      } else if (pad.shape === PcbPadShape.RoundRect) {
        shape = roundRect(w, h, Math.min(Math.max(pad.cornerRatio, 0), 0.5) * Math.min(w, h));
      } else if (pad.shape === PcbPadShape.Octagon) {
        shape = octagon(w, h);
      } else if (pad.shape === PcbPadShape.Round || pad.shape === PcbPadShape.Oblong) {
        // An ellipse-sized round pad is a stadium too (a round pad has equal sides in practice).
        shape = w >= h ? stadium(w, h) : stadium(h, w).map(([x, y, b]) => [-y, x, b] as const);
      } else {
        shape = roundRect(w, h, 0);
      }
      polyline(sink, pm, shape, true, outline);
      loops.push(flatten(pm, shape));
    }
  }
  if (drilled) {
    const hole = pcbHole(sink, pm, pad.drill, pad.slotLength, outline);
    if (pad.kind !== PcbPadKind.Hole) loops.push(hole);
  }
  // An aperture is an outline only.
  if (loops.length > 0 && pad.kind !== PcbPadKind.Aperture) sink.fill(loops, style, null);
  sink.point(apply(pm, 0, 0), style);
}

/** A via (PCB PRD D3): a filled ring of its diameter with the drill hole in it, outlined as hairlines; its centre is a node snap. */
function pcbVia(via: PcbVia, sink: DrawSink, m: Matrix, style: DrawStyle): void {
  const vm = placed(m, via.location, 0);
  const outline = hairline(style);
  arc(sink, vm, [0, 0], via.diameter / 2, 0, 2 * Math.PI, 0, outline);
  const loops = [circleLoop(vm, via.diameter)];
  if (via.drill > 0) {
    arc(sink, vm, [0, 0], via.drill / 2, 0, 2 * Math.PI, 0, outline);
    loops.push(circleLoop(vm, via.drill));
  }
  sink.fill(loops, style, null);
  sink.point(apply(vm, 0, 0), style);
}

/**
 * A pin (PCB PRD D2): a line from its location along `rotation` (radians) for `length`; both ends are endpoint snaps, and the free
 * end is where a wire joins. Its number and name (#942) are placed as the pin lies on the sheet, not in its block, so they read
 * upright on a turned or mirrored part too.
 */
function pcbPin(pin: PcbPin, sink: DrawSink, context: DrawContext, m: Matrix, style: DrawStyle): void {
  const [[x0, y0, x1, y1]] = pinMark(pin).lines;
  const from = apply(m, x0, y0);
  const to = apply(m, x1, y1);
  sink.segment(from, to, 0, style);
  const size = Math.hypot(m[0], m[1]);
  const place = multiply(translate(from[0], from[1]), scale(size, size));
  const { number, name, length, showName, showNumber } = pin;
  const lying = pinMark({ number, name, length, showName, showNumber, location: { x: 0, y: 0 }, rotation: Math.atan2(to[1] - from[1], to[0] - from[0]) });
  for (const mt of lying.texts) text(markTextEntity(mt), sink, context, place, style, true);
}

/**
 * A schematic entity (PCB PRD §5.5 C1) as its mark (`schematicMark`, which the DXF lowering draws too): strokes, circles, filled dots
 * and a text. Its point, where it joins a wire, is a node snap.
 */
function schematicEntity(entity: PcbJunction | PcbNoConnect | PcbLabel | PcbSheetSymbol | PcbBoardSymbol | PcbInstrument, sink: DrawSink, context: DrawContext, m: Matrix, style: DrawStyle): void {
  const mark = schematicMark(entity);
  if (mark === null) return;
  for (const [x0, y0, x1, y1] of mark.lines) sink.segment(apply(m, x0, y0), apply(m, x1, y1), 0, style);
  for (const round of mark.circles) arc(sink, m, [round.x, round.y], round.radius, 0, 2 * Math.PI, 0, style);
  for (const dot of mark.dots) {
    const dm = placed(m, new XYZ(dot.x, dot.y, 0), 0);
    arc(sink, dm, [0, 0], dot.radius, 0, 2 * Math.PI, 0, hairline(style));
    sink.fill([circleLoop(dm, dot.radius * 2)], style, null, 1);
  }
  for (const mt of mark.texts) text(markTextEntity(mt), sink, context, m, style);
  if (entity instanceof PcbSheetSymbol) {
    // A sheet symbol joins at its ports, not at its corner (§5.9 A9).
    for (const port of entity.ports) sink.point(apply(m, entity.location.x + port.x, entity.location.y + port.y), style);
    return;
  }
  if (entity instanceof PcbInstrument) {
    for (const { at: [x, y] } of instrumentTerminals(entity)) sink.point(apply(m, x, y), style);
    return;
  }
  if (entity instanceof PcbBoardSymbol) {
    for (const { a, b } of boardSignalEnds(entity)) for (const [x, y] of [a, b]) sink.point(apply(m, x, y), style);
    return;
  }
  sink.point(apply(m, entity.location.x, entity.location.y), style);
}

/**
 * A multiline: one polyline per element of its style, each at its offset from the reference line along the vertex's miter
 * (annotation PRD, Stage 4), in the element's colour, with the style's fill and square caps. The justification says which
 * line the reference runs along: Top the style's highest offset, Bottom its lowest, Zero the style's own zero. A style
 * without elements, or a multiline without a style, draws its reference line. The miter is taken as the file stores it,
 * which at a corner is the normal stretched to reach the joint; where it is missing, the left normal of the segment.
 */
function mline(entity: MLine, sink: DrawSink, m: Matrix, style: DrawStyle, context: DrawContext): void {
  const vertices = entity.vertices;
  const closed = (entity.flags & MLineFlags.Closed) !== 0;
  const elements = entity.style?.elements ?? [];
  if (elements.length === 0 || vertices.length < 2) {
    polyline(sink, m, vertices.map((v) => [v.position.x, v.position.y, 0] as const), closed, style);
    return;
  }
  const offsets = elements.map((e) => e.offset);
  const base = entity.justification === MLineJustification.Top ? -Math.max(...offsets) : entity.justification === MLineJustification.Bottom ? -Math.min(...offsets) : 0;
  const factor = entity.scaleFactor || 1;
  const miterOf = (i: number): [number, number] => {
    const v = vertices[i];
    if (Math.hypot(v.miter.x, v.miter.y) > 1e-12) return [v.miter.x, v.miter.y];
    // The segment that starts here, else the one that ended here; its left normal.
    const d = Math.hypot(v.direction.x, v.direction.y) > 0 ? v.direction : vertices[Math.max(0, i - 1)].direction;
    const length = Math.hypot(d.x, d.y) || 1;
    return [-d.y / length, d.x / length];
  };
  const miters = vertices.map((_, i) => miterOf(i));
  // Where element `e` runs at vertex `i`. The file's own element parameter (DXF group 41, the first of an element's: its distance
  // along the miter, which already has the style's offset, the justification, the scale and the corner's stretch) when it is
  // there. Else the offset along the miter: a unit miter is stretched by 1 / cos(half the turn) so that the lines of a bend
  // meet where the true parallels do; a miter longer than a unit is the stretched one already.
  const at = (e: number, i: number): readonly [number, number] => {
    const v = vertices[i];
    const stored = v.segments.length === elements.length ? v.segments[e].parameters[0] : undefined;
    const [mx, my] = miters[i];
    if (stored !== undefined && Number.isFinite(stored)) {
      const length = Math.hypot(mx, my) || 1;
      return [v.position.x + (mx / length) * stored, v.position.y + (my / length) * stored];
    }
    const k = (elements[e].offset + base) * factor;
    const d = Math.hypot(v.direction.x, v.direction.y) > 0 ? v.direction : vertices[Math.max(0, i - 1)].direction;
    const dl = Math.hypot(d.x, d.y);
    const length = Math.hypot(mx, my);
    const stretch = dl > 0 && length > 0 && length < 1.0001 ? 1 / Math.max(0.2, (mx * -d.y + my * d.x) / (dl * length)) : 1;
    return [v.position.x + mx * k * stretch, v.position.y + my * k * stretch];
  };
  const lines = elements.map((_, e) => vertices.map((_v, i) => at(e, i)));
  const lowest = offsets.indexOf(Math.min(...offsets));
  const highest = offsets.indexOf(Math.max(...offsets));
  const styleFlags = entity.style?.flags ?? 0;
  const fill = entity.style ? context.rgbOf(entity.style.fillColor) : null;
  if ((styleFlags & MLineStyleFlags.FillOn) !== 0 && fill !== null && lowest !== highest) {
    const loop = [...lines[highest], ...[...lines[lowest]].reverse()].flatMap(([x, y]) => apply(m, x, y));
    sink.fill([loop], { ...style, rgb: fill, byLayer: false, linetype: 0 }, null);
  }
  elements.forEach((element, i) => {
    const own = context.rgbOf(element.color);
    const elementStyle = own === null ? style : { ...style, rgb: own, byLayer: false };
    polyline(sink, m, lines[i].map(([x, y]) => [x, y, 0] as const), closed, elementStyle);
  });
  if (!closed && lowest !== highest) {
    const cap = (first: boolean): void => {
      const at = first ? 0 : vertices.length - 1;
      sink.segment(apply(m, lines[lowest][at][0], lines[lowest][at][1]), apply(m, lines[highest][at][0], lines[highest][at][1]), 0, style);
    };
    if ((entity.flags & MLineFlags.NoStartCaps) === 0 && (styleFlags & MLineStyleFlags.StartSquareCap) !== 0) cap(true);
    if ((entity.flags & MLineFlags.NoEndCaps) === 0 && (styleFlags & MLineStyleFlags.EndSquareCap) !== 0) cap(false);
  }
}

/** The world polygon of a clip boundary given in the picture's own coordinates by `at`: flat x, y pairs, or null for none. */
function clipPolygon(boundary: readonly (readonly [number, number])[], at: (x: number, y: number) => Vec2): number[] | null {
  if (boundary.length < 2) return null;
  const corners = boundary.length === 2
    ? [[boundary[0][0], boundary[0][1]], [boundary[1][0], boundary[0][1]], [boundary[1][0], boundary[1][1]], [boundary[0][0], boundary[1][1]]] as const
    : boundary;
  return corners.flatMap(([x, y]) => at(x, y));
}

/**
 * A PDF underlay (annotation PRD D26): its page through `matrix` (page units to world: the underlay's insertion point,
 * rotation and scale), clipped by its boundary, which is given in the same page units. A sink without `underlay` gets the
 * clip boundary as a frame, since the page's own size is not in the drawing.
 */
function underlay(entity: PdfUnderlay, sink: DrawSink, m: Matrix, style: DrawStyle, context: DrawContext): void {
  const place = multiply(multiply(m, ocs(entity.normal)), multiply(translate(entity.insertPoint.x, entity.insertPoint.y), multiply(rotate(entity.rotation), scale(entity.xScale || 1, entity.yScale || 1))));
  const clip = clipPolygon(entity.clipBoundaryVertices.map((p) => [p.x, p.y] as const), (x, y) => apply(place, x, y));
  if (sink.underlay) sink.underlay(place, entity, clip, style);
  if (clip !== null && (context.options.frames ?? true)) {
    for (let i = 0; i < clip.length; i += 2) sink.segment([clip[i], clip[i + 1]], [clip[(i + 2) % clip.length], clip[(i + 3) % clip.length]], 0, style);
  }
}

function styleOf(entity: Entity, layer: Layer | null, lineType: LineType | null, context: DrawContext, parent: Parent): DrawStyle {
  const linetype = context.linetypes.index(lineType?.name);
  const index = context.indexOf(layer);
  // The model-space entity's layer: this entity's own at the top, its INSERT's inside a block.
  const top = context.indexOf(parent.top ?? layer);
  // A view's correction factor (D22) divides a weight of the entity's own or its layer's; ByBlock's came corrected already.
  const weight = entity.lineWeight === LineWeightType.ByBlock ? weightOf(entity.lineWeight, layer, parent) : weightOf(entity.lineWeight, layer, parent) / context.correction;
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

/** Whether a pad of a part on a board is a lead's in a hole that is not plated (Q-D14): its copper is on the side it is soldered on, whatever layer its footprint has it on. */
const isBareLead = (pad: PcbPad, board: PcbBoard | null): boolean => pad.kind === PcbPadKind.ThroughHole && board !== null && !(pad.plated && board.rules.platesHoles);

// An INSERT: its block through its transform, once per row and column.
function insert(entity: Insert, record: BlockRecord, sink: DrawSink, context: DrawContext, parent: Parent,
  layer: Layer | null, style: DrawStyle, linetype: LineType | null): void {
  const base = record.begin.basePoint;
  const place = multiply(ocs(entity.normal), multiply(translate(entity.insertPoint.x, entity.insertPoint.y), rotate(entity.rotation)));
  const shape = multiply(scale(entity.xScale, entity.yScale), translate(-base.x, -base.y));
  const rows = Math.max(1, entity.rowCount);
  const columns = Math.max(1, entity.columnCount);
  const part = entity.pcb?.part ?? null;
  const within = part === null ? parent : { ...parent, flip: parent.flip !== part.bottom, board: boardOfSpace(context.document, entity.owner?.handle) };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const cell = multiply(place, multiply(translate(c * entity.columnSpacing, r * entity.rowSpacing), shape));
      block(record, cell, sink, context, parent.space === null ? within : { ...within, space: parent.space.within(entity, c, r) }, layer, style, linetype);
    }
  }
}

function block(record: BlockRecord, matrix: Matrix, sink: DrawSink, context: DrawContext, parent: Parent,
  layer: Layer | null, style: DrawStyle | null, linetype: LineType | null): void {
  if (parent.depth >= MAX_DEPTH || parent.blocks.includes(record)) return;
  const inner: Parent = {
    flip: parent.flip,
    board: parent.board,
    matrix: multiply(parent.matrix, matrix),
    layer,
    style,
    linetype,
    top: parent.top ?? layer,
    depth: parent.depth + 1,
    blocks: [...parent.blocks, record],
    space: parent.space,
  };
  if (sink.block?.(record, inner.matrix)) return;
  for (const entity of context.blockOrder.of(record)) draw(entity, sink, context, inner);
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

const NO_TEXT_STYLE: TextStyleInfo = { font: { name: '' }, width: 1, oblique: 0, backward: false, upsideDown: false };

/** A STYLE record as the text engine takes it (annotation PRD D2): its font, width factor, lean and generation flags. */
function textStyleInfo(style: TextStyle | null, mirror: number): TextStyleInfo {
  const backward = (mirror & TextMirrorFlag.Backward) !== 0;
  const upsideDown = (mirror & TextMirrorFlag.UpsideDown) !== 0;
  if (style === null) return { ...NO_TEXT_STYLE, backward, upsideDown };
  return {
    font: style.bigFontFilename ? { name: style.filename, bigFont: style.bigFontFilename } : { name: style.filename },
    width: style.width || 1,
    oblique: style.obliqueAngle,
    backward,
    upsideDown,
  };
}

const horizontalOf = (h: TextHorizontalAlignment): 'left' | 'center' | 'right' | 'aligned' | 'middle' | 'fit' =>
  h === TextHorizontalAlignment.Center ? 'center' : h === TextHorizontalAlignment.Right ? 'right' : h === TextHorizontalAlignment.Aligned ? 'aligned'
    : h === TextHorizontalAlignment.Middle ? 'middle' : h === TextHorizontalAlignment.Fit ? 'fit' : 'left';

const verticalOf = (v: TextVerticalAlignmentType): 'baseline' | 'bottom' | 'middle' | 'top' =>
  v === TextVerticalAlignmentType.Bottom ? 'bottom' : v === TextVerticalAlignmentType.Middle ? 'middle' : v === TextVerticalAlignmentType.Top ? 'top' : 'baseline';

/** `bars` keeps the line codes (%%o, a bar over a pin's name), which a TEXT otherwise draws without. */
function text(entity: TextEntity, sink: DrawSink, context: DrawContext, m: Matrix, style: DrawStyle, bars = false): void {
  const value = plainText(entity.value);
  if (value.trim() === '') return;
  const om = multiply(m, ocs(entity.normal));
  const h = entity.horizontalAlignment;
  const v = entity.verticalAlignment;
  let rotation = entity.rotation;
  let anchor = entity.insertPoint;
  let length: number | undefined;
  if (h === TextHorizontalAlignment.Aligned || h === TextHorizontalAlignment.Fit) {
    // The baseline runs from the insertion point to the alignment point; the engine fits the text between them.
    const dx = entity.alignmentPoint.x - entity.insertPoint.x;
    const dy = entity.alignmentPoint.y - entity.insertPoint.y;
    length = Math.hypot(dx, dy);
    if (length > 0) rotation = Math.atan2(dy, dx);
  } else if (h !== TextHorizontalAlignment.Left || v !== TextVerticalAlignmentType.Baseline) {
    anchor = entity.alignmentPoint;
  }
  const info = textStyleInfo(entity.style, entity.mirror);
  const layout = context.engine.line({
    value: bars ? entity.value : value,
    height: entity.height,
    width: entity.widthFactor || 1,
    oblique: entity.obliqueAngle,
    horizontal: horizontalOf(h),
    vertical: verticalOf(v),
    length,
    style: info,
  });
  emitText(sink, context, textPlace(om, anchor.x, anchor.y, rotation, info, context), layout, style, value, null);
}

/** Text coordinates to world: the anchor, the rotation, and the view's correction around the anchor (D22). The mirror is the engine's: it comes on each glyph. */
function textPlace(m: Matrix, x: number, y: number, rotation: number, _info: TextStyleInfo, context: DrawContext): Matrix {
  const k = 1 / context.correction;
  return multiply(multiply(m, translate(x, y)), multiply(rotate(rotation), scale(k, k)));
}

/** What an MTEXT, an attribute's multiline value or a multileader's text asks for. */
interface MTextSpec {
  insertPoint: XYZ;
  /** The text's X axis; a zero vector means none. */
  direction: XYZ;
  value: string;
  height: number;
  rectangleWidth: number;
  attachment: number;
  lineSpacing: number;
  exactSpacing: boolean;
  textStyle: TextStyle | null;
  columns?: { count: number; width: number; gutter: number; heights: readonly number[] };
  background?: { scale: number; color: Color; useWindow: boolean; fill: boolean; frame: boolean; transparency: number | undefined };
  /** The text's own colour when it is not the entity's. */
  color?: Color;
}

function mtext(sink: DrawSink, context: DrawContext, m: Matrix, spec: MTextSpec, style: DrawStyle): void {
  if (spec.height <= 0) return;
  // The direction is the text's X axis in world coordinates; a zero vector means none.
  const rotation = spec.direction.x === 0 && spec.direction.y === 0 ? 0 : Math.atan2(spec.direction.y, spec.direction.x);
  const info = textStyleInfo(spec.textStyle, spec.textStyle?.mirrorFlag ?? 0);
  const layout = context.engine.rich({
    value: spec.value,
    height: spec.height,
    boxWidth: spec.rectangleWidth,
    attachment: spec.attachment || 1,
    lineSpacing: spec.lineSpacing || 1,
    exactSpacing: spec.exactSpacing,
    style: info,
    columns: spec.columns,
  });
  const own = spec.color !== undefined ? context.rgbOf(spec.color) : null;
  const colored = own === null ? style : { ...style, rgb: own, byLayer: false };
  emitText(sink, context, textPlace(m, spec.insertPoint.x, spec.insertPoint.y, rotation, info, context), layout, colored, plainContent(spec.value, true),
    spec.background ? { ...spec.background, height: spec.height } : null);
}

/** The colour of a run: its own, or the text's. */
function runStyle(style: DrawStyle, color: RunColor, context: DrawContext): DrawStyle {
  if (color === undefined) return style;
  const rgb: Rgb | null = 'rgb' in color ? [(color.rgb >> 16) & 255, (color.rgb >> 8) & 255, color.rgb & 255]
    : color.index >= 1 && color.index <= 255 ? context.rgbOf(Color.fromIndex(color.index)) : null;
  return rgb === null ? style : { ...style, rgb, byLayer: false };
}

/**
 * Draws a laid-out text (D3): its mask, its glyphs, its rules and its frame, through `place` (text coordinates to world),
 * between `text(true)` and `text(false)` for a sink that writes searchable text (D14). A glyph's matrix takes glyph space
 * to world: the glyph's height, width factor and lean, then its pen position, then the placement. A space draws nothing.
 */
function emitText(sink: DrawSink, context: DrawContext, place: Matrix, layout: TextLayout, style: DrawStyle,
  content: string, mask: { scale: number; color: Color; useWindow: boolean; fill: boolean; frame: boolean; transparency: number | undefined; height: number } | null): void {
  if (layout.glyphs.length === 0 && layout.rules.length === 0) return;
  sink.text?.(true, content);
  const mode = sink.textMode ?? 'glyphs';
  if (mask) {
    const margin = ((mask.scale - 1) * mask.height) / 2;
    const [x0, y0, x1, y1] = layout.box;
    const corners = [[x0 - margin, y0 - margin], [x1 + margin, y0 - margin], [x1 + margin, y1 + margin], [x0 - margin, y1 + margin]];
    const background: Rgb = context.background === 'dark' ? [0, 0, 0] : [255, 255, 255];
    const own = mask.useWindow ? null : context.rgbOf(mask.color);
    if (mask.fill) sink.fill([corners.flatMap(([x, y]) => apply(place, x, y))], { ...style, rgb: own ?? background, byLayer: false, linetype: 0 }, null, mask.transparency ?? 1);
    if (mask.frame) {
      const frame = { ...style, linetype: 0 };
      for (let i = 0; i < 4; i++) sink.segment(apply(place, corners[i][0], corners[i][1]), apply(place, corners[(i + 1) % 4][0], corners[(i + 1) % 4][1]), 0, frame);
    }
  }
  for (const glyph of layout.glyphs) {
    if (glyph.char.trim() === '') continue;
    const glyphStyle = runStyle(style, glyph.color, context);
    // A mirrored glyph (TEXT's backward and upside-down flags) is laid out with its pen position and a negative advance by the
    // engine; its shape is mirrored here, about the pen position (x) and the baseline (y).
    const sx = glyph.backward === true ? -1 : 1;
    const sy = glyph.upsideDown === true ? -1 : 1;
    const lean = Math.tan(glyph.oblique) * glyph.height;
    const matrix = multiply(place, [sx * glyph.width * glyph.height, 0, sx * lean, sy * glyph.height, glyph.x, glyph.y]);
    if (mode !== 'glyphs') {
      const shape = glyph.font.shape(glyph.char);
      if (shape !== null && (shape.kind === 'stroke' || mode === 'outlines')) {
        sink.pen?.(matrix[4], matrix[5]);
        glyphShape(sink, matrix, shape.kind, flattenShape(shape), { ...glyphStyle, linetype: 0 });
        continue;
      }
    }
    sink.glyph(matrix, { char: glyph.char, font: glyph.font }, glyphStyle);
  }
  const plain = { ...style, linetype: 0 };
  for (const rule of layout.rules) sink.segment(apply(place, rule.x1, rule.y1), apply(place, rule.x2, rule.y2), 0, runStyle(plain, rule.color, context));
  sink.text?.(false);
}

/** A glyph's shape as segments (a stroke) or filled loops (an outline), through `matrix`. */
function glyphShape(sink: DrawSink, matrix: Matrix, kind: 'outline' | 'stroke', polylines: readonly (readonly (readonly [number, number])[])[], style: DrawStyle): void {
  if (kind === 'stroke') {
    for (const line of polylines) {
      for (let i = 0; i + 1 < line.length; i++) sink.segment(apply(matrix, line[i][0], line[i][1]), apply(matrix, line[i + 1][0], line[i + 1][1]), 0, style);
    }
    return;
  }
  for (const loops of outlineFills(polylines)) sink.fill(loops.map((loop) => loop.flatMap(([x, y]) => apply(matrix, x, y))), style, null, 1);
}

/**
 * An outline glyph's contours grouped for the sink's fills, whose first loop is a boundary and the others its holes: a
 * contour turning the way the first one does starts a fill, one turning the other way is a hole of the fill before it.
 */
export function outlineFills(contours: readonly (readonly (readonly [number, number])[])[]): (readonly [number, number])[][][] {
  const area = (c: readonly (readonly [number, number])[]): number => {
    let a = 0;
    for (let i = 0; i < c.length; i++) a += c[i][0] * c[(i + 1) % c.length][1] - c[(i + 1) % c.length][0] * c[i][1];
    return a / 2;
  };
  const fills: (readonly [number, number])[][][] = [];
  let outer = 0;
  for (const contour of contours) {
    if (contour.length < 3) continue;
    const a = area(contour);
    if (a === 0) continue;
    if (fills.length === 0 || Math.sign(a) === Math.sign(outer)) {
      outer = a;
      fills.push([[...contour]]);
    } else {
      fills[fills.length - 1].push([...contour]);
    }
  }
  return fills;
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
  // A PCB pour (docs/mercator_pcb_PRD.md D12, §5.6 B6): its fill is derived from its outline, net and rules, and the page draws it; the
  // hatch shows its outline alone, so the fill is never covered by the whole outline filled.
  if (entity.pcb?.zone !== null && entity.pcb?.zone !== undefined) {
    for (const loop of loops) {
      for (let i = 0; i + 1 < loop.length; i += 2) {
        const j = (i + 2) % loop.length;
        sink.segment([loop[i], loop[i + 1]], [loop[j], loop[j + 1]], 0, style);
      }
    }
    return;
  }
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
    // A sink that asks for lines gets the pattern's real lines (a plot); one that they would swamp gets the fill.
    const lines = sink.hatchLines ? hatchLines(loops, pattern, MAX_DASH_SEGMENTS) : null;
    if (lines) {
      const plain = { ...style, linetype: 0 };
      for (const line of lines) sink.segment(line.a, line.b, 0, plain);
      continue;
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
  return value > 255 ? context.trueColor((value >> 16) & 255, (value >> 8) & 255, value & 255) : context.rgbOf(Color.fromIndex(value));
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

// A leader is drawn by its own geometry (annotation PRD D29, M12): the parts the shared layout gives (`layoutLeader`, `layoutMultiLeader`, in the
// CAD library, so the builder and the plot see the same ones): the lines cut by their arrow, the arrow by its block or the closed filled one,
// the landing, the text with its frame and mask, and a block as content.
function leaderParts(parts: readonly LeaderPart[], sink: DrawSink, context: DrawContext, parent: Parent, layer: Layer | null,
  style: DrawStyle, linetype: LineType | null, textStyle: TextStyle | null, textColor: Color | undefined, contentBlock: BlockRecord | null): void {
  const m = parent.matrix;
  for (const part of parts) {
    if (part.kind === 'line') {
      polyline(sink, m, part.points.map((p) => [p[0], p[1], 0] as const), false, style);
    } else if (part.kind === 'arrow') {
      const record = part.name === '' ? null : context.document.blockRecords.get(part.name);
      if (record !== null && record !== undefined) {
        // The arrow's block holds a unit arrow with its tip at the origin and its body towards -x.
        const placement = multiply(translate(part.tip[0], part.tip[1]), multiply(rotate(Math.atan2(part.body[1], part.body[0]) + Math.PI), scale(part.size, part.size)));
        block(record, placement, sink, context, parent, layer, style, linetype);
      } else if (!isTickArrow(part.name)) {
        arrowhead(sink, m, part.tip[0], part.tip[1], part.tip[0] + part.body[0], part.tip[1] + part.body[1], part.size, style);
      }
    } else if (part.kind === 'text') {
      mtext(sink, context, m, {
        insertPoint: new XYZ(part.at[0], part.at[1], 0),
        direction: new XYZ(part.direction[0], part.direction[1], 0),
        value: part.value,
        height: part.height,
        rectangleWidth: part.boxWidth,
        attachment: part.attachment,
        lineSpacing: part.lineSpacing,
        exactSpacing: false,
        textStyle,
        color: textColor,
        background: part.mask || part.frame
          ? { scale: 1, color: Color.fromIndex(256), useWindow: part.mask, fill: part.mask, frame: part.frame, transparency: undefined } : undefined,
      }, style);
    } else if (contentBlock !== null) {
      const base = contentBlock.begin.basePoint;
      const placement = multiply(translate(part.at[0], part.at[1]),
        multiply(rotate(part.rotation), multiply(scale(part.scale[0], part.scale[1]), translate(-base.x, -base.y))));
      block(contentBlock, placement, sink, context, parent, layer, style, linetype);
    }
  }
}

function leader(entity: Leader, sink: DrawSink, context: DrawContext, parent: Parent, layer: Layer | null, style: DrawStyle, linetype: LineType | null): void {
  leaderParts(layoutLeader(entity), sink, context, parent, layer, style, linetype, null, undefined, null);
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
  const data = entity.contextData;
  leaderParts(layoutMultiLeader(geometryOfMultiLeader(entity)), sink, context, parent, layer, style, linetype,
    data.textStyle ?? entity.textStyle, data.textColor, data.blockContent);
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
  if (entity instanceof RasterImage && sink.image) {
    // The unit square onto the picture: its width and height in pixels along the pixel vectors, from the insertion point.
    const matrix = multiply(m, [u.x * entity.size.x, u.y * entity.size.x, v.x * height, v.y * height, entity.insertPoint.x, entity.insertPoint.y]);
    const whole = !(entity.clippingState && entity.clipBoundaryVertices.length >= 2);
    sink.image(matrix, entity, whole ? null : world.flatMap((p) => [p[0], p[1]]), style);
  }
  // The frame, for a picture without a sink for it, and on screen over it.
  if (context.options.frames ?? true) for (let i = 0; i < world.length; i++) sink.segment(world[i], world[(i + 1) % world.length], 0, style);
}
