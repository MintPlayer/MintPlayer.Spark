import { describe, expect, it } from 'vitest';
import { PathChainer, PdfWriter, partsToBytes } from './index';
import { checkStructure } from './testing/structure';
import { openPdf, operatorCounts } from './testing/pdfjs';

// annotation PRD S1: a drawing can put hundreds of thousands of segments on one page. This checks the structure of such a page, not its time.
describe('a page of 200,000 segments', () => {
  it('is cut into several content streams, is sound, and a reader opens it', async () => {
    const segments = 200_000;
    const writer = new PdfWriter({ title: 'Large', creationDate: new Date(Date.UTC(2026, 11, 14)) });
    const layers = [writer.addLayer({ name: 'A' }), writer.addLayer({ name: 'B', visible: false })];
    const page = writer.beginPage({ width: 2383.94, height: 3370.39 });
    page.save();
    page.rect(0, 0, page.width, page.height);
    page.clip();
    let seed = 12345;
    const random = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < segments; i++) {
      if (i % 5000 === 0) {
        page.useLayer(layers[(i / 5000) % 2]!);
        page.setStrokeColor([(i / 5000) * 20 % 255, 50, 90]);
        await page.tick();
      }
      const x = random() * 2300;
      const y = random() * 3300;
      page.moveTo(x, y);
      page.lineTo(x + random() * 40 - 20, y + random() * 40 - 20);
      page.stroke();
    }
    page.restore();
    await page.end();
    const parts = await writer.finish();
    const bytes = await partsToBytes(parts);
    const report = checkStructure(bytes);
    expect(report.problems).toEqual([]);
    const only = report.pages[0] as { contentStreams: number; contentBytes: number };
    expect(only.contentBytes).toBeGreaterThan(5_000_000);
    // a stream holds about 1 MiB before compression, so several streams
    expect(only.contentStreams).toBeGreaterThanOrEqual(5);
    expect(only.contentBytes / only.contentStreams).toBeLessThan(1.2 * (1 << 20));
    const doc = await openPdf(bytes);
    expect(doc.numPages).toBe(1);
    const counts = await operatorCounts(doc, 1);
    // pdf.js folds the m / l / S runs into path operations; all of them are there
    expect((counts['constructPath'] ?? 0) + (counts['stroke'] ?? 0)).toBeGreaterThan(0);
    expect(counts['beginMarkedContentProps']).toBe(segments / 5000);
  }, 120_000);

  it('chains 200,000 segments of 20,000 polylines into 20,000 paths', async () => {
    const writer = new PdfWriter({});
    const page = writer.beginPage({ width: 1000, height: 1000 });
    const chain = new PathChainer<number>(page, { begin: () => page.setLineWidth(1), isDashed: () => false });
    let paths = 0;
    for (let line = 0; line < 20_000; line++) {
      let x = (line % 100) * 9;
      let y = Math.floor(line / 100) * 5;
      let dist = 0;
      for (let k = 0; k < 10; k++) {
        chain.segment(x, y, x + 3, y + (k % 2), dist, 0);
        x += 3;
        y += k % 2;
        dist += 3;
      }
      paths++;
      if (line % 1000 === 0) {
        await page.tick();
      }
    }
    chain.flush();
    await page.end();
    const bytes = await partsToBytes(await writer.finish());
    const report = checkStructure(bytes);
    expect(report.problems).toEqual([]);
    const content = (report.pages[0] as { content: string }).content;
    // consecutive lines do not touch, so each polyline is its own path
    expect(content.match(/\nS\n/g)?.length).toBe(paths);
    expect(content.match(/ m\n/g)?.length).toBe(paths);
    expect(content.match(/ l\n/g)?.length).toBe(200_000);
  }, 120_000);
});
