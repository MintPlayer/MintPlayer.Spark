import type { Report } from '@mintplayer/mercator-survey';
import type { ViewRequest, ViewResponse } from '../view.protocol';

type Waiting = { readonly resolve: (pdf: Blob) => void; readonly reject: (error: Error) => void };

/**
 * Has the view worker write a report as a PDF (the job's report, docs/mercator_field_notes_PRD.md D52). The plot's PDF writer is there
 * already: written in the page, the page's build got a second writer, and two chunks of its PDF reader went out that nothing loads.
 */
export class ReportPdfHost {
  private readonly send: (request: Extract<ViewRequest, { type: 'reportPdf' }>) => void;
  private readonly waiting = new Map<number, Waiting>();
  private asked = 0;

  constructor(send: (request: Extract<ViewRequest, { type: 'reportPdf' }>) => void) {
    this.send = send;
  }

  /** The report as a PDF. `pageOf` is the text of a page's number: `{0}` the page, `{1}` how many. */
  write(report: Report, pageOf: string): Promise<Blob> {
    const seq = ++this.asked;
    return new Promise((resolve, reject) => {
      this.waiting.set(seq, { resolve, reject });
      this.send({ type: 'reportPdf', seq, report, pageOf });
    });
  }

  receive(message: Extract<ViewResponse, { type: 'reportPdfWritten' }>): void {
    const waiting = this.waiting.get(message.seq);
    this.waiting.delete(message.seq);
    if (message.pdf !== null) waiting?.resolve(message.pdf);
    else waiting?.reject(new Error(message.failed ?? ''));
  }
}
