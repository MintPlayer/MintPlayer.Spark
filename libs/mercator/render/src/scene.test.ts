import {
  BlockRecord, blockModelSpaceName, CadDocument, Circle, Color, Entity, Hatch, HatchBoundaryPath, HatchPattern, HatchPolylineEdge,
  HatchPatternLine, Insert, Layer, LayerFlags, Line, LineType, LineWeightType, LwPolyline, LwPolylineFlags, LwPolylineVertex, Point, STYLE_APP,
  TextEntity, Transparency, XY, XYZ, writeKeyValues,
} from '@mintplayer/mercator-cad';
import { DrawContext } from './draw';
import { arcSteps } from './renderer';
import { percentiles, withHatches } from './bench';
import { signedDistance } from './glyph-atlas';
import { fillByte, triangulateFill } from './hatch';
import { LinetypeTable } from './linetypes';
import { ARC_FLOATS, buildScene, GLYPH_FLOATS, LAYER_BY_LAYER, LAYER_OWN_COLOUR, PRIMITIVE_BYTES, SEGMENT_FLOATS, TILE_SIZE, tileBytes } from './scene';
import { layoutLine, type GlyphSource } from './text';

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

/** A document whose model space holds these entities, on layer 0 unless they have one. */
function documentOf(...entities: Entity[]): CadDocument {
  const document = new CadDocument();
  const layer0 = new Layer('0');
  document.layers.add(layer0);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  for (const entity of entities) {
    entity.layer ??= layer0;
    entity.owner = model;
    model.entities.push(entity);
  }
  return document;
}

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const line = new Line();
  line.startPoint = new XYZ(x0, y0, 0);
  line.endPoint = new XYZ(x1, y1, 0);
  return line;
}

function polyline(vertices: [number, number, number][], closed = false): LwPolyline {
  const polyline = new LwPolyline();
  for (const [x, y, bulge] of vertices) {
    const vertex = new LwPolylineVertex(new XY(x, y));
    vertex.bulge = bulge;
    polyline.vertices.push(vertex);
  }
  if (closed) polyline.flags = LwPolylineFlags.Closed;
  return polyline;
}

function circle(radius: number): Circle {
  const circle = new Circle();
  circle.center = new XYZ(X, Y, 0);
  circle.radius = radius;
  return circle;
}

