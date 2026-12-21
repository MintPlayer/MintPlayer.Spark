import { InjectionToken } from '@angular/core';
import type { SurveyDrawingRequest, SurveyDrawingResponse, SurveyDrawn } from './survey-drawing';

/** Draws a survey: in a worker, and in the specs, which have none, on the spot. Fails with the worker's reason; null when the points are refused. */
export type SurveyDrawer = (request: SurveyDrawingRequest, signal?: AbortSignal) => Promise<SurveyDrawn | null>;

export const SURVEY_DRAWER = new InjectionToken<SurveyDrawer>('SurveyDrawer', { providedIn: 'root', factory: () => drawInWorker });

/** One worker per survey: a list of 50,000 points takes seconds, and a cancelled upload ends it. */
function drawInWorker(request: SurveyDrawingRequest, signal?: AbortSignal): Promise<SurveyDrawn | null> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./survey-drawing.worker', import.meta.url), { type: 'module' });
  let stop = (): void => undefined;
  return new Promise<SurveyDrawn | null>((resolve, reject) => {
    stop = () => reject(signal!.reason);
    signal?.addEventListener('abort', stop, { once: true });
    worker.onmessage = ({ data }: MessageEvent<SurveyDrawingResponse>) => {
      if (data.drawn !== null) resolve(data.drawn);
      else if (data.error === null) resolve(null);
      else reject(new Error(data.error));
    };
    // A worker that dies says nothing more: its memory ran out, or a deploy took its file away while this page was open.
    worker.onerror = (event) => reject(new Error(event.message));
    worker.postMessage(request);
  }).finally(() => {
    signal?.removeEventListener('abort', stop);
    worker.terminate();
  });
}
