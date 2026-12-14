import {
  BackgroundFillFlags, BlockRecord, blockModelSpaceName, CadDocument, Color, Hatch, HatchBoundaryPath, HatchLineEdge, ImageDefinition, Insert, Layer,
  LineWeightType, Line, MLine, MLineStyle, MLineSegment, MLineStyleElement, MLineVertex, MText, PdfUnderlay, PdfUnderlayDefinition, RasterImage, TextEntity,
  TextMirrorFlag, TextStyle, XY, XYZ, type Entity,
} from '@mintplayer/mercator-cad';
import type { Font, GlyphShape, LineTextInput, PlacedGlyph, RichTextInput, TextEngine, TextLayout } from '@mintplayer/mercator-text';
import { describe, expect, it } from 'vitest';
import { DrawContext, drawEntity, outlineFills, type DrawSink, type DrawStyle, type FillPattern, type GlyphRef, type Matrix, type TextMode, type Vec2 } from './draw';
import { FixedTextEngine } from './text';

function makeFont(id: string, kind: 'outline' | 'stroke', shape: GlyphShape | null = null): Font {
  return { id, kind, name: id, oblique: 0, lineSpacing: 5 / 3, has: () => true, advance: () => 0.5, shape: () => shape };
}
const arial = makeFont('arial', 'outline');

interface Seen {
  segments: { a: Vec2; b: Vec2; style: DrawStyle }[];
  glyphs: { matrix: Matrix; glyph: GlyphRef; style: DrawStyle }[];
  fills: { loops: number[][]; style: DrawStyle; pattern: FillPattern | null; alpha?: number }[];
  events: string[];
  images: { matrix: Matrix; clip: number[] | null }[];
  underlays: { matrix: Matrix; clip: number[] | null }[];
}

function sinkOf(extra: Partial<DrawSink> = {}): { sink: DrawSink; seen: Seen } {
  const seen: Seen = { segments: [], glyphs: [], fills: [], events: [], images: [], underlays: [] };
  const sink: DrawSink = {
    segment: (a, b, _d, style) => {
      seen.segments.push({ a, b, style });
      seen.events.push('segment');
    },
    arc: () => undefined,
    point: () => undefined,
    glyph: (matrix, glyph, style) => {
      seen.glyphs.push({ matrix, glyph, style });
      seen.events.push('glyph');
    },
    fill: (loops, style, pattern, alpha) => {
      seen.fills.push({ loops, style, pattern, alpha });
      seen.events.push('fill');
    },
    ...extra,
  };
  return { sink, seen };
}

function drawing(): { document: CadDocument; layer0: Layer; model: BlockRecord } {
  const document = new CadDocument();
  const layer0 = new Layer('0');
  document.layers.add(layer0);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  return { document, layer0, model };
}

function add<T extends Entity>(d: ReturnType<typeof drawing>, entity: T): T {
  entity.layer = d.layer0;
  entity.owner = d.model;
  d.model.entities.push(entity);
  return entity;
}

/** An engine that lays out one glyph 'A' as it is told, and remembers what it was asked. */
function engineOf(glyph: Partial<PlacedGlyph> = {}, layout: Partial<TextLayout> = {}): TextEngine & { lines: LineTextInput[]; riches: RichTextInput[] } {
  const placed: PlacedGlyph = { char: 'A', font: arial, x: 1, y: 0.5, height: 2, width: 1, oblique: 0, advance: 1, color: undefined, ...glyph };
  const result: TextLayout = { glyphs: [placed], rules: [], box: [0, 0, 1, 2], width: 1, height: 2, lines: 1, ...layout };
  const engine = {
    lines: [] as LineTextInput[],
    riches: [] as RichTextInput[],
    line(input: LineTextInput): TextLayout {
      engine.lines.push(input);
      return result;
    },
    rich(input: RichTextInput): TextLayout {
      engine.riches.push(input);
      return result;
    },
  };
  return engine;
}

function text(d: ReturnType<typeof drawing>, value = 'A'): TextEntity {
  const t = add(d, new TextEntity());
  t.value = value;
  t.height = 2;
  t.insertPoint = new XYZ(10, 20, 0);
  return t;
}