describe('buildScene', () => {
  it('stores Lambert coordinates as Float32 offsets from a Float64 tile origin, exact to a tenth of a millimetre', () => {
    const scene = buildScene(documentOf(line(X, Y, X + 3.001, Y + 0.002)), { glyphs });
    expect(scene.tiles).toHaveLength(1);
    const tile = scene.tiles[0];
    expect(tile.ox).toBe(Math.floor(X / TILE_SIZE) * TILE_SIZE);
    expect(tile.oy).toBe(Math.floor(Y / TILE_SIZE) * TILE_SIZE);
    const s = tile.segments;
    expect(s).toBeInstanceOf(Float32Array);
    expect(s).toHaveLength(SEGMENT_FLOATS);
    expect(Math.abs(tile.ox + s[0] - X)).toBeLessThan(1e-4);
    expect(Math.abs(tile.oy + s[1] - Y)).toBeLessThan(1e-4);
    expect(Math.abs(tile.ox + s[2] - (X + 3.001))).toBeLessThan(1e-4);
    expect(Math.abs(tile.oy + s[3] - (Y + 0.002))).toBeLessThan(1e-4);
    // The approach D10 rejects: the same coordinate as an absolute Float32 is off by millimetres.
    expect(Math.abs(Math.fround(X) - X)).toBeGreaterThan(1e-3);
  });

  it('puts a primitive in the tile of its anchor and grows that tile over everything it draws', () => {
    const point = new Point();
    point.location = new XYZ(X + 2000, Y, 0);
    const scene = buildScene(documentOf(line(X, Y, X + 2000, Y), point), { glyphs });
    expect(scene.tiles).toHaveLength(2);
    const first = scene.tiles.find((t) => t.segments.length)!;
    expect(first.bounds[2]).toBeCloseTo(X + 2000, 6);
    expect(scene.bounds[0]).toBeCloseTo(X, 6);
    expect(scene.stats).toMatchObject({ entities: 2, tiles: 2, segments: 1, points: 1 });
  });

  it('counts a tile’s bytes as the scene counts them', () => {
    const point = new Point();
    point.location = new XYZ(X + 2000, Y, 0);
    const scene = buildScene(documentOf(line(X, Y, X + 2000, Y), circle(3), point), { glyphs });
    expect(scene.tiles.reduce((sum, tile) => sum + tileBytes(tile), 0)).toBe(scene.stats.bytes);
    expect(scene.stats.bytes).toBeGreaterThan(0);
  });

  it('draws its points with the drawing’s own symbol ($PDMODE)', () => {
    const point = new Point();
    point.location = new XYZ(X, Y, 0);
    const document = documentOf(point);
    expect(buildScene(document, { glyphs }).pointSymbol).toEqual({ figure: 0, circle: false, square: false });
    document.header.pointDisplayMode = 34;
    expect(buildScene(document, { glyphs }).pointSymbol).toEqual({ figure: 2, circle: true, square: false });
  });

  it('carries the distance along a polyline across its segments and arcs, so dashes run on through the vertices', () => {
    const p = polyline([
      [X, Y, 0],
      [X + 10, Y, Math.tan(Math.PI / 8)],
      [X + 15, Y + 5, 0],
      [X + 15, Y + 20, 0],
    ]);
    const document = documentOf(p);
    p.lineType = new LineType('ISO02W100');
    const tile = buildScene(document, { glyphs }).tiles[0];
    expect(tile.segments.length / SEGMENT_FLOATS).toBe(2);
    expect(tile.arcs.length / ARC_FLOATS).toBe(1);
    // The quarter arc of radius 5 adds 5π/2 to the 10 m before it.
    expect(tile.arcs[5]).toBeCloseTo(10, 4);
    expect(tile.segments[SEGMENT_FLOATS + 4]).toBeCloseTo(10 + (5 * Math.PI) / 2, 3);
    expect(tile.segmentBytes[3]).toBe(new LinetypeTable().index('ISO02W100'));
    expect(tile.segmentBytes[3]).toBeGreaterThan(0);
  });

  it('gives each segment and arc its pen after its geometry: its weight in millimetres and its linetype factor (D55)', () => {
    const p = polyline([
      [X, Y, 0],
      [X + 10, Y, Math.tan(Math.PI / 8)],
      [X + 15, Y + 5, 0],
    ]);
    p.lineWeight = LineWeightType.W35;
    p.lineTypeScale = 0.2;
    const document = documentOf(p);
    document.header.lineTypeScale = 2;
    const tile = buildScene(document, { glyphs }).tiles[0];
    expect([tile.segments[5], tile.segments[6]].map((v) => Number(v.toFixed(6)))).toEqual([0.35, 0.4]);
    expect([tile.arcs[6], tile.arcs[7]].map((v) => Number(v.toFixed(6)))).toEqual([0.35, 0.4]);
  });

  it('stores a clockwise bulge as a negative sweep from its start vertex', () => {
    const tile = buildScene(documentOf(polyline([[X, Y, -1], [X + 2, Y, 0]])), { glyphs }).tiles[0];
    expect(tile.arcs[4]).toBeCloseTo(-Math.PI, 6);
    expect(tile.arcs[2]).toBeCloseTo(1, 6);
  });

  it('sorts a tile’s arcs into radius classes, so a large bulge does not set the steps of every small circle', () => {
    const tile = buildScene(documentOf(circle(500), circle(3), circle(0.2), circle(3.5)), { glyphs }).tiles[0];
    expect(Array.from({ length: 4 }, (_, i) => tile.arcs[i * ARC_FLOATS + 2])).toEqual([Math.fround(0.2), 3, 3.5, 500]);
    expect(tile.arcClasses).toEqual([
      { start: 0, count: 1, maxRadius: Math.fround(0.2) },
      { start: 1, count: 2, maxRadius: 3.5 },
      { start: 3, count: 1, maxRadius: 500 },
    ]);
  });

  it('draws a circle as a full sweep and bounds it by its radius', () => {
    const tile = buildScene(documentOf(circle(3)), { glyphs }).tiles[0];
    expect(tile.arcs[4]).toBeCloseTo(2 * Math.PI, 6);
    expect(tile.bounds[0]).toBeCloseTo(X - 3, 6);
    expect(tile.bounds[3]).toBeCloseTo(Y + 3, 6);
  });

  it('places one glyph per visible character and records the tallest text', () => {
    const text = new TextEntity();
    text.insertPoint = new XYZ(X, Y, 0);
    text.value = 'P 12';
    text.height = 0.5;
    text.rotation = Math.PI / 2;
    const tile = buildScene(documentOf(text), { glyphs }).tiles[0];
    expect(tile.glyphs.length / GLYPH_FLOATS).toBe(3);
    expect(tile.maxTextHeight).toBe(0.5);
    // Rotated a quarter turn, the line of text runs up: the third glyph sits 3 advances (0.75 m) above the first.
    const third = 2 * GLYPH_FLOATS;
    expect(tile.glyphs[third] + tile.ox).toBeCloseTo(X, 3);
    expect(tile.glyphs[third + 1] + tile.oy).toBeCloseTo(Y + 0.75, 3);
  });

  it('triangulates a hatch with islands into exactly its area', () => {
    const square = (x: number, y: number, size: number): XYZ[] => [new XYZ(x, y, 0), new XYZ(x + size, y, 0), new XYZ(x + size, y + size, 0), new XYZ(x, y + size, 0)];
    const hatch = new Hatch();
    hatch.pattern = new HatchPattern('ANSI31');
    for (const loop of [square(X, Y, 100), square(X + 10, Y + 10, 20), square(X + 50, Y + 50, 10)]) {
      const edge = new HatchPolylineEdge();
      edge.isClosed = true;
      edge.vertices = loop;
      const path = new HatchBoundaryPath();
      path.edges.push(edge);
      hatch.paths.push(path);
    }
    const tile = buildScene(documentOf(hatch), { glyphs }).tiles[0];
    expect(area(tile.hatchVertices, 4, tile.hatchIndices)).toBeCloseTo(10000 - 400 - 100, 2);
    expect(tile.hatchSpacing[0]).toBeGreaterThan(0);
  });

  it('gives a print-size hatch its millimetres, its display mode and its opacity in the vertex bytes (D31)', () => {
    const hatch = new Hatch();
    const edge = new HatchPolylineEdge();
    edge.isClosed = true;
    edge.vertices = [new XYZ(X, Y, 0), new XYZ(X + 10, Y, 0), new XYZ(X + 10, Y + 10, 0), new XYZ(X, Y + 10, 0)];
    const path = new HatchBoundaryPath();
    path.edges.push(edge);
    hatch.paths.push(path);
    const family = new HatchPatternLine();
    family.offset = new XY(0, 1);
    hatch.pattern = new HatchPattern('LINES');
    hatch.pattern.lines.push(family);
    writeKeyValues(hatch, STYLE_APP, { size: 'print', printScale: 500, display: 'fixed' });
    hatch.transparency = Transparency.of(50);
    const tile = buildScene(documentOf(hatch), { glyphs }).tiles[0];
    expect(tile.hatchSpacing[0]).toBeCloseTo(2, 6);
    expect(tile.hatchBytes[3]).toBe(fillByte('fixed', 0.5));
  });

  it('draws the given entities instead of the model space when asked', () => {
    const document = documentOf(circle(1));
    expect(buildScene(document, { glyphs }, [line(X, Y, X + 1, Y)]).stats).toMatchObject({ entities: 1, segments: 1, arcs: 0 });
  });

  // D33, PRD §5.16: a raster's layer image holds each pixel's layer, and whether its colour is the layer's.
  it('writes each primitive\'s layer and ByLayer flag in place of its colour for a raster\'s layer image', () => {
    const walls = new Layer('Walls');
    const byLayer = line(X, Y, X + 1, Y);
    byLayer.layer = walls;
    const own = circle(1);
    own.color = Color.fromIndex(1);
    const document = documentOf(byLayer, own);
    document.layers.add(walls);
    const context = new DrawContext(document, { glyphs });
    const ids = buildScene(document, { glyphs, colours: 'layer' }).tiles[0];
    const index = (layer: Layer) => [context.indexOf(layer) & 0xff, context.indexOf(layer) >> 8];
    expect([...ids.segmentBytes.subarray(0, 3)]).toEqual([...index(walls), LAYER_BY_LAYER]);
    expect([...ids.arcBytes.subarray(0, 3)]).toEqual([...index(own.layer!), LAYER_OWN_COLOUR]);
    expect(context.indexOf(walls)).not.toBe(context.indexOf(own.layer!));
    // Without it, the colours.
    const colours = buildScene(document, { glyphs }).tiles[0];
    expect([...colours.arcBytes.subarray(0, 3)]).toEqual([...context.rgbOf(own.color)!]);
  });

  // PRD §5.21: the GPU applies the layer state, so each primitive says which layers decide it.
  it('gives each primitive its layer, ByLayer flag and top-level layer after its colour, and draws hidden layers when asked', () => {
    const off = new Layer('Uit');
    off.isOn = false;
    const shown = line(X, Y, X + 1, Y);
    const hidden = line(X, Y + 1, X + 1, Y + 1);
    hidden.layer = off;
    hidden.color = Color.fromIndex(1);
    const document = documentOf(shown, hidden);
    document.layers.add(off);
    const context = new DrawContext(document, { glyphs });
    expect(buildScene(document, { glyphs }).stats.segments).toBe(1);
    const tile = buildScene(document, { glyphs, layers: 'all' }).tiles[0];
    expect(tile.segmentBytes).toHaveLength(2 * PRIMITIVE_BYTES);
    const layerBytes = (i: number) => [...tile.segmentBytes.subarray(i * PRIMITIVE_BYTES + 4, (i + 1) * PRIMITIVE_BYTES)];
    const zero = context.indexOf(shown.layer!);
    const uit = context.indexOf(off);
    expect(layerBytes(0)).toEqual([zero & 0xff, (zero >> 8) | 0x80, zero & 0xff, zero >> 8]);
    expect(layerBytes(1)).toEqual([uit & 0xff, uit >> 8, uit & 0xff, uit >> 8]);
    expect([...tile.segmentBytes.subarray(PRIMITIVE_BYTES, PRIMITIVE_BYTES + 3)]).toEqual([255, 0, 0]);
    expect(buildScene(document, { glyphs, layers: 'hidden' }).stats.segments).toBe(1);
    // A raster's order: the hidden line first, under the shown one.
    const raster = buildScene(document, { glyphs, layers: 'hidden-first' }).tiles[0];
    expect([...raster.segmentBytes.subarray(0, 3)]).toEqual([255, 0, 0]);
    expect(raster.segments[1]).toBeCloseTo(Y + 1 - raster.oy, 3);
  });

  it('keeps a raster scene\'s shown arcs after its hidden ones through the radius sort (§5.21)', () => {
    const off = new Layer('Uit');
    off.isOn = false;
    const big = circle(10);
    big.layer = off;
    big.color = Color.fromIndex(1);
    const small = circle(1);
    const document = documentOf(big, small);
    document.layers.add(off);
    const tile = buildScene(document, { glyphs, layers: 'hidden-first' }).tiles[0];
    // The hidden circle first, whatever its radius; each layer's state keeps its own radius classes.
    expect(tile.arcs[2]).toBe(10);
    expect(tile.arcs[ARC_FLOATS + 2]).toBe(1);
    expect(tile.arcClasses.map((c) => c.start)).toEqual([0, 1]);
    // A view's scene sorts by radius alone.
    expect(buildScene(document, { glyphs, layers: 'all' }).tiles[0].arcs[2]).toBe(1);
  });

  it('writes the frozen top-level layer in a layer image, which decides the pixel (§5.21)', () => {
    const frozen = new Layer('Bevroren');
    frozen.layerFlags = LayerFlags.Frozen;
    const inner = new Layer('Binnen');
    const block = new BlockRecord('B');
    const content = line(0, 0, 1, 0);
    content.layer = inner;
    content.owner = block;
    block.entities.push(content);
    const insert = new Insert();
    insert.block = block;
    insert.layer = frozen;
    const document = documentOf(insert);
    document.blockRecords.add(block);
    document.layers.add(frozen);
    document.layers.add(inner);
    const context = new DrawContext(document, { glyphs });
    const ids = buildScene(document, { glyphs, colours: 'layer', layers: 'hidden' }).tiles[0];
    expect([...ids.segmentBytes.subarray(0, 3)]).toEqual([context.indexOf(frozen) & 0xff, context.indexOf(frozen) >> 8, LAYER_OWN_COLOUR]);
  });
});

