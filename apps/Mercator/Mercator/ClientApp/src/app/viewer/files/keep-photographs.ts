import { photographKey } from '@mintplayer/mercator-formats';
import type { DrawingFilesService } from './drawing-files.service';
import { FileError } from './file-types';

// The photographs of a job's folder, kept with its drawing (docs/mercator_field_notes_PRD.md D50): every one, under the job's source, so
// that a point's field data shows its own and the report can print them. They count in the account's storage like any picture.

/** How the photographs went: how many were sent, and each one that was refused, with why. */
export interface PhotographsKept {
  readonly kept: number;
  readonly refused: readonly { readonly name: string; readonly why: string }[];
}

/**
 * Sends each photograph the drawing doesn't have yet under `source` (by its name and size), one after the other: there can be hundreds, and
 * one at a time leaves the connection to the rest of the page. A refusal of one doesn't stop the others, but one for room stops them all.
 */
export async function keepPhotographs(
  files: DrawingFilesService,
  drawingKey: string,
  source: string,
  photographs: readonly File[],
  progress: (done: number, of: number) => void = () => undefined,
): Promise<PhotographsKept> {
  const { files: present } = await files.list(drawingKey);
  const had = new Set(present.filter((file) => file.source === source).map((file) => `${photographKey(file.name)} ${file.bytes}`));
  const sent = photographs.filter((photograph) => !had.has(`${photographKey(photograph.name)} ${photograph.size}`));
  const refused: { name: string; why: string }[] = [];
  let kept = 0;
  for (const [i, photograph] of sent.entries()) {
    progress(i, sent.length);
    try {
      await files.upload(drawingKey, photograph, photograph.name, { source });
      kept++;
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      refused.push({ name: photograph.name, why });
      if (isNoRoom(error)) {
        for (const left of sent.slice(i + 1)) refused.push({ name: left.name, why });
        break;
      }
    }
  }
  progress(sent.length, sent.length);
  return { kept, refused };
}

/** The account or the server is full (field notes PRD D54): the next photograph would be refused too. */
const isNoRoom = (error: unknown): boolean => error instanceof FileError && (error.code === 'quota.storage' || error.code === 'storage.disk');
