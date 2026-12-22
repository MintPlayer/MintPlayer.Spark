import type { Report } from '@mintplayer/mercator-survey';
import type { ViewRequest } from '../view.protocol';
import { ReportPdfHost } from './report-pdf-host';

// The job's report is written in the view worker (docs/mercator_field_notes_PRD.md D52): each request gets its own answer.

const report: Report = { title: 'A job', facts: [], tables: [], remarks: [] };

describe('ReportPdfHost', () => {
  it('asks the worker with the report and the page text, and gives the file of the answer with the same number', async () => {
    const sent: Extract<ViewRequest, { type: 'reportPdf' }>[] = [];
    const host = new ReportPdfHost((request) => sent.push(request));
    const first = host.write(report, 'Page {0} of {1}');
    const second = host.write(report, 'Page {0} of {1}');
    expect(sent.map(({ seq, pageOf }) => [seq, pageOf])).toEqual([
      [1, 'Page {0} of {1}'],
      [2, 'Page {0} of {1}'],
    ]);
    expect(sent[0].report).toBe(report);
    const pdf = new Blob(['%PDF'], { type: 'application/pdf' });
    host.receive({ type: 'reportPdfWritten', seq: 2, pdf, failed: null });
    host.receive({ type: 'reportPdfWritten', seq: 1, pdf: null, failed: 'no font' });
    await expect(second).resolves.toBe(pdf);
    await expect(first).rejects.toThrow('no font');
  });
});
