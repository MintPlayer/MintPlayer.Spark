import { clipsOf } from '../../images/clip-frames';
import type { ImageExportRequest, ImageExportResponse } from '../../images/image-export-types';
import { imageFailureOf, previewImageExport, runImageExport } from './image-export-run';
import { openForPlot, type PlotHost } from './plot-source';

// The drawing's worker answers the image export's messages here (docs/mercator_image_icon_export_PRD.md D7): one preview at a time (a newer
// one stops the older), and an export with its cancel. The worker's message listener calls `handle` for every `isImageExportRequest` message.

export class ImageExportWorker {
  private readonly running = new Map<number, AbortController>();
  private previewing: { id: number; controller: AbortController } | null = null;

  /** Answers one request about the open drawing. `host` is made when it is needed; `post` sends to the page. */
  handle(request: ImageExportRequest, host: () => PlotHost | null, post: (response: ImageExportResponse) => void): void {
    if (request.type === 'imageCancel') {
      this.running.get(request.id)?.abort();
      if (this.previewing?.id === request.id) this.previewing.controller.abort();
      return;
    }
    const opened = host();
    if (opened === null) return;
    if (request.type === 'imageClips') {
      post({ type: 'imageClipList', clips: clipsOf(openForPlot(opened).document) });
      return;
    }
    const controller = new AbortController();
    if (request.type === 'imagePreview') {
      this.previewing?.controller.abort();
      this.previewing = { id: request.id, controller };
      void this.preview(request, opened, controller, post);
      return;
    }
    this.running.set(request.id, controller);
    void this.export(request, opened, controller, post);
  }

  private async preview(request: Extract<ImageExportRequest, { type: 'imagePreview' }>, host: PlotHost, controller: AbortController, post: (response: ImageExportResponse) => void): Promise<void> {
    try {
      const result = await previewImageExport(host, request.job, { signal: controller.signal });
      if (!controller.signal.aborted) post({ type: 'imagePreviewed', id: request.id, ...result });
    } catch (error) {
      const failure = imageFailureOf(error, controller.signal);
      // A preview that was replaced says nothing: the page is already waiting for the newer one.
      if (!(failure.cancelled && this.previewing?.id !== request.id)) post({ type: 'imageFailed', id: request.id, ...failure });
    } finally {
      if (this.previewing?.id === request.id) this.previewing = null;
    }
  }

  private async export(request: Extract<ImageExportRequest, { type: 'imageExport' }>, host: PlotHost, controller: AbortController, post: (response: ImageExportResponse) => void): Promise<void> {
    try {
      const result = await runImageExport(host, request.job, {
        signal: controller.signal,
        progress: (p) => post({ type: 'imageProgress', id: request.id, ...p }),
      });
      post({ type: 'imageDone', id: request.id, ...result });
    } catch (error) {
      post({ type: 'imageFailed', id: request.id, ...imageFailureOf(error, controller.signal) });
    } finally {
      this.running.delete(request.id);
    }
  }
}
