/// <reference lib="webworker" />
import { emptyNotes } from '@mintplayer/mercator-plot/settings';
import { ImageExportWorker, type ImageJobs } from '../worker/plot/image-export-worker';
import type { ImageExportRequest, ImageExportResponse } from './image-export-types';
import { cameraPictures, checkImageJob, stillFiles, stillPreview } from './image-files';

// The image export of a project (docs/mercator_3d_views_PRD.md D8, D9): it has no drawing of its own, so every image is a camera's picture that
// the page made. What is left is writing the files, away from the page.

const jobs: ImageJobs = {
  clips: () => [],
  preview: async (job, hooks) => {
    checkImageJob(job, []);
    return { rows: await stillPreview(job, cameraPictures(job), hooks), fps: null };
  },
  run: async (job, hooks) => {
    checkImageJob(job, []);
    return { ...(await stillFiles(job, cameraPictures(job), hooks)), notes: emptyNotes() };
  },
};

const worker = new ImageExportWorker();
addEventListener('message', ({ data }: MessageEvent<ImageExportRequest>) => worker.handle(data, () => jobs, (response: ImageExportResponse) => postMessage(response)));
