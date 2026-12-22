import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { CodeFile } from '@mintplayer/mercator-formats';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { apiRefusal, drawingNameOf, DrawingUploadService, type StyleDrawingMade } from '../import/drawing-upload.service';
import type { ImportOptions } from '../import/drawing-import.service';
import { CodeLibrariesService } from './code-libraries.service';
import { itemSeeds, libraryOf, notesOf, type CodeSource } from './code-library';
import type { CodeLibrary } from './code-rows';

/** What Import on Code libraries takes: Trimble's code file and Pythagoras'. */
export const CODES_ACCEPT = '.fxl,.cdf';

/** Whether a file is a code file, by its name: neither program reads one that is called otherwise. */
export const isCodeFile = (name: string): boolean => /\.(?:fxl|cdf)$/iu.test(name);

/** The library a code file became, or was already. */
export interface ImportedCodes {
  readonly id: string;
  readonly library: CodeLibrary;
  readonly isNew: boolean;
}

/**
 * A code file of another program becomes a library of the user's (docs/mercator_surveying_PRD.md D14). The symbols and line
 * styles the file draws itself go into a new style drawing named after the file; the codes name them there. When the library
 * is refused, that drawing is deleted again. A file they gave before is the library it became then, whatever it is called now
 * (docs/mercator_field_data_PRD.md D3): a surveyor gives the same one with every survey.
 */
@Injectable({ providedIn: 'root' })
export class CodeLibraryImportService {
  private readonly http = inject(HttpClient);
  private readonly uploads = inject(DrawingUploadService);
  private readonly libraries = inject(CodeLibrariesService);
  private readonly lang = inject(SparkLanguageService);

  async import(file: File, options: ImportOptions): Promise<ImportedCodes> {
    const codes = await this.read(file);
    const { codeFileFingerprint } = await import('@mintplayer/mercator-formats');
    const [fingerprint] = await Promise.all([codeFileFingerprint(codes), this.libraries.load()]);
    const held = this.libraries.libraries().find((library) => !library.starter && library.sourceFingerprint === fingerprint);
    if (held !== undefined) return { id: held.id, library: held, isNew: false };
    try {
      const library = await this.make(codes, { name: file.name, fingerprint }, options);
      this.libraries.hold(library);
      return { id: library.id, library, isNew: true };
    } catch (error) {
      if (options.signal?.aborted) throw error;
      // Who draws without an account has no libraries of their own, and only the server knows whether they are still signed in.
      if (error instanceof HttpErrorResponse && error.status === 401) throw new Error(this.lang.t('app.codesSignIn'));
      throw new Error(apiRefusal(error, (key, fallback) => this.lang.t(key, fallback)));
    }
  }

  private async make(codes: CodeFile, source: CodeSource, options: ImportOptions): Promise<CodeLibrary> {
    const name = drawingNameOf(source.name).slice(0, 180);
    const seeds = itemSeeds(codes);
    // Loaded on demand, as the upload loads it: the CAD libraries are not in the app's first bundle.
    const { styleItemName } = await import('@mintplayer/mercator-snap');
    const styles = seeds.length === 0 ? null : await this.uploads.makeStyleDrawing(name, seeds, options);
    try {
      options.signal?.throwIfAborted();
      const keys = keysIn(codes, styles);
      const library = libraryOf(codes, name, source, notesOf(codes, (key) => this.lang.t(key)), (kind, item) => {
        const at = item.indexOf('$');
        // Another program's library: its items are named here as its own import names them.
        return keys.get(`${kind} ${item}`) ?? (at === -1 ? null : `${item.slice(0, at)}$${styleItemName(item.slice(at + 1))}`);
      });
      return await firstValueFrom(this.http.post<CodeLibrary>('/api/mercator/code-libraries', library));
    } catch (error) {
      if (styles !== null) await this.uploads.discard(styles.key);
      throw error;
    }
  }

  private async read(file: File): Promise<CodeFile> {
    const { decodeText, detectEncoding, isFxl, readCdf, readFxl } = await import('@mintplayer/mercator-formats');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = decodeText(bytes, detectEncoding(bytes));
    const codes = isFxl(text) ? readFxl(text) : readCdf(text);
    if (codes === null) throw new Error(this.lang.t('app.codesUnreadable'));
    if (codes.features.length === 0) throw new Error(this.lang.t('app.codesEmpty'));
    return codes;
  }
}

/** The keys the file's own items got in their style drawing, by kind and name. */
function keysIn(codes: CodeFile, styles: StyleDrawingMade | null): Map<string, string | null> {
  return new Map(codes.items.map((item, i) => {
    const name = styles?.itemNames[i] ?? null;
    return [`${item.kind} ${item.name}`, styles === null || name === null ? null : `${styles.name}$${name}`];
  }));
}
