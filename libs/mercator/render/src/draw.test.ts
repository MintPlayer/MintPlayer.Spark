import {
  Arc, AttributeEntity, AttributeFlags, BlockRecord, blockModelSpaceName, CadDocument, Circle, Color, DimensionLinear, Ellipse, Entity, Hatch, HatchArcEdge,
  HatchBoundaryPath, HatchLineEdge, HatchPolylineEdge, Insert, Layer, LayerFlags, Leader, Line, LineType, LineTypeSegment, LineWeightType,
  LwPolyline, LwPolylineVertex, MText, Solid, Spline, TextEntity, TextHorizontalAlignment, TextVerticalAlignmentType, Wipeout, XY,
  HatchPatternLine, Point, STYLE_APP, Transparency, Viewport, XYZ, writeKeyValues,
} from '@mintplayer/mercator-cad';
import { DEFAULT_LINE_WEIGHT_MM, DrawContext, drawEntity, entityBounds, mtextLines, plainText, splinePoints, type DrawSink, type DrawStyle, type FillPattern, type GlyphRef, type Matrix, type Vec2 } from './draw';
import type { GlyphSource } from './text';

/** Every glyph half a text height wide, cells in the order asked. */
const glyphs: GlyphSource & { asked: string[] } = {
  asked: [],
  glyph(char: string) {
    if (!this.asked.includes(char)) this.asked.push(char);
    return { index: this.asked.indexOf(char), advance: 0.5 };
  },
};

const X = 152_345.678;
const Y = 171_234.567;

/** What a drawing sends to its sink, in order. */
class Recorder implements DrawSink {
  segments: { a: Vec2; b: Vec2; dist: number; style: DrawStyle }[] = [];
  arcs: { center: Vec2; radius: number; start: number; sweep: number; style: DrawStyle }[] = [];
  points: Vec2[] = [];
  glyphs: { at: Vec2; height: number; rotation: number; width: number; index: number; char: string; matrix: Matrix }[] = [];
  fills: { loops: number[][]; style: DrawStyle; pattern: FillPattern | null; alpha?: number }[] = [];
  segment(a: Vec2, b: Vec2, dist: number, style: DrawStyle): void {
    this.segments.push({ a, b, dist, style });
  }
  arc(center: Vec2, radius: number, start: number, sweep: number, _dist: number, style: DrawStyle): void {
    this.arcs.push({ center, radius, start, sweep, style });
  }
  point(at: Vec2): void {
    this.points.push(at);
  }
  glyph(matrix: Matrix, glyph: GlyphRef): void {
    // The old reading of a glyph's matrix: its place, height, rotation and width factor; the cell the source gave its character.
    const height = Math.hypot(matrix[2], matrix[3]);
    this.glyphs.push({ at: [matrix[4], matrix[5]], height, rotation: Math.atan2(matrix[1], matrix[0]), width: Math.hypot(matrix[0], matrix[1]) / height, index: glyphs.asked.indexOf(glyph.char), char: glyph.char, matrix });
  }
  fill(loops: number[][], style: DrawStyle, pattern: FillPattern | null, alpha?: number): void {
    this.fills.push({ loops, style, pattern, alpha });
  }
}

interface Drawing {
  document: CadDocument;
  layer0: Layer;
  model: BlockRecord;
}

function drawing(): Drawing {
  const document = new CadDocument();
  const layer0 = new Layer('0');
  document.layers.add(layer0);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  return { document, layer0, model };
}

function add<T extends Entity>(owner: BlockRecord, entity: T, layer: Layer | null = null): T {
  entity.layer = layer;
  entity.owner = owner;
  owner.entities.push(entity);
  return entity;
}

function block(d: Drawing, name: string, base: [number, number] = [0, 0]): BlockRecord {
  const record = new BlockRecord(name);
  record.begin.basePoint = new XYZ(base[0], base[1], 0);
  d.document.blockRecords.add(record);
  return record;
}

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const line = new Line();
  line.startPoint = new XYZ(x0, y0, 0);
  line.endPoint = new XYZ(x1, y1, 0);
  return line;
}

function record(d: Drawing, entity: Entity): Recorder {
  const sink = new Recorder();
  drawEntity(entity, sink, new DrawContext(d.document, { glyphs }));
  return sink;
}

function polygonArea(loop: readonly number[]): number {
  let a = 0;
  for (let i = 0; i < loop.length; i += 2) a += loop[i] * loop[(i + 3) % loop.length] - loop[(i + 2) % loop.length] * loop[i + 1];
  return Math.abs(a / 2);
}

