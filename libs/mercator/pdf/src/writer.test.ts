import { describe, expect, it } from 'vitest';
import { partsToBytes, PdfWriter } from './index';
import { checkStructure } from './testing/structure';
import { openPdf, operatorCounts, pageText } from './testing/pdfjs';

const created = new Date(Date.UTC(2026, 11, 14, 10, 30, 0));

async function build(make: (writer: PdfWriter) => Promise<void> | void, options: ConstructorParameters<typeof PdfWriter>[0] = {}): Promise<Uint8Array> {
  const writer = new PdfWriter({ title: 'Test', creationDate: created, ...options });
  await make(writer);
  return partsToBytes(await writer.finish());
}

describe('PdfWriter basics', () => {
  it('writes a sound file with the info, XMP and one page', async () => {
    const bytes = await build(async (writer) => {
      const page = writer.beginPage({ width: 200, height: 100 });
      page.setStrokeColor([255, 0, 0]);
      page.setLineWidth(2);
      page.moveTo(0, 0);
      page.lineTo(200, 100);
      page.stroke();
      await page.end();
    }, { title: 'Plan \u00e9\u00e8', author: 'A (B)', creator: 'Test creator', subject: 'S', keywords: 'k1, k2', language: 'nl-BE' });
    const report = checkStructure(bytes);
    expect(report.problems).toEqual([]);
    expect(report.pages).toHaveLength(1);
    const doc = await openPdf(bytes);
    expect(doc.numPages).toBe(1);
    const meta = await doc.getMetadata();
    const info = meta.info as Record<string, string>;
    expect(info['Title']).toBe('Plan \u00e9\u00e8');
    expect(info['Author']).toBe('A (B)');
    expect(info['Creator']).toBe('Test creator');
    expect(info['CreationDate']).toBe('D:20261214103000Z');
    expect(meta.metadata?.get('dc:title')).toBe('Plan \u00e9\u00e8');
    expect(meta.metadata?.get('xmp:creatortool')).toBe('Test creator');
    expect(meta.metadata?.get('xmp:createdate')).toBe('2026-12-14T10:30:00Z');
    const page = await doc.getPage(1);
    expect(page.view).toEqual([0, 0, 200, 100]);
  });

  it('is reproducible: the same input gives the same bytes', async () => {
    const make = async (): Promise<Uint8Array> =>
      build(async (writer) => {
        const layer = writer.addLayer({ name: 'L' });
        const page = writer.beginPage({ width: 100, height: 100 });
        page.useLayer(layer);
        page.setOpacity(0.5);
        page.rect(1, 1, 50, 50);
        page.fill();
        await page.end();
      });
    expect(Buffer.from(await make()).equals(Buffer.from(await make()))).toBe(true);
  });

  it('writes pages of different sizes, in the order they were begun', async () => {
    const bytes = await build(async (writer) => {
      const a = writer.beginPage({ width: 100, height: 50 });
      const b = writer.beginPage({ width: 2383.94, height: 3370.39 });
      const c = writer.beginPage({ width: 8645.67, height: 1683.78 });
      // ended in another order than begun
      await c.end();
      await a.end();
      await b.end();
    });
    expect(checkStructure(bytes).problems).toEqual([]);
    const doc = await openPdf(bytes);
    const sizes: number[][] = [];
    for (let i = 1; i <= 3; i++) {
      const view = (await doc.getPage(i)).view;
      sizes.push([view[2] as number, view[3] as number]);
    }
    expect(sizes).toEqual([
      [100, 50],
      [2383.94, 3370.39],
      [8645.67, 1683.78],
    ]);
  });

  it('gives a page above 14,400 points a UserUnit that keeps its real size', async () => {
    let unit = 0;
    let width = 0;
    const bytes = await build(async (writer) => {
      const page = writer.beginPage({ width: 28346.46, height: 2834.65 });
      unit = page.userUnit;
      width = page.width;
      page.rect(0, 0, page.width, page.height);
      page.stroke();
      await page.end();
    });
    expect(unit).toBe(2);
    expect(width).toBeLessThanOrEqual(14400);
    expect(checkStructure(bytes).problems).toEqual([]);
    const page = await (await openPdf(bytes)).getPage(1);
    expect(page.userUnit).toBe(2);
    const viewport = page.getViewport({ scale: 1 });
    expect(viewport.width).toBeCloseTo(28346.46, 0);
    expect(viewport.height).toBeCloseTo(2834.65, 0);
  });

  it('refuses to draw after a page ended, and to finish with an open page', async () => {
    const writer = new PdfWriter({});
    const page = writer.beginPage({ width: 10, height: 10 });
    await page.end();
    expect(() => page.moveTo(1, 1)).toThrow(/ended/);
    writer.beginPage({ width: 10, height: 10 });
    await expect(writer.finish()).rejects.toThrow(/not ended/);
  });

  it('writes coordinates as short as the precision allows', async () => {
    const writer = new PdfWriter({ precision: 1 });
    const page = writer.beginPage({ width: 100, height: 100 });
    page.moveTo(1.04, -0.04);
    page.lineTo(2.25, 3);
    page.stroke();
    await page.end();
    const bytes = await partsToBytes(await writer.finish());
    const content = await firstContent(bytes);
    expect(content).toContain('1 0 m');
    expect(content).toContain('2.3 3 l');
  });

  it('keeps q/Q balanced even when the caller does not close them, and closes layers inside a save', async () => {
    const bytes = await build(async (writer) => {
      const layer = writer.addLayer({ name: 'A' });
      const page = writer.beginPage({ width: 100, height: 100 });
      page.save();
      page.beginLayer(layer);
      page.rect(0, 0, 10, 10);
      page.stroke();
      page.restore(); // closes the layer
      page.save(); // never restored
      await page.end();
    });
    expect(checkStructure(bytes).problems).toEqual([]);
  });
});

