import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SparkFileTaskDialogService, SparkProgress } from '@mintplayer/ng-spark/files';
import { type SparkClientMethodMap } from '@mintplayer/ng-spark/client-operations';
import { formatFileSize } from '@mintplayer/ng-spark/models';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { DrawingImportService } from './drawing-import.service';

/** The client method Upload on My drawings invokes (`UploadDrawingAction.ClientMethod` on the server). */
export const UPLOAD_DRAWING_METHOD = 'mercator.uploadDrawing';

/** What the action passes: the storage the user's drawings take, and the quota (D29). */
interface UploadArguments {
  storageBytes?: number;
  maxStorageBytes?: number;
}

/**
 * Upload's browser half (docs/mercator_PRD.md §5.26): Spark.Files' file-task dialog asks for a DWG or DXF, and the task
 * makes a drawing named after the file, imports into it with its phases in the dialog, and answers its key. A failed or
 * cancelled import deletes the drawing. The import needs OPFS and workers; without them the action is shown disabled.
 */
export function uploadDrawingMethod(): SparkClientMethodMap {
  return {
    [UPLOAD_DRAWING_METHOD]: {
      supported: () => typeof Worker !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory,
      invoke: (args) => {
        const dialog = inject(SparkFileTaskDialogService);
        const http = inject(HttpClient);
        const imports = inject(DrawingImportService);
        const lang = inject(SparkLanguageService);
        const { storageBytes, maxStorageBytes } = (args ?? {}) as UploadArguments;
        const storage =
          storageBytes !== undefined && maxStorageBytes !== undefined
            ? `${lang.t('app.uploadStorage')} ${formatFileSize(storageBytes)} / ${formatFileSize(maxStorageBytes)}`
            : undefined;
        return dialog.open({
          title: lang.t('app.uploadTitle'),
          message: storage,
          accept: '.dwg,.dxf,.pyt,.lib',
          run: (file, { signal, progress }) =>
            isLibrary(file.name) ? uploadLibrary(http, imports, lang, file, signal, progress) : uploadDrawing(http, imports, file, signal, progress),
        });
      },
    },
  };
}

/** A drawing's name from its file's: without the extension, or the whole name when that leaves nothing. */
export function drawingNameOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const name = (dot > 0 ? fileName.slice(0, dot) : fileName).trim();
  return name === '' ? fileName : name;
}

/** Whether a file is a Pythagoras symbol library: by its name, as the dialog's `accept` offers it. */
export const isLibrary = (fileName: string): boolean => /\.lib$/i.test(fileName);

/** A new drawing of the caller's, or the API's refusal (a quota) as the error's message. */
async function createDrawing(http: HttpClient, body: { name: string; kind?: 'StyleDrawing' }): Promise<{ key: string; version: number }> {
  try {
    return await firstValueFrom(http.post<{ key: string; version: number }>('/api/mercator/drawings', body));
  } catch (error) {
    const response = error instanceof HttpErrorResponse ? (error.error as { message?: string } | null) : null;
    throw new Error(response?.message ?? (error instanceof Error ? error.message : String(error)));
  }
}

/**
 * A Pythagoras library (styles PRD D48): one style drawing per group of the library, named after the group (D23: a style
 * drawing's name is its group), each the new-drawing template with the group's items, imported as a DXF. A group whose
 * import fails is deleted again; the groups made before it stay. Answers the first style drawing's key, which opens.
 */
async function uploadLibrary(
  http: HttpClient,
  imports: DrawingImportService,
  lang: SparkLanguageService,
  file: File,
  signal: AbortSignal,
  progress: (progress: SparkProgress) => void,
): Promise<{ key: string }> {
  // Loaded on demand: this file is in the app's first bundle, the CAD libraries are not.
  const [{ readCadFile, writeDxf }, { addStyleItems, importPythagorasLib, layoutSeeds, seedsByGroup }] = await Promise.all([
    import('@mintplayer/mercator-cad'),
    import('@mintplayer/mercator-snap'),
  ]);
  const { seeds } = importPythagorasLib(new Uint8Array(await file.arrayBuffer()));
  if (seeds.length === 0) throw new Error(lang.t('app.uploadLibraryEmpty'));
  const response = await fetch('/templates/new-drawing.dxf');
  if (!response.ok) throw new Error(`The new-drawing template answered ${response.status}.`);
  const template = new Uint8Array(await response.arrayBuffer());
  const groups = seedsByGroup(seeds, drawingNameOf(file.name));
  const shown = new SparkProgress([{ key: 'groups', label: lang.t('app.uploadLibraryGroups'), unit: 'items', total: groups.size }]);
  progress(shown);
  let first: string | null = null;
  let done = 0;
  for (const [group, items] of groups) {
    signal.throwIfAborted();
    const document = readCadFile(template).document;
    addStyleItems(document, layoutSeeds(items));
    const dxf = new Blob([writeDxf(document).data as BlobPart]);
    const created = await createDrawing(http, { name: group, kind: 'StyleDrawing' });
    try {
      await imports.import(created.key, created.version, dxf, { signal });
    } catch (error) {
      await firstValueFrom(http.delete(`/api/mercator/drawings/${encodeURIComponent(created.key)}`)).catch(() => undefined);
      throw error;
    }
    first ??= created.key;
    shown.report('groups', ++done, groups.size);
  }
  shown.finish('groups');
  return { key: first! };
}

async function uploadDrawing(
  http: HttpClient,
  imports: DrawingImportService,
  file: File,
  signal: AbortSignal,
  progress: (progress: SparkProgress) => void,
): Promise<{ key: string }> {
  const created = await createDrawing(http, { name: drawingNameOf(file.name) });
  try {
    await imports.import(created.key, created.version, file, { signal, progress });
    return { key: created.key };
  } catch (error) {
    await firstValueFrom(http.delete(`/api/mercator/drawings/${encodeURIComponent(created.key)}`)).catch(() => undefined);
    throw error;
  }
}