describe('INSERT', () => {
  it('draws its block through the base point, scale, rotation and insertion point', () => {
    const d = drawing();
    const b = block(d, 'B', [1, 0]);
    add(b, line(1, 0, 2, 0), d.layer0);
    const insert = add(d.model, new Insert(), d.layer0);
    insert.block = b;
    insert.insertPoint = new XYZ(X, Y, 0);
    insert.rotation = Math.PI / 2;
    insert.xScale = 2;
    insert.yScale = 2;
    const [s] = record(d, insert).segments;
    expect(s.a[0]).toBeCloseTo(X, 9);
    expect(s.a[1]).toBeCloseTo(Y, 9);
    expect(s.b[0]).toBeCloseTo(X, 9);
    expect(s.b[1]).toBeCloseTo(Y + 2, 9);
  });

  it('draws its attributes, but not a hidden one', () => {
    const d = drawing();
    const insert = add(d.model, new Insert(), d.layer0);
    for (const [value, flags] of [['12', AttributeFlags.None], ['hoek', AttributeFlags.Hidden]] as const) {
      const attribute = new AttributeEntity();
      attribute.value = value;
      attribute.flags = flags;
      attribute.layer = d.layer0;
      insert.attributes.push(attribute);
    }
    expect(record(d, insert).glyphs).toHaveLength(2);
  });

  it('repeats its block over rows and columns', () => {
    const d = drawing();
    const b = block(d, 'B');
    add(b, line(0, 0, 1, 0), d.layer0);
    const insert = add(d.model, new Insert(), d.layer0);
    insert.block = b;
    insert.columnCount = 3;
    insert.columnSpacing = 10;
    insert.rowCount = 2;
    insert.rowSpacing = 5;
    const starts = record(d, insert).segments.map((s) => `${s.a[0]},${s.a[1]}`).sort();
    expect(starts).toEqual(['0,0', '0,5', '10,0', '10,5', '20,0', '20,5']);
  });

  it('gives ByBlock its colour, and layer 0 its layer, as AutoCAD does', () => {
    const d = drawing();
    const walls = new Layer('MUREN');
    walls.color = Color.fromIndex(3);
    d.document.layers.add(walls);
    const b = block(d, 'B');
    const byBlock = add(b, line(0, 0, 1, 0), d.layer0);
    byBlock.color = new Color(0);
    add(b, line(0, 1, 1, 1), d.layer0);
    const insert = add(d.model, new Insert(), walls);
    insert.block = b;
    const context = new DrawContext(d.document, { glyphs });
    const sink = new Recorder();
    drawEntity(insert, sink, context);
    // ByBlock takes the INSERT's colour, which is its layer's; a ByLayer entity on layer 0 takes the INSERT's layer.
    expect(sink.segments.map((s) => [...s.style.rgb])).toEqual([[0, 255, 0], [0, 255, 0]]);
    expect(sink.segments.map((s) => context.layers[s.style.layer].name)).toEqual(['MUREN', 'MUREN']);
    expect(sink.segments.every((s) => s.style.byLayer)).toBe(true);
    insert.color = Color.fromIndex(1);
    const red = record(d, insert);
    expect([...red.segments[0].style.rgb]).toEqual([255, 0, 0]);
    expect(red.segments[0].style.byLayer).toBe(false);
  });

  it('stops at a block that inserts itself', () => {
    const d = drawing();
    const b = block(d, 'B');
    add(b, line(0, 0, 1, 0), d.layer0);
    const inner = add(b, new Insert(), d.layer0);
    inner.block = b;
    const insert = add(d.model, new Insert(), d.layer0);
    insert.block = b;
    expect(record(d, insert).segments).toHaveLength(1);
  });

  it('turns a circle into chords under an unequal scale', () => {
    const d = drawing();
    const b = block(d, 'B');
    const circle = add(b, new Circle(), d.layer0);
    circle.radius = 1;
    const insert = add(d.model, new Insert(), d.layer0);
    insert.block = b;
    insert.insertPoint = new XYZ(X, Y, 0);
    insert.xScale = 2;
    const sink = record(d, insert);
    expect(sink.arcs).toHaveLength(0);
    const xs = sink.segments.map((s) => s.a[0] - X);
    expect(Math.max(...xs)).toBeCloseTo(2, 6);
    expect(Math.min(...xs)).toBeCloseTo(-2, 6);
  });
});