describe('text through the engine', () => {
  it('gives a glyph a matrix of glyph space: height, width, lean, pen position and the anchor', () => {
    const d = drawing();
    const t = text(d);
    t.rotation = Math.PI / 2;
    const engine = engineOf({ width: 0.5, oblique: Math.PI / 4 });
    const { sink, seen } = sinkOf();
    drawEntity(t, sink, new DrawContext(d.document, { text: engine }));
    const [m] = seen.glyphs[0].matrix.map((v) => v);
    expect(m).toBeDefined();
    const [a, b, c, dd, e, f] = seen.glyphs[0].matrix;
    // Turned a quarter: glyph x (1 wide) runs up, and the lean puts glyph y (2, 2) at (-2, 2); the pen (1, 0.5) is (-0.5, 1) turned, from (10, 20).
    expect(a).toBeCloseTo(0, 12);
    expect(b).toBeCloseTo(1, 12);
    // The lean: tan 45 = 1 times the height of 2 gives glyph y a share along x, then the turn.
    expect(c).toBeCloseTo(-2, 12);
    expect(dd).toBeCloseTo(2, 12);
    expect(e).toBeCloseTo(10 - 0.5, 12);
    expect(f).toBeCloseTo(21, 12);
    expect(seen.glyphs[0].glyph.char).toBe('A');
  });

  it('asks for the style record: font, width factor, lean, and the entity\'s mirror flags', () => {
    const d = drawing();
    const style = new TextStyle('txt');
    style.filename = 'txt.shx';
    style.bigFontFilename = 'big.shx';
    style.width = 0.8;
    style.obliqueAngle = 0.2;
    const t = text(d);
    t.style = style;
    t.mirror = TextMirrorFlag.Backward;
    t.obliqueAngle = 0.1;
    const engine = engineOf();
    drawEntity(t, sinkOf().sink, new DrawContext(d.document, { text: engine }));
    expect(engine.lines[0].style).toEqual({ font: { name: 'txt.shx', bigFont: 'big.shx' }, width: 0.8, oblique: 0.2, backward: true, upsideDown: false });
    expect(engine.lines[0].oblique).toBe(0.1);
    expect(engine.lines[0].height).toBe(2);
  });

  it('mirrors the glyph of a backward and an upside-down text, about the pen position and the baseline', () => {
    const d = drawing();
    const { sink, seen } = sinkOf();
    drawEntity(text(d), sink, new DrawContext(d.document, { text: engineOf({ backward: true, upsideDown: true }) }));
    const [a, , , dd] = seen.glyphs[0].matrix;
    expect(a).toBe(-2);
    expect(dd).toBe(-2);
  });

  it('carries the INSERT\'s transform into the glyph matrix', () => {
    const d = drawing();
    const block = new BlockRecord('B');
    d.document.blockRecords.add(block);
    const t = new TextEntity();
    t.value = 'A';
    t.height = 1;
    t.layer = d.layer0;
    block.entities.push(t);
    const insert = add(d, new Insert());
    insert.block = block;
    insert.xScale = 3;
    insert.yScale = 3;
    insert.insertPoint = new XYZ(5, 5, 0);
    const { sink, seen } = sinkOf();
    drawEntity(insert, sink, new DrawContext(d.document, { text: engineOf({ x: 0, y: 0, height: 1 }) }));
    expect(seen.glyphs[0].matrix).toEqual([3, 0, 0, 3, 5, 5]);
  });

  it('draws text with its height divided by the view\'s correction around its anchor, and weights too (D22)', () => {
    const d = drawing();
    const t = text(d);
    const line = add(d, new Line());
    line.startPoint = new XYZ(0, 0, 0);
    line.endPoint = new XYZ(1, 0, 0);
    line.lineWeight = 50 as LineWeightType;
    const { sink, seen } = sinkOf();
    const context = new DrawContext(d.document, { text: engineOf({ x: 4, y: 0 }), correction: 2 });
    drawEntity(t, sink, context);
    drawEntity(line, sink, context);
    const [a, , , dd, e] = seen.glyphs[0].matrix;
    expect(a).toBe(1);
    expect(dd).toBe(1);
    // The pen position 4 text units from the anchor comes to 2.
    expect(e).toBe(12);
    expect(seen.segments[0].style.weight).toBeCloseTo(0.25, 12);
  });
});

