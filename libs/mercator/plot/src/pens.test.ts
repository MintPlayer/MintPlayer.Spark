import { beforeAll, describe, expect, it } from 'vitest';
import { loadPdfJs } from '../../pdf/src/testing/pdfjs';
import { inflateSync } from 'node:zlib';
import { allBlackPen, greyscalePen, newPenTable, ownPenStyle, readPenTable, writePenTable } from './pen-table';
import { colorIndexOf, penStyleOf, resolvePen } from './pen';
import { plotPdf } from './plot-pdf';
import { PngEncoder, pngLimits, PlotImageTooLargeError } from './png';
import { plotSvg } from './plot-image';
import { plotOptionsWithFonts } from './testing/fonts';
import { invented, line, paperLayout, paperViewport, polyline, sourceOf, viewport } from './testing/invented';
import { read, strokedSegments } from './testing/pdf-read';

// pdf.js is several megabytes and imported on first use: on a cold cache its transform alone took over 5 s inside this file's first
// test (2026-12-16, #850), so it is loaded here with a budget of its own, and every test measures only its own work.
beforeAll(() => loadPdfJs(), 60_000);

describe('plot style tables', () => {
  it('writes a CTB that reads back, with its header in the format AutoCAD reads', async () => {
    const table = newPenTable('ctb');
    table.description = 'Office';
    table.styles[0].color = [10, 20, 30];
    table.styles[0].weightMm = 0.35;
    table.styles[0].screening = 50;
    table.styles[0].end = 'round';
    table.styles[0].join = 'bevel';
    table.styles[0].grayscale = true;
    const bytes = await writePenTable(table);
    expect(new TextDecoder().decode(bytes.subarray(0, 48))).toBe('PIAFILEVERSION_2.0,CTBVER1,compress\r\npmzlibcodec');
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    // The three numbers after the header: the compressed text's Adler-32, the text's length, the compressed length.
    expect(view.getUint32(56, true)).toBe(bytes.length - 60);
    expect(view.getUint32(52, true)).toBe(inflateSync(bytes.subarray(60)).length);
    const back = await readPenTable(bytes);
    expect(back.kind).toBe('ctb');
    expect(back.description).toBe('Office');
    expect(back.styles).toHaveLength(255);
    expect(back.styles[0]).toMatchObject({ color: [10, 20, 30], weightMm: 0.35, screening: 50, end: 'round', join: 'bevel', grayscale: true });
    expect(back.styles[1].color).toBeNull();
    expect(back.styles[1].weightMm).toBe(0);
  });

  it('writes and reads a named table', async () => {
    const table = newPenTable('stb');
    table.styles.push({ ...ownPenStyle('Thick'), weightMm: 0.7, color: [255, 0, 0] });
    const back = await readPenTable(await writePenTable(table));
    expect(back.kind).toBe('stb');
    expect(back.styles.map((s) => s.name)).toEqual(['Normal', 'Thick']);
    expect(back.styles[1]).toMatchObject({ weightMm: 0.7, color: [255, 0, 0] });
  });

  it('refuses what is not a plot style file', async () => {
    await expect(readPenTable(new Uint8Array(100))).rejects.toThrow('Not a plot style file');
  });

  it('resolves a pen: the pen\'s colour and weight replace the object\'s, grey and screening change the colour', () => {
    const own = resolvePen(null, { rgb: [255, 0, 0], weightMm: 0.25 });
    expect(own).toMatchObject({ rgb: [255, 0, 0], weightMm: 0.25, penWeight: false });
    const style = { ...ownPenStyle('x'), color: [0, 0, 255] as [number, number, number], weightMm: 0.5, screening: 50 };
    const pen = resolvePen(style, { rgb: [255, 0, 0], weightMm: 0.25 });
    expect(pen.rgb).toEqual([128, 128, 255]);
    expect(pen).toMatchObject({ weightMm: 0.5, penWeight: true });
    expect(resolvePen({ ...ownPenStyle('g'), grayscale: true }, { rgb: [255, 0, 0], weightMm: 0.25 }).rgb).toEqual([76, 76, 76]);
  });

  it('finds the style of a colour by its index', () => {
    expect(colorIndexOf([255, 0, 0])).toBe(1);
    expect(colorIndexOf([0, 0, 0])).toBe(7);
    const table = newPenTable('ctb');
    table.styles[0].weightMm = 0.9;
    expect(penStyleOf(table, [255, 0, 0])?.weightMm).toBe(0.9);
  });

  it('plots through a table: all black, greyscale, and a pen weight in mm on paper whatever the view\'s scale', async () => {
    const d = invented();
    const red = line(100, 100, 110, 100);
    red.color = (await import('@mintplayer/mercator-cad')).Color.fromIndex(1);
    d.add(red);
    const { layout, block } = paperLayout(d, 'Plan', 420, 297);
    paperViewport(d, block);
    viewport(d, block, [10, 10, 410, 287], [105, 100], 0.2);
    const widthWith = async (pens: ReturnType<typeof newPenTable> | null) => {
      const { output } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout }], await plotOptionsWithFonts({ pens }));
      const segments = (await strokedSegments((await read(output)).doc, 1)).filter((s) => Math.abs(Math.hypot(s.x1 - s.x0, s.y1 - s.y0) - 50) < 0.05);
      return segments[0];
    };
    expect((await widthWith(null)).color).toBe('#ff0000');
    expect((await widthWith(allBlackPen())).color).toBe('#000000');
    const grey = (await widthWith(greyscalePen())).color;
    expect(grey).toMatch(/^#(.{2})\1\1$/);
    const heavy = newPenTable('ctb');
    heavy.styles[0].weightMm = 0.5;
    const pen = await widthWith(heavy);
    expect(pen.width).toBeCloseTo(0.5, 2);
  });
});