describe('styles', () => {
  it('takes a linetype from the drawing’s own table', () => {
    const d = drawing();
    const dashed = new LineType('STREEP');
    for (const length of [0.5, -0.25]) {
      const segment = new LineTypeSegment();
      segment.length = length;
      dashed.segments.push(segment);
    }
    d.document.lineTypes.add(dashed);
    const l = add(d.model, line(0, 0, 1, 0), d.layer0);
    l.lineType = dashed;
    const context = new DrawContext(d.document, { glyphs });
    const sink = new Recorder();
    drawEntity(l, sink, context);
    expect(sink.segments[0].style.linetype).toBe(context.linetypes.index('STREEP'));
    expect(sink.segments[0].style.linetype).toBeGreaterThan(0);
  });

  it('resolves a lineweight as AutoCAD does: its own, its layer’s, its INSERT’s, and Default 0.25 mm (D55)', () => {
    const d = drawing();
    const walls = new Layer('MUREN');
    walls.lineWeight = LineWeightType.W50;
    d.document.layers.add(walls);
    const own = add(d.model, line(0, 0, 1, 0), walls);
    own.lineWeight = LineWeightType.W200;
    expect(record(d, own).segments[0].style.weight).toBeCloseTo(2, 12);
    // ByLayer, the default: its layer's, and Default's 0.25 mm on a layer that has none of its own.
    expect(record(d, add(d.model, line(0, 0, 1, 0), walls)).segments[0].style.weight).toBeCloseTo(0.5, 12);
    expect(record(d, add(d.model, line(0, 0, 1, 0), d.layer0)).segments[0].style.weight).toBeCloseTo(DEFAULT_LINE_WEIGHT_MM, 12);
    const thin = add(d.model, line(0, 0, 1, 0), walls);
    thin.lineWeight = LineWeightType.W0;
    expect(record(d, thin).segments[0].style.weight).toBe(0);
    // ByBlock: the INSERT's weight, which is its layer's here.
    const b = block(d, 'B');
    add(b, line(0, 0, 1, 0), d.layer0).lineWeight = LineWeightType.ByBlock;
    const insert = add(d.model, new Insert(), walls);
    insert.block = b;
    expect(record(d, insert).segments[0].style.weight).toBeCloseTo(0.5, 12);
    // ByBlock at the top, outside any block: Default.
    const top = add(d.model, line(0, 0, 1, 0), walls);
    top.lineWeight = LineWeightType.ByBlock;
    expect(record(d, top).segments[0].style.weight).toBeCloseTo(DEFAULT_LINE_WEIGHT_MM, 12);
  });

  it('scales a line’s pattern by its own linetype scale times the drawing’s $LTSCALE (D55)', () => {
    const d = drawing();
    const l = add(d.model, line(0, 0, 1, 0), d.layer0);
    expect(record(d, l).segments[0].style.pattern).toBe(1);
    l.lineTypeScale = 0.2;
    d.document.header.lineTypeScale = 2;
    expect(record(d, l).segments[0].style.pattern).toBeCloseTo(0.4, 12);
    const arc = add(d.model, new Arc(), d.layer0);
    arc.radius = 1;
    arc.endAngle = Math.PI;
    arc.lineTypeScale = 0.5;
    expect(record(d, arc).arcs[0].style.pattern).toBeCloseTo(1, 12);
  });

  it('places a shaped linetype’s geometry once per period scaled by the line’s pattern, at that size (D55)', () => {
    const d = drawing();
    const shape = block(d, 'SHAPE');
    add(shape, line(0, 0, 0, 1), d.layer0);
    const shaped = new LineType('FENCE');
    for (const length of [1, -1]) {
      const segment = new LineTypeSegment();
      segment.length = length;
      shaped.segments.push(segment);
    }
    writeKeyValues(shaped, STYLE_APP, { shape: 'SHAPE' });
    d.document.lineTypes.add(shaped);
    const l = add(d.model, line(0, 0, 10, 0), d.layer0);
    l.lineType = shaped;
    // The line itself, then a 1 m post every 2 m period: 5 of them, at 0, 2, 4, 6 and 8.
    const posts = (scale: number): { x: number; height: number }[] => {
      l.lineTypeScale = scale;
      return record(d, l).segments.slice(1).map((s) => ({ x: s.a[0], height: s.b[1] - s.a[1] }));
    };
    expect(posts(1).map((p) => p.x)).toEqual([0, 2, 4, 6, 8]);
    // At half the scale: a post every metre, half as tall.
    const half = posts(0.5);
    expect(half.map((p) => p.x)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(half.every((p) => Math.abs(p.height - 0.5) < 1e-9)).toBe(true);
  });

  it('leaves out what is on a layer that is off or frozen, but still boxes it', () => {
    const d = drawing();
    const hidden = new Layer('VERBORGEN');
    hidden.isOn = false;
    d.document.layers.add(hidden);
    const frozen = new Layer('BEVROREN');
    frozen.layerFlags = LayerFlags.Frozen;
    d.document.layers.add(frozen);
    const off = add(d.model, line(0, 0, 1, 0), hidden);
    const cold = add(d.model, line(0, 0, 1, 0), frozen);
    expect(record(d, off).segments).toHaveLength(0);
    expect(record(d, cold).segments).toHaveLength(0);
    expect(entityBounds(off, new DrawContext(d.document, { glyphs }))).toEqual([0, 0, 1, 0]);
  });

  /** An INSERT on a layer, with a block that draws one line on layer 0 and one on a layer of its own (§5.21). */
  function layeredInsert(insertLayer: Layer): { d: Drawing; insert: Insert; own: Layer; context: () => DrawContext } {
    const d = drawing();
    d.document.layers.add(insertLayer);
    const own = new Layer('EIGEN');
    d.document.layers.add(own);
    const b = block(d, 'B');
    add(b, line(0, 0, 1, 0), d.layer0);
    add(b, line(0, 1, 1, 1), own);
    const insert = add(d.model, new Insert(), insertLayer);
    insert.block = b;
    return { d, insert, own, context: () => new DrawContext(d.document, { glyphs }) };
  }

  function drawn(entity: Entity, context: DrawContext, mode?: 'shown' | 'all' | 'hidden'): string[] {
    const sink = new Recorder();
    drawEntity(entity, sink, context, mode);
    return sink.segments.map((s) => `${context.layers[s.style.layer].name}/${context.layers[s.style.top].name}`);
  }

  it('hides only what is on an INSERT’s layer when that layer is off, as AutoCAD does (§5.21)', () => {
    const off = new Layer('UIT');
    off.isOn = false;
    const { insert, context } = layeredInsert(off);
    // The block's layer-0 line takes the INSERT's layer, which is off; its own layer's line still shows.
    expect(drawn(insert, context())).toEqual(['EIGEN/UIT']);
  });

  it('hides a whole block when its INSERT’s layer is frozen (§5.21)', () => {
    const frozen = new Layer('BEVROREN');
    frozen.layerFlags = LayerFlags.Frozen;
    const { insert, context } = layeredInsert(frozen);
    expect(drawn(insert, context())).toEqual([]);
  });

  it('gives each primitive its own layer and its top-level entity’s, and draws hidden ones apart (§5.21)', () => {
    const frozen = new Layer('BEVROREN');
    frozen.layerFlags = LayerFlags.Frozen;
    const { insert, context } = layeredInsert(frozen);
    // All of it, with both layers: what the viewer's scenes hold, the state deciding on the GPU.
    expect(drawn(insert, context(), 'all')).toEqual(['BEVROREN/BEVROREN', 'EIGEN/BEVROREN']);
    // What the shown pass leaves out, and only that: a raster draws it first, under the shown layers.
    expect(drawn(insert, context(), 'hidden')).toEqual(['BEVROREN/BEVROREN', 'EIGEN/BEVROREN']);
    insert.layer = context().layers[0];
    expect(drawn(insert, context(), 'hidden')).toEqual([]);
    expect(drawn(insert, context(), 'shown')).toEqual(['0/0', 'EIGEN/0']);
  });

  it('shows ACI 7 as white on a dark background and black on a light one', () => {
    const d = drawing();
    expect(new DrawContext(d.document, { glyphs }).rgbOf(Color.fromIndex(7))).toEqual([255, 255, 255]);
    expect(new DrawContext(d.document, { glyphs, background: 'light' }).rgbOf(Color.fromIndex(7))).toEqual([0, 0, 0]);
    expect(new DrawContext(d.document, { glyphs }).rgbOf(Color.fromRgb(1, 2, 3))).toEqual([1, 2, 3]);
  });

  it('keeps a true white apart from the colour 7: one step under it on the dark screen, white on a light one (annotation PRD D9)', () => {
    const d = drawing();
    expect(new DrawContext(d.document, { glyphs }).rgbOf(Color.fromRgb(255, 255, 255))).toEqual([254, 254, 254]);
    expect(new DrawContext(d.document, { glyphs, background: 'light' }).rgbOf(Color.fromRgb(255, 255, 255))).toEqual([255, 255, 255]);
  });
});

describe('curves', () => {
  it('mirrors an arc whose normal points down: a clockwise sweep from the mirrored start', () => {
    const d = drawing();
    const arc = add(d.model, new Arc(), d.layer0);
    arc.normal = new XYZ(0, 0, -1);
    arc.center = new XYZ(5, 0, 0);
    arc.radius = 1;
    arc.startAngle = 0;
    arc.endAngle = Math.PI / 2;
    const [a] = record(d, arc).arcs;
    expect(a.center[0]).toBeCloseTo(-5, 12);
    expect(a.start).toBeCloseTo(Math.PI, 12);
    expect(a.sweep).toBeCloseTo(-Math.PI / 2, 12);
  });

  it('draws a bulge as an arc from its vertex, clockwise when negative, and runs the distance on past it', () => {
    const d = drawing();
    const polyline = add(d.model, new LwPolyline(), d.layer0);
    // A clockwise half circle from (X, Y) to (X + 2, Y), then 3 m up.
    for (const [x, y, bulge] of [[X, Y, -1], [X + 2, Y, 0], [X + 2, Y + 3, 0]]) {
      const vertex = new LwPolylineVertex(new XY(x, y));
      vertex.bulge = bulge;
      polyline.vertices.push(vertex);
    }
    const sink = record(d, polyline);
    const [a] = sink.arcs;
    expect(a.center[0]).toBeCloseTo(X + 1, 9);
    expect(a.radius).toBeCloseTo(1, 12);
    expect(Math.cos(a.start)).toBeCloseTo(-1, 12);
    expect(a.sweep).toBeCloseTo(-Math.PI, 12);
    expect(sink.segments[0].dist).toBeCloseTo(Math.PI, 12);
  });

  it('boxes an arc by the quadrant points it passes', () => {
    const d = drawing();
    const arc = add(d.model, new Arc(), d.layer0);
    arc.center = new XYZ(X, Y, 0);
    arc.radius = 2;
    arc.startAngle = Math.PI / 4;
    arc.endAngle = (3 * Math.PI) / 4;
    const box = entityBounds(arc, new DrawContext(d.document, { glyphs }))!;
    expect(box[0]).toBeCloseTo(X - Math.SQRT2, 9);
    expect(box[2]).toBeCloseTo(X + Math.SQRT2, 9);
    expect(box[3]).toBeCloseTo(Y + 2, 9);
    expect(box[1]).toBeCloseTo(Y + Math.SQRT2, 9);
  });

  it('draws an ellipse by its axes', () => {
    const d = drawing();
    const ellipse = add(d.model, new Ellipse(), d.layer0);
    ellipse.center = new XYZ(X, Y, 0);
    ellipse.majorAxisEndPoint = new XYZ(0, 2, 0);
    ellipse.radiusRatio = 0.5;
    const box = entityBounds(ellipse, new DrawContext(d.document, { glyphs }))!;
    expect(box[0] - X).toBeCloseTo(-1, 2);
    expect(box[2] - X).toBeCloseTo(1, 2);
    expect(box[1] - Y).toBeCloseTo(-2, 9);
    expect(box[3] - Y).toBeCloseTo(2, 9);
  });

  it('evaluates a spline through its knots: through the control points at degree 1, clamped ends at degree 3', () => {
    const p = (x: number, y: number): XYZ => new XYZ(x, y, 0);
    const linear = splinePoints({ degree: 1, knots: [0, 0, 1, 2, 2], controlPoints: [p(0, 0), p(1, 1), p(2, 0)], weights: [], fitPoints: [] });
    expect(linear).toContainEqual([1, 1]);
    expect(linear[0]).toEqual([0, 0]);
    expect(linear[linear.length - 1]).toEqual([2, 0]);
    const cubic = splinePoints({ degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], controlPoints: [p(0, 0), p(1, 2), p(3, 2), p(4, 0)], weights: [], fitPoints: [] });
    expect(cubic[0]).toEqual([0, 0]);
    expect(cubic[cubic.length - 1][0]).toBeCloseTo(4, 12);
    // The middle of a symmetric Bézier: 3/4 of the control polygon's height.
    expect(cubic[cubic.length >> 1][1]).toBeCloseTo(1.5, 12);
    // A spline without control points falls back on its fit points.
    expect(splinePoints({ degree: 3, knots: [], controlPoints: [], weights: [], fitPoints: [p(5, 6)] })).toEqual([[5, 6]]);
  });

  it('draws a spline entity as chords', () => {
    const d = drawing();
    const spline = add(d.model, new Spline(), d.layer0);
    spline.degree = 1;
    spline.knots = [0, 0, 1, 1];
    spline.controlPoints = [new XYZ(X, Y, 0), new XYZ(X + 1, Y, 0)];
    const sink = record(d, spline);
    expect(sink.segments.length).toBeGreaterThan(1);
    expect(sink.segments[sink.segments.length - 1].b[0]).toBeCloseTo(X + 1, 9);
  });
});

