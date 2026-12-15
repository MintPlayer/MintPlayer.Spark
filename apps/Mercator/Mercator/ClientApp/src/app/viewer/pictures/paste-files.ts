import type { DrawingFilesService } from '../files/drawing-files.service';
import type { DrawingFileInfo } from '../files/file-types';

// The files of pictures that are pasted from one drawing into another (annotation PRD D17, M8): a picture shows a file of its own drawing,
// so the paste needs a copy of that file in the target (`POST drawings/{key}/files/copy`). A sheet template does the same for its logo
// (`sheets/templates/template-store.ts`). The paste of pictures itself is not there yet: the shape clipboard leaves pictures out
// (`skipUnsupported` in the cad library), so nothing calls this until it takes them along.

/** What the copying of the files of a paste gave. */
export interface PastedFiles {
  /** The id of each file in the source drawing to the file it is in the target. */
  readonly files: ReadonlyMap<string, DrawingFileInfo>;
  /** The ids that could not be copied (the account's storage is full, or the source cannot be read any more); their pictures are left out. */
  readonly failed: readonly string[];
}

/**
 * Copies each file once, however many pictures show it. Pasting into the drawing the shapes came from copies nothing: the files are there.
 * One that fails does not stop the others, and its picture is left out of the paste, with the failure said by the caller.
 */
export async function copyFilesForPaste(service: Pick<DrawingFilesService, 'copy'>, target: string, source: string, fileIds: readonly string[]): Promise<PastedFiles> {
  const files = new Map<string, DrawingFileInfo>();
  const failed: string[] = [];
  if (target === source) return { files, failed };
  for (const id of new Set(fileIds)) {
    try {
      files.set(id, await service.copy(target, source, id));
    } catch {
      failed.push(id);
    }
  }
  return { files, failed };
}
