// pdf.js's legacy build in Node, on invented PDFs. Real canvases are tried in headless Chromium (see the report), not here.
import { fileURLToPath } from 'node:url';
import * as legacy from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildLineIndex } from './line-index';
import { grayImage, layerObject, layersCatalog, makePdf } from './make-pdf.testing';
import { openPdf, type PdfFile } from './pdf-file';
import type { PdfjsModule } from './pdfjs-loader';

const pdfjsFolder = fileURLToPath(new URL('../../../../node_modules/pdfjs-dist/', import.meta.url));
const assets = {
  workerUrl: new URL(`file:///${pdfjsFolder.replace(/\\/g, '/')}legacy/build/pdf.worker.mjs`).href,
  wasmUrl: `${pdfjsFolder}wasm/`,
  cMapUrl: `${pdfjsFolder}cmaps/`,
  standardFontDataUrl: `${pdfjsFolder}standard_fonts/`,
  iccUrl: `${pdfjsFolder}iccs/`,
};
const pdfjs = legacy as unknown as PdfjsModule;
const open = (bytes: Uint8Array): Promise<PdfFile> => openPdf(bytes, { assets, pdfjs });

const files: PdfFile[] = [];
const opened = async (bytes: Uint8Array): Promise<PdfFile> => {
  const file = await open(bytes);
  files.push(file);
  return file;
};
afterAll(async () => {
  for (const file of files) await file.destroy();
});

describe('openPdf: pages and layers', () => {
  it('gives the size, rotation and box of each page', async () => {
    const file = await opened(
      makePdf({
        pages: [
          { content: '0 0 m 10 10 l S', mediaBox: [0, 0, 600, 400] },
          { content: '0 0 m 10 10 l S', mediaBox: [0, 0, 600, 400], rotate: 90, cropBox: [100, 50, 500, 350] },
        ],
      }),
    );
    expect(file.pageCount).toBe(2);
    const first = (await file.openPage(0)).info;
    expect(first).toMatchObject({ width: 600, height: 400, rotation: 0, box: [0, 0, 600, 400], userUnit: 1 });
    const second = (await file.openPage(1)).info;
    expect(second).toMatchObject({ width: 300, height: 400, rotation: 90, box: [100, 50, 500, 350] });
  });

  it('lists the layers with their default state', async () => {
    const file = await opened(
      makePdf({
        pages: [{ content: '/OC /A BDC 0 0 m 1 1 l S EMC', resources: '/Properties << /A 100 0 R >>' }],
        objects: [layerObject(100, 'Walls'), layerObject(101, 'Hidden one')],
        catalog: layersCatalog([100, 101], [101]),
      }),
    );
    expect(file.layers.map((l) => [l.name, l.visibleByDefault])).toEqual([
      ['Walls', true],
      ['Hidden one', false],
    ]);
  });
});

describe('page lines', () => {
  const content = [
    '1 0 0 RG',
    '0 0 m 100 0 l S',
    // a rectangle: four edges
    '10 10 50 50 re S',
    // a curve
    '0 100 m 30 150 70 150 100 100 c S',
    // a form-like transform: translated by 200
    'q 1 0 0 1 200 0 cm 0 0 m 0 30 l S Q',
    // a clip to 0..40: only the part of the line inside it stays
    'q 300 0 40 40 re W n 290 20 m 360 20 l S Q',
    // invisible: alpha 0
    'q /G0 gs 0 300 m 100 300 l S Q',
    // a path painted with nothing
    '0 400 m 100 400 l n',
  ].join('\n');
  const pdf = makePdf({
    pages: [{ content, mediaBox: [0, 0, 595, 842], resources: '/ExtGState << /G0 << /CA 0 /ca 0 >> >>' }],
  });

  it('collects the visible segments, cut by the clip, as chords', async () => {
    const page = await (await opened(pdf)).openPage(0);
    const set = await page.lines({ curveTolerance: 1 });
    expect(set.stats.truncated).toBe(false);
    const segments = [...Array(set.count).keys()].map((i) => Array.from(set.lines.subarray(i * 4, i * 4 + 4)));
    // The first line, 4 rectangle edges, the transformed line, the clipped line.
    expect(segments).toContainEqual([0, 0, 100, 0]);
    expect(segments).toContainEqual([200, 0, 200, 30]);
    expect(segments).toContainEqual([300, 20, 340, 20]);
    // Nothing of the invisible lines.
    expect(segments.some((s) => s[1] === 300)).toBe(false);
    expect(segments.some((s) => s[1] === 400)).toBe(false);
    // The rectangle's four edges.
    expect(segments.filter((s) => s[0] >= 10 && s[2] <= 60 && s[1] >= 10 && s[3] <= 60).length).toBe(4);
    // The curve became chords that start and end on it.
    const chords = segments.filter((s) => s[1] >= 100 && s[1] <= 160 && s[3] >= 100 && s[3] <= 160);
    expect(chords.length).toBeGreaterThan(1);
    expect(set.stats.hidden).toBeGreaterThanOrEqual(1);
  });

  it('keeps a curve whole in bezier mode and finds lines by box', async () => {
    const page = await (await opened(pdf)).openPage(0);
    const set = await page.lines({ curves: 'bezier' });
    expect(set.curveCount).toBe(1);
    expect(Array.from(set.curves)).toEqual([0, 100, 30, 150, 70, 150, 100, 100]);
    const index = page.buildLineIndex(set);
    expect(index.count).toBe(set.count);
    const near = index.near(50, 1, 3);
    expect(near[0]?.distance).toBeCloseTo(1, 5);
    expect(near[0] && Array.from(set.lines.subarray(near[0].id * 4, near[0].id * 4 + 4))).toEqual([0, 0, 100, 0]);
    expect(index.near(1000, 1000, 5)).toEqual([]);
  });

  it('turns with the page box: the origin is the box corner', async () => {
    const page = await (
      await opened(makePdf({ pages: [{ content: '150 100 m 250 100 l S', mediaBox: [0, 0, 600, 400], cropBox: [100, 50, 500, 350] }] }))
    ).openPage(0);
    const set = await page.lines();
    expect(Array.from(set.lines)).toEqual([50, 50, 150, 50]);
  });

  it('leaves out a layer that is off, and follows setLayerVisible', async () => {
    const file = await opened(
      makePdf({
        pages: [
          {
            content: ['/OC /A BDC 0 0 m 100 0 l S EMC', '/OC /B BDC 0 10 m 100 10 l S EMC', '0 20 m 100 20 l S'].join('\n'),
            resources: '/Properties << /A 100 0 R /B 101 0 R >>',
          },
        ],
        objects: [layerObject(100, 'A'), layerObject(101, 'B')],
        catalog: layersCatalog([100, 101], [101]),
      }),
    );
    const page = await file.openPage(0);
    const countOf = async (): Promise<number> => (await page.lines()).count;
    expect(await countOf()).toBe(2);
    file.setLayerVisible(file.layers[1].id, true);
    expect(await countOf()).toBe(3);
    file.setLayerVisible(file.layers[0].id, false);
    expect(await countOf()).toBe(2);
  });
});