describe('text', () => {
  const text = (d: Drawing, h: number, v: number): TextEntity => {
    const t = add(d.model, new TextEntity(), d.layer0);
    t.value = 'AB';
    t.height = 2;
    t.insertPoint = new XYZ(X, Y, 0);
    t.alignmentPoint = new XYZ(X + 10, Y, 0);
    t.horizontalAlignment = h;
    t.verticalAlignment = v;
    return t;
  };
  const origins = (sink: Recorder): number[][] => sink.glyphs.map((g) => [g.at[0] - X, g.at[1] - Y]);

  it('aligns left on the insertion point, and centre, right and middle on the alignment point', () => {
    const d = drawing();
    const H = TextHorizontalAlignment;
    const V = TextVerticalAlignmentType;
    expect(origins(record(d, text(d, H.Left, V.Baseline)))).toEqual([[0, 0], [1, 0]]);
    expect(origins(record(d, text(d, H.Center, V.Baseline)))).toEqual([[9, 0], [10, 0]]);
    expect(origins(record(d, text(d, H.Right, V.Baseline)))).toEqual([[8, 0], [9, 0]]);
    expect(origins(record(d, text(d, H.Middle, V.Baseline)))).toEqual([[9, -1], [10, -1]]);
    expect(origins(record(d, text(d, H.Left, V.Top)))).toEqual([[10, -2], [11, -2]]);
  });

  it('fits aligned text between its points by its height, and fit text by its width', () => {
    const d = drawing();
    const aligned = text(d, TextHorizontalAlignment.Aligned, TextVerticalAlignmentType.Baseline);
    aligned.alignmentPoint = new XYZ(X + 4, Y, 0);
    const a = record(d, aligned).glyphs;
    expect(a.map((g) => g.height)).toEqual([4, 4]);
    expect(a[1].at[0] - X).toBeCloseTo(2, 9);
    const fit = text(d, TextHorizontalAlignment.Fit, TextVerticalAlignmentType.Baseline);
    fit.alignmentPoint = new XYZ(X + 4, Y, 0);
    const f = record(d, fit).glyphs;
    expect(f.map((g) => [g.height, g.width])).toEqual([[2, 2], [2, 2]]);
    expect(f[1].at[0] - X).toBeCloseTo(2, 9);
  });

  it('writes the %% codes as their signs', () => {
    expect(plainText('%%c10 %%d %%p0.5 100%%%')).toBe('Ø10 ° ±0.5 100%');
  });

  it('reads multiline text without its formatting, and stacks lines from the attachment point', () => {
    expect(mtextLines('{\\fArial|b1;Hello}\\PWorld \\S1/2;')).toEqual(['Hello', 'World 1/2']);
    // An escaped backslash or brace is text: what follows the backslash is no code.
    expect(mtextLines('C:\\\\Temp; \\{x\\}\\Pend')).toEqual(['C:\\Temp; {x}', 'end']);
    const d = drawing();
    const m = add(d.model, new MText(), d.layer0);
    m.value = 'A\\PBC';
    m.height = 1;
    m.insertPoint = new XYZ(X, Y, 0);
    m.alignmentPoint = new XYZ(1, 0, 0);
    const top = origins(record(d, m));
    expect(top[0][0]).toBeCloseTo(0, 9);
    expect(top[0][1]).toBeCloseTo(-1, 9);
    expect(top[1][1]).toBeCloseTo(-1 - 5 / 3, 9);
    m.attachmentPoint = 5;
    const middle = origins(record(d, m));
    expect(middle[0][0]).toBeCloseTo(-0.25, 9);
    expect(middle[0][1]).toBeCloseTo(4 / 3 - 1, 9);
  });
});