async function firstContent(bytes: Uint8Array): Promise<string> {
  const { inflateSync } = await import('node:zlib');
  const text = Buffer.from(bytes).toString('latin1');
  const match = /\/Contents \[(\d+) 0 R/.exec(text);
  const num = Number(match?.[1]);
  const start = text.indexOf(`\n${num} 0 obj\n`);
  const streamAt = text.indexOf('stream\n', start) + 7;
  const length = Number(/\/Length (\d+)/.exec(text.substring(start, streamAt))?.[1]);
  return inflateSync(bytes.subarray(streamAt, streamAt + length)).toString('latin1');
}

describe('drawing through pdf.js', () => {
  it('reads the drawing operations of a page', async () => {
    const bytes = await build(async (writer) => {
      const page = writer.beginPage({ width: 300, height: 300 });
      page.setLineWidth(2);
      page.setLineCap('round');
      page.setLineJoin('bevel');
      page.setMiterLimit(4);
      page.setDash([5, 2], 1);
      page.setStrokeColor([10, 20, 30]);
      page.setFillColor(128);
      page.setOpacity(0.5, 0.25);
      page.moveTo(10, 10);
      page.lineTo(100, 10);
      page.curveTo(120, 10, 140, 30, 140, 50);
      page.closePath();
      page.fillAndStroke('evenodd');
      page.save();
      page.rect(0, 0, 50, 50);
      page.clip();
      page.moveTo(0, 0);
      page.lineTo(100, 100);
      page.stroke();
      page.restore();
      await page.end();
    });
    expect(checkStructure(bytes).problems).toEqual([]);
    const doc = await openPdf(bytes);
    const counts = await operatorCounts(doc, 1);
    expect(counts['setLineWidth']).toBe(1);
    expect(counts['setLineCap']).toBe(1);
    expect(counts['setLineJoin']).toBe(1);
    expect(counts['setMiterLimit']).toBe(1);
    expect(counts['setDash']).toBe(1);
    expect(counts['setGState']).toBe(1);
    expect(counts['clip']).toBe(1);
    expect(counts['save']).toBeGreaterThanOrEqual(1);
  });

  it('writes the same state change once, and again after restore', async () => {
    const writer = new PdfWriter({});
    const page = writer.beginPage({ width: 100, height: 100 });
    page.setLineWidth(3);
    page.setLineWidth(3);
    page.save();
    page.setLineWidth(5);
    page.restore();
    page.setLineWidth(3); // still 3 after the restore: nothing to write
    await page.end();
    const content = await firstContent(await partsToBytes(await writer.finish()));
    expect(content.match(/ w\n/g)).toHaveLength(2);
  });

  it('draws arcs as curves within the tolerance', async () => {
    const bytes = await build(async (writer) => {
      const page = writer.beginPage({ width: 200, height: 200 });
      page.arc(100, 100, 50, 0, Math.PI * 1.5, 0.05);
      page.stroke();
      page.circle(100, 100, 20);
      page.stroke();
      await page.end();
    });
    const content = await firstContent(bytes);
    // 270 degrees at 0.05: three 90-degree pieces are enough for r = 50 only if the error stays under 0.05
    expect(content.match(/ c\n/g)!.length).toBeGreaterThanOrEqual(3 + 4);
    expect((await operatorCounts(await openPdf(bytes), 1))['constructPath']).toBeGreaterThanOrEqual(1);
  });
});

describe('text', () => {
  it('puts hex text in a layer-free page and reads it back with pdf.js', async () => {
    // Fonts are tested in font.test.ts; here an invisible text must be found by a text search.
    const bytes = await build(async (writer) => {
      const page = writer.beginPage({ width: 300, height: 100 });
      page.invisibleText('Plan \u00e9 \u20ac \u2264 Stra\u00dfe', [10, 0, 0, 10, 20, 20], 150);
      await page.end();
    });
    expect(checkStructure(bytes).problems).toEqual([]);
    const doc = await openPdf(bytes);
    const items = await pageText(doc, 1);
    expect(items.join('')).toBe('Plan \u00e9 \u20ac \u2264 Stra\u00dfe');
    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    const placed = content.items as { width: number; transform: number[] }[];
    // stretched to the requested width, along the baseline
    expect(Math.max(...placed.map((i) => i.transform[4]! + i.width)) - 20).toBeCloseTo(150, 0);
    expect((placed[0] as { transform: number[] }).transform[4]).toBeCloseTo(20, 1);
    expect((placed[0] as { transform: number[] }).transform[5]).toBeCloseTo(20, 1);
  });
});
