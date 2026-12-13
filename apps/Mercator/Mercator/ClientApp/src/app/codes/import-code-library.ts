import { inject } from '@angular/core';
import type { SparkClientMethodMap } from '@mintplayer/ng-spark/client-operations';
import { SparkFileTaskDialogService } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { CodeLibraryImportService, CODES_ACCEPT } from './code-library-import.service';

/** The client method "Import" on Code libraries invokes (`ImportCodeLibraryAction.ClientMethod` on the server). */
export const IMPORT_CODE_LIBRARY_METHOD = 'mercator.importCodeLibrary';

/** Import's browser half (docs/mercator_surveying_PRD.md D14): asks for the file, makes the library, and answers its id. */
export function importCodeLibraryMethod(): SparkClientMethodMap {
  return {
    [IMPORT_CODE_LIBRARY_METHOD]: {
      // The style drawing of the file's symbols is imported in a worker, as an uploaded drawing is.
      supported: () => inject(DrawingUploadService).supported(),
      invoke: () => {
        const [dialog, imports, lang] = [inject(SparkFileTaskDialogService), inject(CodeLibraryImportService), inject(SparkLanguageService)];
        return dialog.open({
          title: lang.t('app.codesImportTitle'),
          message: lang.t('app.codesImportMessage'),
          accept: CODES_ACCEPT,
          run: (file, { signal, progress }) => imports.import(file, { signal, progress }),
        });
      },
    },
  };
}