describe('formatted text', () => {
  it('colours runs, draws rules and writes the plain content between text(true) and text(false)', () => {
    const d = drawing();
    const m = add(d, new MText());
    m.value = '{\\C1;Red}\\Pplain';
    m.height = 2;
    m.insertPoint = new XYZ(0, 0, 0);
    const engine = engineOf({ color: { index: 1 } }, { rules: [{ x1: 0, y1: -0.2, x2: 1, y2: -0.2, color: { rgb: 0x00ff00 } }] });
    const { sink, seen } = sinkOf({ text: (begin, content) => void seen2.events.push(begin ? `begin:${content}` : 'end') });
    const seen2 = seen;
    drawEntity(m, sink, new DrawContext(d.document, { text: engine }));
    expect(seen.events).toEqual(['begin:Red\nplain', 'glyph', 'segment', 'end']);
    expect(seen.glyphs[0].style.rgb).toEqual([255, 0, 0]);
    expect(seen.glyphs[0].style.byLayer).toBe(false);
    expect(seen.segments[0].style.rgb).toEqual([0, 255, 0]);
  });

  it('hands the engine the columns, the spacing and the box width', () => {
    const d = drawing();
    const m = add(d, new MText());
    m.value = 'A';
    m.height = 2;
    m.rectangleWidth = 30;
    m.attachmentPoint = 5;
    m.lineSpacing = 1.5;
    m.columnData.columnType = 1;
    m.columnData.width = 12;
    m.columnData.gutter = 2;
    m.columnData.heights.push(40, 40);
    const engine = engineOf();
    drawEntity(m, sinkOf().sink, new DrawContext(d.document, { text: engine }));
    expect(engine.riches[0]).toMatchObject({ boxWidth: 30, attachment: 5, lineSpacing: 1.5, columns: { count: 2, width: 12, gutter: 2, heights: [40, 40] } });
  });

  it('draws the background mask before the glyphs, and the frame after it', () => {
    const d = drawing();
    const m = add(d, new MText());
    m.value = 'A';
    m.height = 2;
    m.backgroundFillFlags = BackgroundFillFlags.UseBackgroundFillColor | BackgroundFillFlags.TextFrame;
    m.backgroundColor = Color.fromIndex(3);
    m.backgroundScale = 1.5;
    const { sink, seen } = sinkOf();
    drawEntity(m, sink, new DrawContext(d.document, { text: engineOf({}, { box: [0, 0, 10, 2] }) }));
    expect(seen.events.slice(0, 2)).toEqual(['fill', 'segment']);
    expect(seen.events[seen.events.length - 1]).toBe('glyph');
    // 1.5 adds a quarter of a height (0.5) on every side.
    expect(seen.fills[0].loops[0].slice(0, 2)).toEqual([-0.5, -0.5]);
    expect(seen.fills[0].style.rgb).toEqual([0, 255, 0]);
    expect(seen.segments).toHaveLength(4);
  });

  it('works with the fixed engine: glyphs only, in order', () => {
    const d = drawing();
    const m = add(d, new MText());
    m.value = 'AB\\PC';
    m.height = 1;
    const { sink, seen } = sinkOf();
    drawEntity(m, sink, new DrawContext(d.document, { text: new FixedTextEngine(arial) }));
    expect(seen.glyphs.map((g) => g.glyph.char)).toEqual(['A', 'B', 'C']);
  });
});

describe('how a sink wants text', () => {
  const stroke: GlyphShape = { kind: 'stroke', commands: [['M', 0, 0], ['L', 0.5, 1], ['L', 1, 0]] };
  const withHole: GlyphShape = {
    kind: 'outline',
    commands: [['M', 0, 0], ['L', 0, 1], ['L', 1, 1], ['L', 1, 0], ['Z'], ['M', 0.25, 0.25], ['L', 0.75, 0.25], ['L', 0.75, 0.75], ['L', 0.25, 0.75], ['Z']],
  };

  function run(mode: TextMode, font: Font): Seen {
    const d = drawing();
    const { sink, seen } = sinkOf({ textMode: mode });
    drawEntity(text(d), sink, new DrawContext(d.document, { text: engineOf({ font, x: 0, y: 0, height: 2 }) }));
    return seen;
  }

  it('sends a stroke font\'s glyph as segments that share their end points, with the line style', () => {
    const seen = run('strokes', makeFont('newstroke', 'stroke', stroke));
    expect(seen.glyphs).toHaveLength(0);
    expect(seen.segments).toHaveLength(2);
    expect(seen.segments[0].b).toEqual(seen.segments[1].a);
    expect(seen.segments[0].a).toEqual([10, 20]);
    expect(seen.segments[0].b).toEqual([11, 22]);
  });

  it('keeps an outline font\'s glyph as a glyph in strokes mode, and fills its contours in outlines mode', () => {
    expect(run('strokes', makeFont('f', 'outline', withHole)).glyphs).toHaveLength(1);
    const seen = run('outlines', makeFont('f', 'outline', withHole));
    expect(seen.glyphs).toHaveLength(0);
    expect(seen.fills).toHaveLength(1);
    // The counter is a hole of the one fill: its loops are the boundary and the hole.
    expect(seen.fills[0].loops).toHaveLength(2);
  });

  it('groups contours that turn the same way as fills and the opposite way as their holes', () => {
    const square = (x: number, s: number, ccw: boolean): [number, number][] => {
      const p: [number, number][] = [[x, 0], [x + s, 0], [x + s, s], [x, s]];
      return ccw ? p : p.reverse();
    };
    const fills = outlineFills([square(0, 4, true), square(1, 1, false), square(10, 2, true)]);
    expect(fills.map((f) => f.length)).toEqual([2, 1]);
  });
});