describe('triangulateFill', () => {
  it('triangulates a 10,000-vertex boundary with a hundred islands quickly', () => {
    const n = 10_000;
    const outer: number[] = [];
    for (let i = 0; i < n; i++) {
      const angle = (2 * Math.PI * i) / n;
      const r = 400 + 20 * Math.sin(angle * 37);
      outer.push(X + r * Math.cos(angle), Y + r * Math.sin(angle));
    }
    const islands: number[][] = [];
    for (let i = 0; i < 100; i++) {
      const cx = X - 250 + (i % 10) * 50;
      const cy = Y - 250 + Math.floor(i / 10) * 50;
      islands.push([cx, cy, cx + 10, cy, cx + 10, cy + 10, cx, cy + 10]);
    }
    // The time is counted in a yardstick: two million steps of a plain sum over the same boundary, timed beside it. Each is the
    // fastest of three after a warm-up. In milliseconds it was the runner that was measured, and the coverage run, which is ten
    // times as slow: 15 ms here, 240 with coverage, and 1,000.3 on CI with a limit of 1,000 (run 49151673936).
    const rings = [outer, ...islands];
    const fastest = (work: () => void): number => {
      let ms = Infinity;
      work();
      for (let run = 0; run < 3; run++) {
        const started = performance.now();
        work();
        ms = Math.min(ms, performance.now() - started);
      }
      return ms;
    };
    let sum = 0;
    const yardstick = fastest(() => {
      for (let round = 0; round < 200; round++) for (let i = 0; i < n; i++) sum += outer[2 * i] * 1e-9 - outer[2 * i + 1] * 1e-9;
    });
    expect(Number.isFinite(sum)).toBe(true);
    let filled: ReturnType<typeof triangulateFill> | null = null;
    const ms = fastest(() => (filled = triangulateFill(rings, [X, Y])));
    const { coords, triangles } = filled!;
    expect(coords.length / 2).toBe(n + 400);
    // The triangles cover the boundary's area less the islands' (earcut drops vertices that add no area).
    let boundary = 0;
    for (let i = 0; i < n; i++) {
      const [ax, ay, bx, by] = [outer[2 * i], outer[2 * i + 1], outer[(2 * i + 2) % (2 * n)], outer[(2 * i + 3) % (2 * n)]];
      boundary += ((ax - X) * (by - Y) - (bx - X) * (ay - Y)) / 2;
    }
    const covered = area(Float32Array.from(coords), 2, Uint32Array.from(triangles));
    expect(Math.abs(covered - (boundary - 100 * 100)) / boundary).toBeLessThan(1e-6);
    expect(ms / yardstick).toBeLessThan(60);
    // A limit of its own, for the same reason: the runs took 2.7 to 3.0 s on CI, and once 6.7 (run 49174001041), past vitest's 5.
  }, 30_000);
});