describe('fills', () => {
  it('follows a clockwise arc edge of a hatch the right way round', () => {
    const d = drawing();
    const hatch = add(d.model, new Hatch(), d.layer0);
    hatch.isSolid = true;
    const path = new HatchBoundaryPath();
    const arc = new HatchArcEdge();
    arc.radius = 1;
    arc.startAngle = 0;
    arc.endAngle = Math.PI;
    arc.counterClockWise = false;
    const back = new HatchLineEdge();
    back.start = new XY(-1, 0);
    back.end = new XY(1, 0);
    path.edges.push(arc, back);
    hatch.paths.push(path);
    const [fill] = record(d, hatch).fills;
    const ys = fill.loops[0].filter((_, i) => i % 2 === 1);
    expect(Math.min(...ys)).toBeCloseTo(-1, 2);
    expect(Math.max(...ys)).toBeCloseTo(0, 9);
    expect(polygonArea(fill.loops[0])).toBeCloseTo(Math.PI / 2, 2);
    expect(fill.pattern).toBeNull();
  });

  it('makes the largest loop the boundary and turns polyline-edge bulges into chords', () => {
    const d = drawing();
    const hatch = add(d.model, new Hatch(), d.layer0);
    const circle = new HatchPolylineEdge();
    circle.isClosed = true;
    circle.vertices = [new XYZ(0, 0, 1), new XYZ(2, 0, 1)];
    const square = new HatchPolylineEdge();
    square.isClosed = true;
    square.vertices = [new XYZ(-5, -5, 0), new XYZ(5, -5, 0), new XYZ(5, 5, 0), new XYZ(-5, 5, 0)];
    for (const edge of [circle, square]) {
      const path = new HatchBoundaryPath();
      path.edges.push(edge);
      hatch.paths.push(path);
    }
    const [fill] = record(d, hatch).fills;
    expect(polygonArea(fill.loops[0])).toBeCloseTo(100, 9);
    expect(polygonArea(fill.loops[1])).toBeCloseTo(Math.PI, 2);
    // No pattern lines of its own: the default spacing at 45°.
    expect(fill.pattern).toEqual({ angle: Math.PI / 4, spacing: 0.125 });
  });

  it('fills a SOLID through its corners 1, 2, 4, 3', () => {
    const d = drawing();
    const solid = add(d.model, new Solid(), d.layer0);
    solid.firstCorner = new XYZ(0, 0, 0);
    solid.secondCorner = new XYZ(1, 0, 0);
    solid.thirdCorner = new XYZ(0, 1, 0);
    solid.fourthCorner = new XYZ(1, 1, 0);
    expect(polygonArea(record(d, solid).fills[0].loops[0])).toBeCloseTo(1, 12);
  });

  it('fills a wipeout with the background', () => {
    const d = drawing();
    const wipeout = add(d.model, new Wipeout(), d.layer0);
    wipeout.size = new XY(1, 1);
    const [fill] = record(d, wipeout).fills;
    expect([...fill.style.rgb]).toEqual([0, 0, 0]);
  });
});

