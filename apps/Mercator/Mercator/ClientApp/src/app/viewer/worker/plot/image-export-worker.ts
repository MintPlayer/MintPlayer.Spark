import type { PlotNotes } from '@mintplayer/mercator-plot';
import type { ClipInfo, ImageExportFile, ImageExportJob, ImageExportRequest, ImageExportResponse, ImagePreviewRow } from '../../images/image-export-types';
import { imageFailureOf, type ImageJobHooks } from '../../images/image-files';

// A worker answers the image export's messages here (docs/mercator_image_icon_export_PRD.md D7): one preview at a time (a newer one stops
// the older), and an export with its cancel. The worker's message listener calls `handle` for every `isImageExportRequest` message.

/** What does the work: `jobsOfDrawing` for an open drawing, or a project's own. */
export interface ImageJobs {
  clips(): readonly ClipInfo[];
  preview(job: ImageExportJob, hooks: ImageJobHooks): Promise<{ readonly rows: readonly ImagePreviewRow[]; readonly fps: number | null }>;
  run(job: ImageExportJob, hooks: ImageJobHooks): Promise<{ readonly files: readonly ImageExportFile[]; readonly snippet: string | null; readonly notes: PlotNotes }>;
}

export class ImageExportWorker {
  private readonly running = new Map<number, AbortController>();
  private previewing: { id: number; controller: AbortController } | null = null;

  /** Answers one request. `jobs` are made when they are needed, and null while no drawing is open; `post` sends to the page. */
  handle(request: ImageExportRequest, jobs: () => ImageJobs | null, post: (response: ImageExportResponse) => void): void {
    if (request.type === 'imageCancel') {
      this.running.get(request.id)?.abort();
      if (this.previewing?.id === request.id) this.previewing.controller.abort();
      return;
    }
    const opened = jobs();
    if (opened === null) return;
    if (request.type === 'imageClips') {
      post({ type: 'imageClipList', clips: opened.clips() });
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

  private async preview(request: Extract<ImageExportRequest, { type: 'imagePreview' }>, jobs: ImageJobs, controller: AbortController, post: (response: ImageExportResponse) => void): Promise<void> {
    try {
      const result = await jobs.preview(request.job, { signal: controller.signal });
      if (!controller.signal.aborted) post({ type: 'imagePreviewed', id: request.id, ...result });
    } catch (error) {
      const failure = imageFailureOf(error, controller.signal);
      // A preview that was replaced says nothing: the page is already waiting for the newer one.
      if (!(failure.cancelled && this.previewing?.id !== request.id)) post({ type: 'imageFailed', id: request.id, ...failure });
    } finally {
      if (this.previewing?.id === request.id) this.previewing = null;
    }
  }

  private async export(request: Extract<ImageExportRequest, { type: 'imageExport' }>, jobs: ImageJobs, controller: AbortController, post: (response: ImageExportResponse) => void): Promise<void> {
    try {
      const result = await jobs.run(request.job, {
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
