import type { PlotRequest, PlotResponse } from '../../plot/plot-types';
import { drawingInfoOf, failureOf, previewSheet, runPlot } from './plot-run';
import { openForPlot, type PlotHost } from './plot-source';

// The drawing's worker answers the plot's messages here (annotation PRD D13, M7): one preview at a time (a newer one stops the older),
// and any number of plots, each with a cancel. The worker's message listener calls `handle` for every `isPlotRequest` message; the
// drawing's other messages are untouched. A plot or preview runs in steps (the plot library yields), so the worker keeps answering.

export class PlotWorker {
  private readonly running = new Map<number, AbortController>();
  private previewing: { id: number; controller: AbortController } | null = null;

  /** Answers one request about the open drawing. `host` is made when it is needed; `post` sends to the page. */
  handle(request: PlotRequest, host: () => PlotHost | null, post: (response: PlotResponse) => void): void {
    if (request.type === 'plotCancel') {
      this.running.get(request.id)?.abort();
      if (this.previewing?.id === request.id) this.previewing.controller.abort();
      return;
    }
    const opened = host();
    if (opened === null) return;
    if (request.type === 'plotOpen') {
      post({ type: 'plotInfo', info: drawingInfoOf(openForPlot(opened).document, opened.drawingScale()) });
      return;
    }
    const controller = new AbortController();
    if (request.type === 'plotPreview') {
      // An older preview is not wanted any more.
      this.previewing?.controller.abort();
      this.previewing = { id: request.id, controller };
      void this.preview(request, opened, controller, post);
      return;
    }
    this.running.set(request.id, controller);
    void this.plot(request, opened, controller, post);
  }

  private async preview(request: Extract<PlotRequest, { type: 'plotPreview' }>, host: PlotHost, controller: AbortController, post: (response: PlotResponse) => void): Promise<void> {
    try {
      const result = await previewSheet(host, request.job, request.index, { signal: controller.signal });
      if (!controller.signal.aborted) post({ type: 'plotPreviewed', id: request.id, ...result });
    } catch (error) {
      const failure = failureOf(error, controller.signal);
      // A preview that was replaced says nothing: the page is already waiting for the newer one.
      if (!(failure.cancelled && this.previewing?.id !== request.id)) post({ type: 'plotFailed', id: request.id, ...failure });
    } finally {
      if (this.previewing?.id === request.id) this.previewing = null;
    }
  }

  private async plot(request: Extract<PlotRequest, { type: 'plot' }>, host: PlotHost, controller: AbortController, post: (response: PlotResponse) => void): Promise<void> {
    try {
      const result = await runPlot(host, request.job, {
        signal: controller.signal,
        progress: (p) => post({ type: 'plotProgress', id: request.id, ...p }),
      });
      post({ type: 'plotDone', id: request.id, ...result });
    } catch (error) {
      post({ type: 'plotFailed', id: request.id, ...failureOf(error, controller.signal) });
    } finally {
      this.running.delete(request.id);
    }
  }
}
