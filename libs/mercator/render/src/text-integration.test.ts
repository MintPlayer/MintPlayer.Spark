import {
  BlockRecord, blockModelSpaceName, CadDocument, ImageDefinition, Layer, MText, RasterImage, TextEntity, TextStyle, XY, XYZ, type Entity,
} from '@mintplayer/mercator-cad';
import { createFontSet, createTextEngine } from '@mintplayer/mercator-text';
import { describe, expect, it } from 'vitest';
import { DrawContext, drawEntity, type DrawSink } from './draw';
import { collectPlacements } from './image-collect';
import { GLYPH_FLOATS, buildScene } from './scene';
import { GlyphAtlas, PAGE_CELLS } from './glyph-atlas';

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

// The loader fails: every font stands in as the stroke font, which needs no file.
const fonts = createFontSet(() => Promise.reject(new Error('no files in a test')));
const engine = createTextEngine(fonts);

describe('the real text engine on the drawing code', () => {
  it('lays a TEXT out in glyphs of the stand-in font, each with a matrix and a real advance', () => {
    const d = drawing();
    const style = new TextStyle('txt');
    style.filename = 'txt.shx';
    const t = add(d, new TextEntity());
    t.value = 'Hoek 12';
    t.height = 2;
    t.style = style;
    t.insertPoint = new XYZ(100, 200, 0);
    const chars: string[] = [];
    const xs: number[] = [];
    const sink: DrawSink = {
      segment: () => undefined,
      arc: () => undefined,
      point: () => undefined,
      fill: () => undefined,
      glyph: (matrix, glyph) => {
        chars.push(glyph.char);
        xs.push(matrix[4]);
        expect(matrix[3]).toBeCloseTo(2, 9);
        expect(glyph.font.kind).toBe('stroke');
      },
    };
    drawEntity(t, sink, new DrawContext(d.document, { text: engine }));
    expect(chars.join('')).toBe('Hoek12');
    expect(xs[0]).toBe(100);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });

  it('draws a stroke font as segments in a sink that asks for strokes', () => {
    const d = drawing();
    const t = add(d, new TextEntity());
    t.value = 'H';
    t.height = 1;
    let segments = 0;
    let glyphs = 0;
    const sink: DrawSink = {
      textMode: 'strokes',
      segment: () => segments++,
      arc: () => undefined,
      point: () => undefined,
      fill: () => undefined,
      glyph: () => glyphs++,
    };
    drawEntity(t, sink, new DrawContext(d.document, { text: engine }));
    expect(glyphs).toBe(0);
    expect(segments).toBeGreaterThanOrEqual(3);
  });

  it('lays a formatted MTEXT out with its runs: bold and underline come as rules', () => {
    const d = drawing();
    const m = add(d, new MText());
    m.value = '\\LUnder\\l and {\\C1;red}';
    m.height = 1;
    let rules = 0;
    const colours = new Set<string>();
    const sink: DrawSink = {
      segment: () => rules++,
      arc: () => undefined,
      point: () => undefined,
      fill: () => undefined,
      glyph: (_m, _g, style) => colours.add(style.rgb.join(',')),
    };
    drawEntity(m, sink, new DrawContext(d.document, { text: engine }));
    expect(rules).toBeGreaterThanOrEqual(1);
    expect(colours.has('255,0,0')).toBe(true);
    expect(colours.size).toBeGreaterThan(1);
  });
});

describe('the scene\'s glyph instance', () => {
  it('holds the place, the matrix\'s linear part and the cell: 7 floats', () => {
    const d = drawing();
    const t = add(d, new TextEntity());
    t.value = 'AB';
    t.height = 2;
    t.rotation = Math.PI / 2;
    t.widthFactor = 0.5;
    t.insertPoint = new XYZ(10, 20, 0);
    const atlas = new GlyphAtlas({
      rasteriser: {
        capPx: 32,
        advance: () => 0.5,
        rasterise: () => new Uint8Array(64 * 64 * 4),
      },
    });
    const scene = buildScene(d.document, { glyphs: atlas, text: engine });
    const tile = scene.tiles[0];
    expect(GLYPH_FLOATS).toBe(7);
    expect(tile.glyphs.length / GLYPH_FLOATS).toBe(2);
    const [x, y, a, b, c, dd, cell] = tile.glyphs;
    expect(x + tile.ox).toBeCloseTo(10, 4);
    expect(y + tile.oy).toBeCloseTo(20, 4);
    // Glyph x runs up the page, scaled by height x width factor; glyph y runs left, by the height.
    expect(a).toBeCloseTo(0, 5);
    expect(b).toBeCloseTo(1, 5);
    expect(c).toBeCloseTo(-2, 5);
    expect(dd).toBeCloseTo(0, 5);
    expect(cell).toBeLessThan(PAGE_CELLS);
    expect(tile.maxTextHeight).toBeCloseTo(2, 5);
    // 36 bytes a glyph, with its attribute bytes.
    expect(GLYPH_FLOATS * 4 + 8).toBe(36);
  });
});

describe('collectPlacements', () => {
  it('lists the pictures in entity order with their matrix, size and settings', () => {
    const d = drawing();
    for (const [name, x] of [['a.png', 0], ['b.png', 100]] as const) {
      const image = add(d, new RasterImage());
      const definition = new ImageDefinition();
      definition.fileName = name;
      image.definition = definition;
      image.insertPoint = new XYZ(x, 0, 0);
      image.size = new XY(1000, 500);
      image.brightness = 60;
      image.fade = 20;
    }
    const placements = collectPlacements(d.model.entities, new DrawContext(d.document));
    expect(placements.map((p) => [p.imageId, p.order, p.width, p.height])).toEqual([['a.png', 0, 1000, 500], ['b.png', 1, 1000, 500]]);
    expect(placements[1].matrix[4]).toBe(100);
    expect([placements[0].brightness, placements[0].fade]).toEqual([60, 20]);
    expect(placements[0].clip).toBeNull();
  });

  it('leaves out a picture on a hidden layer and one without a definition', () => {
    const d = drawing();
    const hidden = new Layer('Weg');
    hidden.isOn = false;
    d.document.layers.add(hidden);
    const off = add(d, new RasterImage());
    off.definition = new ImageDefinition();
    off.layer = hidden;
    add(d, new RasterImage());
    expect(collectPlacements(d.model.entities, new DrawContext(d.document))).toEqual([]);
  });
});

describe('text as vectors for large tiles', () => {
  it('files a vector glyph in the tile its atlas instance is in, so a tile\'s twin holds that tile\'s glyphs', () => {
    const d = drawing();
    // A line of text across the tile boundary at x = 512: its first glyphs are in tile 0, the last in tile 1.
    const t = add(d, new TextEntity());
    t.value = 'Overgang';
    t.height = 4;
    t.insertPoint = new XYZ(500, 10, 0);
    const atlas = new GlyphAtlas({ rasteriser: { capPx: 40, advance: () => 0.6, rasterise: () => new Uint8ClampedArray(64 * 64 * 4) } });
    const normal = buildScene(d.document, { glyphs: atlas, text: engine });
    const vectors = buildScene(d.document, { glyphs: atlas, text: engine, vectorText: true });
    const withGlyphs = normal.tiles.filter((tile) => tile.glyphs.length > 0).map((tile) => tile.key).sort();
    const withLines = vectors.tiles.filter((tile) => tile.segments.length > 0).map((tile) => tile.key).sort();
    expect(withGlyphs).toEqual(['0,0', '1,0']);
    expect(withLines).toEqual(withGlyphs);
    expect(vectors.tiles.every((tile) => tile.glyphs.length === 0)).toBe(true);
  });
});