describe('page classification', () => {
  const pageWith = (content: string, extra = ''): Uint8Array =>
    makePdf({
      pages: [{ content, mediaBox: [0, 0, 600, 800], resources: `/XObject << /Im1 100 0 R >> ${extra}` }],
      objects: [grayImage(100, 8, 8)],
    });

  it('calls a page that is one picture a scan, with the picture\'s place', async () => {
    const page = await (await opened(pageWith('q 600 0 0 800 0 0 cm /Im1 Do Q'))).openPage(0);
    const result = await page.classify();
    expect(result.kind).toBe('scan');
    if (result.kind === 'scan') {
      expect(result.picture.matrix).toEqual([600, 0, 0, 800, 0, 0]);
      expect([result.picture.pixelWidth, result.picture.pixelHeight]).toEqual([8, 8]);
      expect(result.picture.kind).toBe('image');
      expect(result.picture.coverage).toBeCloseTo(1, 6);
    }
  });

  it('keeps a picture with a few frame lines a scan, and a drawn page drawn', async () => {
    const frame = 'q 600 0 0 800 0 0 cm /Im1 Do Q 10 10 580 780 re S';
    expect((await (await (await opened(pageWith(frame))).openPage(0)).classify()).kind).toBe('scan');
    const busy = Array.from({ length: 100 }, (_, i) => `${i} 0 m ${i} 50 l S`).join('\n');
    const drawn = await (await (await opened(pageWith(`q 600 0 0 800 0 0 cm /Im1 Do Q ${busy}`))).openPage(0)).classify();
    expect(drawn).toEqual({ kind: 'drawn', reason: 'other-content' });
    expect(await (await (await opened(pageWith('q 50 0 0 50 0 0 cm /Im1 Do Q'))).openPage(0)).classify()).toEqual({ kind: 'drawn', reason: 'small-picture' });
    expect(await (await (await opened(pageWith(busy))).openPage(0)).classify()).toEqual({ kind: 'drawn', reason: 'no-picture' });
  });
});

describe('the 100,000 lines of the budget, through pdf.js', () => {
  it('reads a page of 100,000 lines and indexes it', async () => {
    const n = 100_000;
    const parts: string[] = [];
    for (let i = 0; i < n; i++) {
      const x = (i % 400) * 1.4;
      const y = Math.floor(i / 400) * 3;
      parts.push(`${x.toFixed(2)} ${y} m ${(x + 1).toFixed(2)} ${y + 1} l S`);
    }
    const file = await opened(makePdf({ pages: [{ content: parts.join('\n'), mediaBox: [0, 0, 600, 800] }] }));
    const page = await file.openPage(0);
    const t0 = performance.now();
    const set = await page.lines();
    const walkMs = performance.now() - t0;
    expect(set.count).toBe(n);
    const index = buildLineIndex(set.lines);
    expect(index.near(0.5, 0.5, 0.2).length).toBeGreaterThan(0);
    // Reported in the build report; the bound is generous so that a slow machine does not fail it.
    console.info(`100,000 lines through pdf.js: operator list and walk ${walkMs.toFixed(0)} ms (Node, legacy build)`);
    expect(walkMs).toBeLessThan(30_000);
  }, 60_000);
});