describe('layoutLine', () => {
  it('advances by each glyph and leaves spaces out of the glyphs it places', () => {
    const line = layoutLine('A B', glyphs);
    expect(line.advance).toBe(1.5);
    expect(line.glyphs.map((g) => g.index >= 0)).toEqual([true, false, true]);
  });
});

describe('signedDistance', () => {
  it('is 128 on the edge, saturates inside and falls to 0 outside', () => {
    const size = 32;
    const rgba = new Uint8Array(size * size * 4);
    for (let y = 8; y < 24; y++) for (let x = 8; x < 24; x++) rgba[(y * size + x) * 4 + 3] = 255;
    const sdf = signedDistance(rgba, size, size, 4);
    expect(sdf[16 * size + 16]).toBe(255);
    expect(sdf[0]).toBe(0);
    // The pixel just inside the edge and the one just outside straddle 128.
    expect(sdf[16 * size + 8]).toBeGreaterThan(128);
    expect(sdf[16 * size + 7]).toBeLessThanOrEqual(128);
    expect(sdf[16 * size + 6]).toBeLessThan(sdf[16 * size + 7]);
  });
});

describe('arcSteps', () => {
  it('keeps the chords within two pixels of the circle', () => {
    expect(arcSteps(1)).toBe(6);
    for (const r of [10, 100, 1000, 10000]) {
      const steps = arcSteps(r);
      const sagitta = r * (1 - Math.cos(Math.PI / steps));
      expect(steps === 512 || sagitta <= 2).toBe(true);
    }
    expect(arcSteps(1e9)).toBe(512);
  });
});

describe('bench helpers', () => {
  it('takes percentiles', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentiles(values)).toEqual({ p50: 51, p95: 96, max: 100 });
  });

  it('hatches every nth closed polyline', () => {
    const closed = Array.from({ length: 20 }, (_, i) => polyline([[i, 0, 0], [i + 1, 0, 0], [i, 1, 0]], true));
    const document = withHatches(documentOf(...closed), 10);
    expect(document.modelSpace()!.entities.filter((e) => e instanceof Hatch)).toHaveLength(2);
  });
});

function area(vertices: Float32Array, stride: number, indices: Uint32Array): number {
  let total = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * stride, indices[i + 1] * stride, indices[i + 2] * stride];
    total += Math.abs((vertices[b] - vertices[a]) * (vertices[c + 1] - vertices[a + 1]) - (vertices[c] - vertices[a]) * (vertices[b + 1] - vertices[a + 1])) / 2;
  }
  return total;
}