describe('viewports', () => {
  it('frames a view, and not the paper’s own viewport, which is the sheet itself (annotation PRD D34)', () => {
    const d = drawing();
    const paper = block(d, '*Paper_Space');
    paper.layoutHandle = 0x30;
    // A new sheet in landscape: its own viewport as high as the paper stood upright, then a view beside the title block.
    const own = add(paper, new Viewport(), d.layer0);
    own.center = new XYZ(148.5, 210, 0);
    own.width = 297;
    own.height = 420;
    const view = add(paper, new Viewport(), d.layer0);
    view.center = new XYZ(160, 138.5, 0);
    view.width = 320;
    view.height = 277;
    expect(record(d, own).segments).toHaveLength(0);
    expect(entityBounds(own, new DrawContext(d.document, { glyphs }))).toBeNull();
    expect(record(d, view).segments).toHaveLength(4);
    expect(entityBounds(view, new DrawContext(d.document, { glyphs }))).toEqual([0, 0, 320, 277]);
  });
});

describe('annotations', () => {
  it('draws a dimension’s block', () => {
    const d = drawing();
    const b = block(d, '*D1');
    add(b, line(0, 0, 3, 0), d.layer0);
    const dimension = add(d.model, new DimensionLinear(), d.layer0);
    dimension.block = b;
    expect(record(d, dimension).segments).toHaveLength(1);
  });

  it('draws a leader’s path and its arrowhead at the first vertex', () => {
    const d = drawing();
    const leader = add(d.model, new Leader(), d.layer0);
    leader.vertices = [new XYZ(0, 0, 0), new XYZ(10, 0, 0)];
    leader.arrowHeadEnabled = true;
    const sink = record(d, leader);
    expect(sink.segments).toHaveLength(1);
    expect(sink.fills[0].loops[0].slice(0, 2)).toEqual([0, 0]);
  });
});

