import type { DrawingFilesService } from './drawing-files.service';

// The Trimble job a drawing's points were read from, kept with the drawing (docs/mercator_field_scans_PRD.md D32): the server empties its
// login and its properties before it stores it, and only whoever may edit the drawing sees it. Upload on My drawings, a project made of a
// survey and the import window in a drawing keep it the same way.

/** What became of the job: sent now, or the drawing had it already. */
export type JobKept = 'kept' | 'had';

/** Keeps `job` with the drawing, unless the drawing has a job of that name and size already. A refusal fails with the user's sentence. */
export async function keepJob(files: DrawingFilesService, drawingKey: string, job: Blob, name: string): Promise<JobKept> {
  const { files: present } = await files.list(drawingKey);
  if (present.some((file) => file.kind === 'job' && file.name === name && file.bytes === job.size)) return 'had';
  await files.upload(drawingKey, job, name);
  return 'kept';
}
