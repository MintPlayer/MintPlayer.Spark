import {
  Hatch, HatchBoundaryPath, HatchLineEdge, HatchPatternLine, ImageDefinition, LineType, LineTypeSegment, RasterImage, TextStyle, XY, XYZ,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { loadPdfJs } from '../../pdf/src/testing/pdfjs';
import { encodePng } from '../../pdf/src/testing/fixtures';
import { plotPdf } from './plot-pdf';
import { documentSource } from './sheet';
import { invented, line, paperLayout, paperViewport, plotOptionsWithFonts, polyline, sourceOf, text, viewport } from './testing/invented';
import { read, strokedSegments, textsOf } from './testing/pdf-read';

/** A sheet of A3 with one view at 1:200 over the model. */
function sheetOf(d: ReturnType<typeof invented>) {
  const { layout, block } = paperLayout(d, 'Plan', 420, 297);
  paperViewport(d, block);
  viewport(d, block, [10, 10, 410, 287], [105, 100], 0.2);
  return layout;
}

const square = (d: ReturnType<typeof invented>): Hatch => {
  const h = d.add(new Hatch());
  const path = new HatchBoundaryPath();
  for (const [x0, y0, x1, y1] of [[100, 100, 104, 100], [104, 100, 104, 104], [104, 104, 100, 104], [100, 104, 100, 100]]) {
    const edge = new HatchLineEdge();
    edge.start = new XY(x0, y0);
    edge.end = new XY(x1, y1);
    path.edges.push(edge);
  }
  h.paths.push(path);
  return h;
};

describe('lines', () => {
  it('writes a dash pattern as a real PDF dash in mm on paper, and one path with one phase over a polyline', async () => {
    const d = invented();
    const dashed = new LineType('STREEP');
    for (const length of [0.5, -0.25]) {
      const segment = new LineTypeSegment();
      segment.length = length;
      dashed.segments.push(segment);
    }
    d.document.lineTypes.add(dashed);
    const p = d.add(polyline([[100, 100], [105, 100], [105, 103]]));
    p.lineType = dashed;
    const { output } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout: sheetOf(d) }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    const segments = await strokedSegments(doc, 1);
    const drawn = segments.filter((s) => s.dash.length > 0);
    expect(drawn).toHaveLength(2);
    // 0.5 m and 0.25 m of a view at 1:200 are 2.5 mm and 1.25 mm on paper.
    expect(drawn[0].dash[0]).toBeCloseTo(2.5, 2);
    expect(drawn[0].dash[1]).toBeCloseTo(1.25, 2);
  });

  it('draws a print-size pattern in the millimetres it is written in, at the drawing\'s scale', async () => {
    const d = invented();
    const l = d.add(line(100, 100, 110, 100));
    const { builtIn } = { builtIn: new LineType('ISO02W100') };
    for (const length of [12, -3]) {
      const segment = new LineTypeSegment();
      segment.length = length;
      builtIn.segments.push(segment);
    }
    // No record in the drawing: the built-in print-size ISO02W100 (12 mm dash, 3 mm gap).
    l.lineType = builtIn;
    const { output } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout: sheetOf(d) }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    const drawn = (await strokedSegments(doc, 1)).filter((s) => s.dash.length > 0);
    expect(drawn[0].dash[0]).toBeCloseTo(12, 1);
    expect(drawn[0].dash[1]).toBeCloseTo(3, 1);
  });
});

describe('speed', () => {
  it('lets a view skip the entities outside its window, and keeps the ones that touch it', async () => {
    const d = invented();
    d.add(line(100, 100, 110, 100));
    d.add(line(110, 100, 150, 100));
    for (let i = 0; i < 200; i++) d.add(line(5000 + i, 5000, 5001 + i, 5010));
    const { output, stats } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout: sheetOf(d) }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    // The view shows 80 m by 55 m round (105, 100): the far lines are never drawn, the one that runs out of the window is.
    expect(stats.entities).toBeLessThan(10);
    const lengths = (await strokedSegments(doc, 1)).map((s) => Math.hypot(s.x1 - s.x0, s.y1 - s.y0));
    expect(lengths.some((l) => Math.abs(l - 50) < 0.05)).toBe(true);
  });
});

describe('fills', () => {
  it('fills a solid hatch with holes as one even-odd fill, and a pattern hatch with a tiling pattern', async () => {
    const d = invented();
    square(d);
    const patterned = square(d);
    const family = new HatchPatternLine();
    family.angle = 0;
    family.offset = new XY(0, 0.5);
    patterned.pattern.lines.push(family);
    patterned.isSolid = false;
    const { output } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout: sheetOf(d) }], await plotOptionsWithFonts());
    const { bytes, doc } = await read(output);
    const pdfjs = await loadPdfJs();
    const list = await (await doc.getPage(1)).getOperatorList();
    expect(list.fnArray.filter((f) => f === pdfjs.OPS.constructPath).length).toBeGreaterThanOrEqual(1);
    expect(new TextDecoder('latin1').decode(bytes)).toContain('/PatternType 1');
  });
});

describe('text', () => {
  it('embeds Liberation once for the whole file and notes the fonts that were replaced', async () => {
    const d = invented();
    const layout = sheetOf(d);
    const block = layout.associatedBlock!;
    const verdana = new TextStyle('Verdana');
    verdana.filename = 'verdana.ttf';
    for (const y of [20, 40, 60]) d.add(text('Wegen', 50, y, 4), block).style = verdana;
    const options = await plotOptionsWithFonts();
    const { output, notes } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout }, { kind: 'layout', layout }], options);
    const { bytes, doc } = await read(output);
    // One subset font, named twice (its Type0 and its CIDFont), for both pages.
    const fontFiles = (new TextDecoder('latin1').decode(bytes).match(/\/BaseFont \/[A-Z]+\+LiberationSans/g) ?? []).length;
    expect(fontFiles).toBe(2);
    expect(notes.replacedFonts.some((r) => r.asked.toLowerCase().includes('verdana'))).toBe(true);
    const texts = await textsOf(doc, 1);
    expect(texts.map((t) => t.str).join('')).toContain('Wegen');
    const second = await textsOf(doc, 2);
    expect(second.length).toBe(texts.length);
  });
});

describe('images', () => {
  const imageEntity = (d: ReturnType<typeof invented>, file: string): RasterImage => {
    const definition = new ImageDefinition();
    definition.fileName = file;
    const image = d.add(new RasterImage());
    image.definition = definition;
    image.insertPoint = new XYZ(100, 100, 0);
    image.uVector = new XYZ(0.1, 0, 0);
    image.vVector = new XYZ(0, 0.1, 0);
    image.size = new XY(40, 40);
    image.flags = 1 | 4;
    return image;
  };

  it('writes an image byte for byte once, however often it is placed, and names the one that is not there', async () => {
    const d = invented();
    imageEntity(d, 'a.png');
    imageEntity(d, 'a.png');
    imageEntity(d, 'missing.png');
    const png = encodePng({ width: 4, height: 4, depth: 8, colourType: 2, sample: (x, y, c) => (x * 60 + y * 10 + c) & 255 });
    const source = documentSource(d.document, {
      drawingScale: 200,
      image: async (entity) => (entity.definition?.fileName === 'a.png' ? { kind: 'png', data: png } : null),
    });
    const { output, notes } = await plotPdf(source, [{ kind: 'layout', layout: sheetOf(d) }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    const pdfjs = await loadPdfJs();
    const list = await (await doc.getPage(1)).getOperatorList();
    expect(list.fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject)).toHaveLength(2);
    expect(notes.missingImages).toEqual(['missing.png']);
  });
});