function squareHatch(d: Drawing, size = 10): Hatch {
  const hatch = add(d.model, new Hatch(), d.layer0);
  const edge = new HatchPolylineEdge();
  edge.isClosed = true;
  edge.vertices = [new XYZ(0, 0, 0), new XYZ(size, 0, 0), new XYZ(size, size, 0), new XYZ(0, size, 0)];
  const path = new HatchBoundaryPath();
  path.edges.push(edge);
  hatch.paths.push(path);
  return hatch;
}

function family(angle: number, offset: [number, number], dashes: number[] = [], base: [number, number] = [0, 0]): HatchPatternLine {
  const f = new HatchPatternLine();
  f.angle = angle;
  f.basePoint = new XY(base[0], base[1]);
  f.offset = new XY(offset[0], offset[1]);
  f.dashLengths = dashes;
  return f;
}

describe('hatch pattern families (styles PRD F2, D31, D34)', () => {
  it('draws every family, not only the first', () => {
    const d = drawing();
    const hatch = squareHatch(d);
    hatch.pattern.lines.push(family(0, [0, 2]), family(Math.PI / 2, [-3, 0]));
    const { fills } = record(d, hatch);
    expect(fills.map((f) => f.pattern)).toEqual([{ angle: 0, spacing: 2 }, { angle: Math.PI / 2, spacing: 3 }]);
  });

  it('draws a background colour behind the pattern: an opaque solid first', () => {
    const d = drawing();
    const hatch = squareHatch(d);
    hatch.pattern.lines.push(family(0, [0, 2]));
    writeKeyValues(hatch, STYLE_APP, { background: 1 });
    const { fills } = record(d, hatch);
    expect(fills).toHaveLength(2);
    expect(fills[0].pattern).toBeNull();
    expect(fills[0].alpha).toBe(1);
    expect(fills[0].style.rgb).toEqual([255, 0, 0]);
    expect(fills[1].pattern).not.toBeNull();
  });

  it('draws a solid with transparency (shading, D36) at the opacity left; a plain solid is the default wash', () => {
    const d = drawing();
    const shaded = squareHatch(d);
    shaded.isSolid = true;
    shaded.transparency = Transparency.of(75);
    const plain = squareHatch(d);
    plain.isSolid = true;
    expect(record(d, shaded).fills[0].alpha).toBeCloseTo(0.25, 12);
    expect(record(d, plain).fills[0].alpha).toBeUndefined();
  });

  it('draws no fill for a fill of None: a non-solid hatch with no families and fill=none', () => {
    const d = drawing();
    const hatch = squareHatch(d);
    writeKeyValues(hatch, STYLE_APP, { fill: 'none' });
    expect(record(d, hatch).fills).toHaveLength(0);
    // Without the marker a pattern with no lines of its own still draws the default.
    const other = squareHatch(d);
    expect(record(d, other).fills).toHaveLength(1);
  });

  it('gives a print-size hatch its spacing in millimetres and its display mode', () => {
    const d = drawing();
    const hatch = squareHatch(d);
    hatch.pattern.lines.push(family(0, [0, 1]));
    writeKeyValues(hatch, STYLE_APP, { size: 'print', printScale: 500, display: 'fixed' });
    // 1 m at 1:500 is 2 mm on paper.
    expect(record(d, hatch).fills[0].pattern).toEqual({ angle: 0, spacing: 1, mm: 2, display: 'fixed' });
    const printed = squareHatch(d);
    printed.pattern.lines.push(family(0, [0, 1]));
    writeKeyValues(printed, STYLE_APP, { size: 'print', printScale: 250 });
    expect(record(d, printed).fills[0].pattern).toEqual({ angle: 0, spacing: 1, mm: 4, display: 'printed' });
  });

  it('draws a family with dashes as its dashes, and the others as fills', () => {
    const d = drawing();
    const hatch = squareHatch(d);
    hatch.pattern.lines.push(family(0, [0, 2], [1, -1], [0, 1]), family(Math.PI / 2, [-5, 0]));
    const sink = record(d, hatch);
    expect(sink.fills).toHaveLength(1);
    expect(sink.fills[0].pattern!.angle).toBeCloseTo(Math.PI / 2, 12);
    expect(sink.segments).toHaveLength(25);
    expect(sink.segments.every((s) => s.style.linetype === 0)).toBe(true);
  });
});

