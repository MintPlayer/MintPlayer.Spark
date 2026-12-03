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
          accept: '.dwg,.dxf',
          run: (file, { signal, progress }) => uploadDrawing(http, imports, file, signal, progress),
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

async function uploadDrawing(
  http: HttpClient,
  imports: DrawingImportService,
  file: File,
  signal: AbortSignal,
  progress: (progress: SparkProgress) => void,
): Promise<{ key: string }> {
  let created: { key: string; version: number };
  try {
    created = await firstValueFrom(http.post<{ key: string; version: number }>('/api/mercator/drawings', { name: drawingNameOf(file.name) }));
  } catch (error) {
    // The API's refusals (a quota) say why in `message`.
    const body = error instanceof HttpErrorResponse ? (error.error as { message?: string } | null) : null;
    throw new Error(body?.message ?? (error instanceof Error ? error.message : String(error)));
  }
  try {
    await imports.import(created.key, created.version, file, { signal, progress });
    return { key: created.key };
  } catch (error) {
    await firstValueFrom(http.delete(`/api/mercator/drawings/${encodeURIComponent(created.key)}`)).catch(() => undefined);
    throw error;
  }
}
