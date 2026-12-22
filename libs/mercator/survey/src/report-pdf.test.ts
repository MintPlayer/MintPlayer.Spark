import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadPdfJs, openPdf, pageText } from '../../pdf/src/testing/pdfjs';
import type { Report } from './report';
import { reportPdf } from './report-pdf';

// A report as a PDF (docs/mercator_field_notes_PRD.md D52), read back with pdf.js. Made-up texts, in the font the app writes it in.

const font = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../../apps/Mercator/Mercator/ClientApp/public/fonts/liberation/${name}`, import.meta.url)));
const fonts = { regular: font('LiberationSans-Regular.ttf'), bold: font('LiberationSans-Bold.ttf') };

// pdf.js's first load takes seconds (5.7 s here), as in the plot library's tests: before the clock of a test starts.
beforeAll(() => loadPdfJs(), 60_000);

async function read(report: Report): Promise<{ pages: string[]; outline: string[] }> {
  const doc = await openPdf(new Uint8Array(await (await reportPdf(report, fonts, { pageOf: (page, pages) => `page ${page} of ${pages}` })).arrayBuffer()));
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) pages.push((await pageText(doc, i)).join(' '));
  const outline = ((await doc.getOutline()) ?? []).map((item) => item.title);
  return { pages, outline };
}

describe('a report as a PDF', () => {
  it('writes the title, the facts, each table with its heads and the remarks, with a bookmark per table', async () => {
    const { pages, outline } = await read({
      title: 'Report of the job Street',
      facts: [
        ['Drawing', 'Made up'],
        ['Note', 'Rain after noon'],
      ],
      tables: [{ title: 'Stations', columns: [{ label: 'Station' }, { label: 'Height', right: true }], rows: [['S1', '1.512 m']] }],
      remarks: ['Made with Mercator.'],
    });
    expect(pages).toHaveLength(1);
    for (const text of ['Report of the job Street', 'Drawing', 'Made up', 'Rain after noon', 'Stations', 'Station', 'Height', 'S1', '1.512 m', 'Made with Mercator.', 'page 1 of 1']) {
      expect(pages[0]).toContain(text);
    }
    expect(outline).toEqual(['Stations']);
  });

  it('goes on to the next page with the column heads, and cuts what is too wide for the page', async () => {
    const rows = Array.from({ length: 150 }, (_, i) => [`P${i + 1}`, 'x'.repeat(i === 0 ? 400 : 3)]);
    const { pages } = await read({ title: 'Long', facts: [], tables: [{ title: 'Points', columns: [{ label: 'Number' }, { label: 'Remark' }], rows }], remarks: [] });
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[1]).toContain('Number');
    expect(pages[1]).toContain('Remark');
    expect(pages.at(-1)).toContain('P150');
    // The 400 characters didn't fit: they end in an ellipsis.
    expect(pages[0]).toContain('…');
    expect(pages[0]).not.toContain('x'.repeat(400));
  });
});