describe('linetype records (styles PRD D4, D22)', () => {
  it('reads a print-size record’s size, scale and display mode from its STYLE_APP into the table', () => {
    const d = drawing();
    const lt = new LineType('PRINT');
    for (const length of [3, -0.75]) {
      const segment = new LineTypeSegment();
      segment.length = length;
      lt.segments.push(segment);
    }
    writeKeyValues(lt, STYLE_APP, { size: 'print', printScale: 250, display: 'fixed' });
    d.document.lineTypes.add(lt);
    const context = new DrawContext(d.document, { glyphs });
    const at = context.linetypes.index('PRINT') * 16;
    expect(context.linetypes.data[at + 2]).toBe(2);
    expect(context.linetypes.data[at + 4]).toBeCloseTo(12, 6);
  });
});

describe('complex linetypes (styles PRD D32)', () => {
  function fence(d: Drawing, elements = [1, -1]): LineType {
    const lt = new LineType('FENCE');
    for (const length of elements) {
      const segment = new LineTypeSegment();
      segment.length = length;
      lt.segments.push(segment);
    }
    writeKeyValues(lt, STYLE_APP, { shape: 'FENCE$LT' });
    d.document.lineTypes.add(lt);
    add(block(d, 'FENCE$LT'), line(0, 0, 0, 0.5), d.layer0);
    return lt;
  }

  it('draws its block once per period along a line, and the line itself with its dashes as usual', () => {
    const d = drawing();
    const l = add(d.model, line(0, 0, 4, 0), d.layer0);
    l.lineType = fence(d);
    const sink = record(d, l);
    const own = sink.segments.filter((s) => s.style.linetype > 0);
    const shapes = sink.segments.filter((s) => s.style.linetype === 0);
    expect(own).toHaveLength(1);
    expect(shapes.map((s) => [s.a[0], s.a[1], s.b[0], s.b[1]])).toEqual([[0, 0, 0, 0.5], [2, 0, 2, 0.5]]);
  });

  it('turns the shape with the path', () => {
    const d = drawing();
    const l = add(d.model, line(0, 0, 0, 3), d.layer0);
    l.lineType = fence(d);
    const shapes = record(d, l).segments.filter((s) => s.style.linetype === 0);
    expect(shapes).toHaveLength(2);
    expect(shapes[0].b[0]).toBeCloseTo(-0.5, 12);
    expect(shapes[0].b[1]).toBeCloseTo(0, 12);
    expect(shapes[1].a[1]).toBeCloseTo(2, 12);
  });

  it('keeps the period across the vertices of a polyline', () => {
    const d = drawing();
    const p = add(d.model, new LwPolyline(), d.layer0);
    p.vertices = [new LwPolylineVertex(new XY(0, 0)), new LwPolylineVertex(new XY(1.5, 0)), new LwPolylineVertex(new XY(1.5, 3))];
    p.lineType = fence(d);
    const shapes = record(d, p).segments.filter((s) => s.style.linetype === 0);
    // The path is at 0, 2 (0.5 up the second leg) and 4 (2.5 up it); the shape stands 0.5 to the left of the path there.
    expect(shapes.map((s) => [s.a[0], s.a[1]])).toEqual([[0, 0], [1.5, 0.5], [1.5, 2.5]]);
  });

  it('draws it along an arc', () => {
    const d = drawing();
    const arcEntity = add(d.model, new Arc(), d.layer0);
    arcEntity.radius = 2;
    arcEntity.startAngle = 0;
    arcEntity.endAngle = Math.PI / 2;
    arcEntity.lineType = fence(d, [0.5, -0.5]);
    const shapes = record(d, arcEntity).segments.filter((s) => s.style.linetype === 0);
    // The arc is π long: shapes at 0, 1, 2, 3.
    expect(shapes).toHaveLength(4);
    expect(shapes[0].a[0]).toBeCloseTo(2, 9);
    expect(shapes[0].a[1]).toBeCloseTo(0, 9);
  });
});

describe('snap and hotspot points (styles PRD D23)', () => {
  it('never draws a POINT with role snap or hotspot inside a block, and draws it at the top level', () => {
    const d = drawing();
    const b = block(d, 'SYMBOL');
    for (const role of ['snap', 'hotspot']) {
      const point = add(b, new Point(), d.layer0);
      writeKeyValues(point, STYLE_APP, { role });
    }
    add(b, new Point(), d.layer0);
    const insert = add(d.model, new Insert(), d.layer0);
    insert.block = b;
    expect(record(d, insert).points).toHaveLength(1);
    const top = add(d.model, new Point(), d.layer0);
    writeKeyValues(top, STYLE_APP, { role: 'snap' });
    expect(record(d, top).points).toHaveLength(1);
  });
});