describe('hatch lines', () => {
  function hatch(d: ReturnType<typeof drawing>): Hatch {
    const h = add(d, new Hatch());
    const path = new HatchBoundaryPath();
    for (const [x0, y0, x1, y1] of [[0, 0, 4, 0], [4, 0, 4, 4], [4, 4, 0, 4], [0, 4, 0, 0]]) {
      const edge = new HatchLineEdge();
      edge.start = new XY(x0, y0);
      edge.end = new XY(x1, y1);
      path.edges.push(edge);
    }
    h.paths.push(path);
    return h;
  }

  it('gives a sink that asks for lines the pattern\'s clipped lines, and no fill', () => {
    const d = drawing();
    const h = hatch(d);
    const { sink, seen } = sinkOf({ hatchLines: true });
    drawEntity(h, sink, new DrawContext(d.document, { hatchSpacing: 1 }));
    expect(seen.fills).toHaveLength(0);
    // At 45 degrees and a spacing of 1: the square spans -2.83 to 2.83 along the normal, so the lines at -2 to 2 cut it.
    expect(seen.segments).toHaveLength(5);
    for (const s of seen.segments) {
      expect(s.a[0]).toBeGreaterThanOrEqual(-1e-9);
      expect(s.b[0]).toBeLessThanOrEqual(4 + 1e-9);
      expect(Math.abs(Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]))).toBeCloseTo(Math.PI / 4, 9);
    }
  });

  it('keeps the fill for a sink that did not ask', () => {
    const d = drawing();
    const { sink, seen } = sinkOf();
    drawEntity(hatch(d), sink, new DrawContext(d.document));
    expect(seen.fills).toHaveLength(1);
    expect(seen.segments).toHaveLength(0);
  });
});