describe('PNG strips', () => {
  it('writes strips as one valid PNG', async () => {
    const encoder = new PngEncoder(3, 4);
    const rows = (value: number, n: number): Uint8Array => new Uint8Array(3 * n * 4).fill(value);
    await encoder.addRows(rows(10, 2));
    await encoder.addRows(rows(200, 2));
    const parts = await encoder.finish();
    const all = Buffer.concat(parts);
    expect([...all.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(all.readUInt32BE(16)).toBe(3);
    expect(all.readUInt32BE(20)).toBe(4);
    const idat = Buffer.concat(parts.slice(2, -1).map((p) => Buffer.from(p.subarray(8, p.length - 4))));
    const raw = inflateSync(idat);
    // Four rows of: a filter byte and three pixels of three bytes, the Sub filter keeping the first pixel and zeros after it.
    expect(raw.length).toBe(4 * (1 + 9));
    expect([...raw.subarray(0, 10)]).toEqual([1, 10, 10, 10, 0, 0, 0, 0, 0, 0]);
    expect(raw[30]).toBe(1);
    expect(raw[31]).toBe(200);
  });

  it('says which size is impossible, and cuts a large sheet into strips', () => {
    // A0 at 300 dpi: 9,933 by 14,043 pixels, in strips under 16.7 million pixels.
    const a0 = pngLimits(841, 1189, { dpi: 300 });
    expect([a0.widthPx, a0.heightPx]).toEqual([9933, 14043]);
    expect(a0.strips).toBeGreaterThan(8);
    expect(a0.stripRows * a0.widthPx).toBeLessThanOrEqual(16_777_216);
    // 1.5 m wide at 300 dpi is 17,717 pixels: over a canvas's safe side of 16,384.
    expect(() => pngLimits(1500, 500, { dpi: 300 })).toThrow(PlotImageTooLargeError);
    try {
      pngLimits(1500, 500, { dpi: 300 });
    } catch (error) {
      expect(error).toMatchObject({ reason: 'width', widthPx: 17717, limit: 16384 });
    }
  });
});

describe('SVG', () => {
  it('writes a sheet in millimetres with layers as groups, a clip and the plot\'s own text', async () => {
    const d = invented();
    d.add(polyline([[100, 100], [110, 100], [110, 105]], true), d.model, d.layer('Walls'));
    const { layout, block } = paperLayout(d, 'Plan', 420, 297);
    paperViewport(d, block);
    viewport(d, block, [10, 10, 410, 287], [105, 100], 0.2);
    const { output, notes } = await plotSvg(sourceOf(d, 200), { kind: 'layout', layout }, await plotOptionsWithFonts());
    const svg = output.join('');
    expect(svg).toContain('width="420mm" height="297mm" viewBox="0 0 420 297"');
    expect(svg).toContain('data-layer="Walls"');
    expect(svg).toContain('<clipPath');
    expect(svg).toMatch(/<path d="M185 [\d.]+L235 /);
    expect(notes.unsupported).toEqual([]);
  });
});
