import { decodeText, detectEncoding, isJobFile, isJobXmlVersionOf, isNewerJobVersion } from '@mintplayer/mercator-formats';
import type { DrawingFilesService } from './drawing-files.service';
import type { DrawingFileInfo } from './file-types';

// The Trimble job a drawing's points were read from, kept with the drawing (docs/mercator_field_scans_PRD.md D32): the server empties its
// login and its properties before it stores it, and only whoever may edit the drawing sees it. Upload on My drawings, a project made of a
// survey and the import window in a drawing keep it the same way.
//
// Each job is a source (docs/mercator_field_notes_PRD.md D42): the browser gives it its id when it reads it, so every point it draws names
// its source and its record before the file is kept. A job measured further is a newer version of the source it was (S31): its file is kept
// beside the earlier one under the same source, and the newest counts. A JobXML is a source as well (D53): the server keeps it written anew,
// without what could be personal, so it is told by its records (`isJobXmlVersionOf`), never by its bytes. A JobXML and the `.job` it was
// written from are two sources.

/** What became of the job: sent now, or the drawing had it already. */
export type JobKept = 'kept' | 'had';

/** A new source's id: 32 lower-case hexadecimal digits, as the server takes it. */
export const newSourceId = (): string => crypto.randomUUID().replaceAll('-', '');

/** The kinds of file a source is: a `.job`, and a JobXML. */
const SOURCE_KINDS: ReadonlySet<string> = new Set(['job', 'jobxml']);

/** The drawing's kept jobs, newest first. */
const keptJobs = (files: readonly DrawingFileInfo[]): DrawingFileInfo[] =>
  files.filter((file) => SOURCE_KINDS.has(file.kind) && file.source !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

const xmlText = (bytes: Uint8Array): string => decodeText(bytes, detectEncoding(bytes));

const bytesOf = async (files: DrawingFilesService, drawingKey: string, file: DrawingFileInfo): Promise<Uint8Array> =>
  new Uint8Array(await (await files.download(drawingKey, file.id)).arrayBuffer());

/**
 * The source among the drawing's kept jobs that `bytes` is: the same file (by name and size, which emptying the login keeps), or a newer
 * version of one (S31). Null when the job is a source of its own. Downloads the kept jobs it compares with: they are a few hundred kB.
 */
export async function sourceOfJob(files: DrawingFilesService, drawingKey: string, bytes: Uint8Array, name: string): Promise<string | null> {
  const xml = !isJobFile(bytes);
  const kept = keptJobs((await files.list(drawingKey)).files).filter((file) => (file.kind === 'jobxml') === xml);
  const same = xml ? undefined : kept.find((file) => file.name === name && file.bytes === bytes.length);
  if (same !== undefined) return same.source;
  // The newest file of each source is the one a newer version holds: an older one is in it already.
  const newest = [...new Map(kept.reverse().map((file) => [file.source, file])).values()];
  for (const file of newest) {
    const earlier = await bytesOf(files, drawingKey, file);
    if (xml ? isJobXmlVersionOf(xmlText(earlier), xmlText(bytes)) : isNewerJobVersion(earlier, bytes)) return file.source;
  }
  return null;
}

/** Keeps `job` with the drawing as a version of `source`, unless the drawing has that file of the source already. A refusal fails with the user's sentence. */
export async function keepJob(files: DrawingFilesService, drawingKey: string, job: Blob, name: string, source: string): Promise<JobKept> {
  const { files: present } = await files.list(drawingKey);
  if (isJobFile(new Uint8Array(await job.slice(0, 64).arrayBuffer()))) {
    if (present.some((file) => file.kind === 'job' && file.source === source && file.name === name && file.bytes === job.size)) return 'had';
  } else {
    // A JobXML the source's newest file holds every record of is had already, whatever its bytes.
    const newest = newestOfSource(present, source);
    if (newest?.kind === 'jobxml' && isJobXmlVersionOf(xmlText(new Uint8Array(await job.arrayBuffer())), xmlText(await bytesOf(files, drawingKey, newest)))) return 'had';
  }
  await files.upload(drawingKey, job, name, { source });
  return 'kept';
}

/** The file that holds a source now: its newest. Null when the drawing keeps no file of it. */
export const newestOfSource = (files: readonly DrawingFileInfo[], source: string): DrawingFileInfo | null =>
  keptJobs(files).find((file) => file.source === source) ?? null;