describe('images and underlays', () => {
  function image(d: ReturnType<typeof drawing>, clip: boolean): RasterImage {
    const i = add(d, new RasterImage());
    const definition = new ImageDefinition();
    definition.fileName = 'plan.png';
    i.definition = definition;
    i.insertPoint = new XYZ(100, 200, 0);
    i.uVector = new XYZ(0.5, 0, 0);
    i.vVector = new XYZ(0, 0.5, 0);
    i.size = new XY(40, 20);
    if (clip) {
      i.clippingState = true;
      i.clipBoundaryVertices.push(new XY(-0.5, -0.5), new XY(19.5, -0.5), new XY(19.5, 9.5));
    }
    return i;
  }

  it('gives the unit square\'s matrix: (1, 1) is the picture\'s upper right corner', () => {
    const d = drawing();
    const { sink, seen } = sinkOf({ image: (matrix, _e, clip) => void seen.images.push({ matrix, clip }) });
    drawEntity(image(d, false), sink, new DrawContext(d.document));
    const [a, b, c, dd, e, f] = seen.images[0].matrix;
    expect([a, b, c, dd, e, f]).toEqual([20, 0, 0, 10, 100, 200]);
    expect(seen.images[0].clip).toBeNull();
    // The frame is drawn as well, by default.
    expect(seen.segments).toHaveLength(4);
  });

  it('gives a clip boundary as world points, and leaves the frame out when frames are off', () => {
    const d = drawing();
    const { sink, seen } = sinkOf({ image: (matrix, _e, clip) => void seen.images.push({ matrix, clip }) });
    drawEntity(image(d, true), sink, new DrawContext(d.document, { frames: false }));
    expect(seen.images[0].clip).toHaveLength(6);
    expect(seen.segments).toHaveLength(0);
  });

  it('gives a sink without image() the frame alone', () => {
    const d = drawing();
    const { sink, seen } = sinkOf();
    drawEntity(image(d, false), sink, new DrawContext(d.document));
    expect(seen.segments).toHaveLength(4);
  });

  it('puts an underlay\'s page through its insertion point, rotation and scale', () => {
    const d = drawing();
    const u = add(d, new PdfUnderlay());
    u.definition = new PdfUnderlayDefinition();
    u.insertPoint = new XYZ(10, 20, 0);
    u.rotation = Math.PI / 2;
    u.xScale = 0.5;
    u.yScale = 0.5;
    u.clipBoundaryVertices.push(new XY(0, 0), new XY(100, 200));
    const { sink, seen } = sinkOf({ underlay: (matrix, _e, clip) => void seen.underlays.push({ matrix, clip }) });
    drawEntity(u, sink, new DrawContext(d.document));
    const [a, b, c, dd, e, f] = seen.underlays[0].matrix;
    expect([a, b, c, dd, e, f].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([0, 0.5, -0.5, 0, 10, 20]);
    // A two-point clip is a rectangle of page units.
    expect(seen.underlays[0].clip).toHaveLength(8);
    expect(seen.underlays[0].clip!.slice(0, 2).map(Math.round)).toEqual([10, 20]);
  });
});

describe('MLINE', () => {
  function mline(d: ReturnType<typeof drawing>, offsets: number[]): MLine {
    const style = new MLineStyle();
    for (const offset of offsets) {
      const element = new MLineStyleElement();
      element.offset = offset;
      style.elements.push(element);
    }
    const m = add(d, new MLine());
    m.style = style;
    for (const x of [0, 10]) {
      const v = new MLineVertex();
      v.position = new XYZ(x, 0, 0);
      v.direction = new XYZ(1, 0, 0);
      v.miter = new XYZ(0, 1, 0);
      m.vertices.push(v);
    }
    return m;
  }

  it('draws one line per element at its offset, the justification line on the reference', () => {
    const d = drawing();
    const m = mline(d, [0.5, -0.5]);
    const { sink, seen } = sinkOf();
    drawEntity(m, sink, new DrawContext(d.document));
    // Top: the highest offset (0.5) lies on the reference line, the other 1 below it.
    expect(seen.segments.map((s) => s.a[1])).toEqual([0, -1]);
  });

  it('scales the offsets and takes the zero line for a zero justification', () => {
    const d = drawing();
    const m = mline(d, [1, -1]);
    m.scaleFactor = 2;
    m.justification = 1;
    const { sink, seen } = sinkOf();
    drawEntity(m, sink, new DrawContext(d.document));
    expect(seen.segments.map((s) => s.a[1])).toEqual([2, -2]);
  });

  // A bend of 36.87 degrees: (0,0) to (10,0) to (16,8). The parallels at 1 meet at (9.5, 1), where the horizontal line y = 1 meets
  // the diagonal's parallel at 1 (through (10,0) + (-0.8, 0.6) in the direction (0.6, 0.8)).
  function bend(d: ReturnType<typeof drawing>, stored: boolean): MLine {
    const m = mline(d, [1]);
    m.justification = 1;
    m.vertices.length = 0;
    const points: [number, number][] = [[0, 0], [10, 0], [16, 8]];
    const miters: [number, number][] = [[0, 1], [-0.4472135955, 0.894427191], [-0.8, 0.6]];
    const directions: [number, number][] = [[1, 0], [0.6, 0.8], [0.6, 0.8]];
    points.forEach(([x, y], i) => {
      const v = new MLineVertex();
      v.position = new XYZ(x, y, 0);
      v.direction = new XYZ(directions[i][0], directions[i][1], 0);
      v.miter = new XYZ(miters[i][0], miters[i][1], 0);
      if (stored) {
        const segment = new MLineSegment();
        segment.parameters.push(i === 1 ? 1.118033989 : 1);
        v.segments.push(segment);
      }
      m.vertices.push(v);
    });
    return m;
  }

  it('meets the parallels of a bend at the true corner when the file stores the elements\' parameters', () => {
    const d = drawing();
    const { sink, seen } = sinkOf();
    drawEntity(bend(d, true), sink, new DrawContext(d.document));
    expect(seen.segments[0].b[0]).toBeCloseTo(9.5, 6);
    expect(seen.segments[0].b[1]).toBeCloseTo(1, 6);
  });

  it('stretches a unit miter by one over the cosine of half the turn when the parameters are missing', () => {
    const d = drawing();
    const { sink, seen } = sinkOf();
    drawEntity(bend(d, false), sink, new DrawContext(d.document));
    expect(seen.segments[0].b[0]).toBeCloseTo(9.5, 6);
    expect(seen.segments[0].b[1]).toBeCloseTo(1, 6);
  });

  it('is its reference line without a style', () => {
    const d = drawing();
    const m = mline(d, []);
    m.style = null;
    const { sink, seen } = sinkOf();
    drawEntity(m, sink, new DrawContext(d.document));
    expect(seen.segments).toHaveLength(1);
  });
});
