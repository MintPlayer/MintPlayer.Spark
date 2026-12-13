import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { SparkProgress } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { StyleItemSeed } from '@mintplayer/mercator-snap';
import { firstValueFrom } from 'rxjs';
import { DrawingImportService, type ImportOptions } from './drawing-import.service';

/** What Upload takes: a drawing, or a Pythagoras library. */
export const UPLOAD_ACCEPT = '.dwg,.dxf,.pyt,.lib';

/** What one file's upload made: its drawings' keys, and the folder a library of several groups made (D7), else null. */
export interface UploadOutcome {
  keys: string[];
  folderId: string | null;
}

/** Makes a folder named `name`, or the first free " (n)" after it, in `parentId`, and answers its id (D7). */
export type MakeFolder = (name: string, parentId: string | null) => Promise<string>;

/** One style drawing of a library: its group's name, and the DXF of its items, written when it is made. */
export interface LibraryGroup {
  name: string;
  dxf(): Blob;
}

export interface UploadOptions {
  /** Aborting it stops the import under way and deletes its drawing. */
  signal: AbortSignal;
  /** Called with each new set of phases: the import's, or a library's groups. */
  progress(progress: SparkProgress): void;
  makeFolder: MakeFolder;
}

/** A drawing's name from its file's: without the extension, or the whole name when that leaves nothing. */
export function drawingNameOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const name = (dot > 0 ? fileName.slice(0, dot) : fileName).trim();
  return name === '' ? fileName : name;
}

/** A style drawing made of items: its key, the name it got, and the name each item got (null for one without). */
export interface StyleDrawingMade {
  key: string;
  name: string;
  itemNames: readonly (string | null)[];
}

/** `name`, or the first " (n)" after it that is not `taken`, ignoring case. */
export function freeName(name: string, taken: readonly string[]): string {
  const names = new Set(taken.map((other) => other.toLowerCase()));
  let free = name;
  for (let n = 2; names.has(free.toLowerCase()); n++) free = `${name} (${n})`;
  return free;
}

/** The reason Mercator's API gives for a refusal (`{ code, message }`), else the error's own message. */
export function apiRefusal(error: unknown): string {
  const answer = error instanceof HttpErrorResponse ? (error.error as { message?: string } | null) : null;
  return answer?.message ?? (error instanceof Error ? error.message : String(error));
}

/** Whether a file is a Pythagoras symbol library: by its name, as Upload's `accept` offers it. */
export const isLibrary = (fileName: string): boolean => /\.lib$/i.test(fileName);

/**
 * Upload on My drawings (docs/mercator_drawing_folders_PRD.md D16; it was a dialog, docs/mercator_PRD.md §5.26). A DWG,
 * DXF or PYT becomes a drawing named after the file; a Pythagoras library a style drawing per group (styles PRD D48). The
 * browser does the work: the API's create makes each drawing under the quotas, in the open folder, then the import fills
 * it. A failed or cancelled import deletes its drawing again. The import needs workers and OPFS.
 */
@Injectable({ providedIn: 'root' })
export class DrawingUploadService {
  private readonly http = inject(HttpClient);
  private readonly imports = inject(DrawingImportService);
  private readonly lang = inject(SparkLanguageService);

  /** Whether this browser can import: workers and OPFS. */
  supported(): boolean {
    return typeof Worker !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;
  }

  /** Uploads `file` into `folderId`, or at the top level when it is null. */
  upload(file: File, folderId: string | null, options: UploadOptions): Promise<UploadOutcome> {
    return isLibrary(file.name) ? this.uploadLibrary(file, folderId, options) : this.uploadDrawing(file, folderId, options);
  }

  /**
   * The groups of a Pythagoras library, items without a group under the file's name: each the new-drawing template with
   * the group's items (D23: a style drawing's name is its group).
   */
  async libraryGroups(file: File): Promise<LibraryGroup[]> {
    // Loaded on demand: the CAD libraries are not in the app's first bundle.
    const [{ readCadFile, writeDxf }, { addStyleItems, importPythagorasLib, layoutSeeds, seedsByGroup }] = await Promise.all([
      import('@mintplayer/mercator-cad'),
      import('@mintplayer/mercator-snap'),
    ]);
    const { seeds } = importPythagorasLib(new Uint8Array(await file.arrayBuffer()));
    if (seeds.length === 0) return [];
    const response = await fetch('/templates/new-drawing.dxf');
    if (!response.ok) throw new Error(`The new-drawing template answered ${response.status}.`);
    const template = new Uint8Array(await response.arrayBuffer());
    return [...seedsByGroup(seeds, drawingNameOf(file.name))].map(([name, items]) => ({
      name,
      dxf: () => {
        const document = readCadFile(template).document;
        addStyleItems(document, layoutSeeds(items));
        return new Blob([writeDxf(document).data as BlobPart]);
      },
    }));
  }

  /**
   * A library: one style drawing per group, imported as a DXF. Several groups go into a new folder named after the file,
   * made in `folderId`; one group goes into `folderId` itself (D7). A group whose import fails is deleted again; the
   * groups made before it stay, together.
   */
  private async uploadLibrary(file: File, folderId: string | null, { signal, progress, makeFolder }: UploadOptions): Promise<UploadOutcome> {
    const groups = await this.libraryGroups(file);
    if (groups.length === 0) throw new Error(this.lang.t('app.uploadLibraryEmpty'));
    signal.throwIfAborted();
    const folder = groups.length > 1 ? await makeFolder(drawingNameOf(file.name), folderId) : null;
    const shown = new SparkProgress([{ key: 'groups', label: this.lang.t('app.uploadLibraryGroups'), unit: 'items', total: groups.length }]);
    progress(shown);
    const keys: string[] = [];
    for (const group of groups) {
      signal.throwIfAborted();
      const created = await this.createDrawing({ name: group.name, kind: 'StyleDrawing', folderId: folder ?? folderId });
      await this.importOrDelete(created, group.dxf(), { signal });
      keys.push(created.key);
      shown.report('groups', keys.length, groups.length);
    }
    shown.finish('groups');
    return { keys, folderId: folder };
  }

  /**
   * A new style drawing of `seeds` at the top level, for a code library (docs/mercator_surveying_PRD.md D14). An item's key
   * is its drawing's name with its own, so the drawing gets `name`, or the first free " (n)" after it.
   */
  async makeStyleDrawing(name: string, seeds: readonly StyleItemSeed[], { signal, progress }: ImportOptions): Promise<StyleDrawingMade> {
    const [{ writeDxf }, { addStyleItems, layoutSeeds }, { newDrawingTemplate }, listed] = await Promise.all([
      import('@mintplayer/mercator-cad'),
      import('@mintplayer/mercator-snap'),
      import('./new-drawing-template'),
      firstValueFrom(this.http.get<{ drawings: { name: string }[]; starter: { name: string } | null }>('/api/mercator/drawings?kind=StyleDrawing')),
    ]);
    signal?.throwIfAborted();
    const free = freeName(name, [...listed.drawings, ...(listed.starter === null ? [] : [listed.starter])].map((drawing) => drawing.name));
    const document = await newDrawingTemplate();
    const { names } = addStyleItems(document, layoutSeeds(seeds));
    const created = await this.createDrawing({ name: free, kind: 'StyleDrawing', folderId: null });
    await this.importOrDelete(created, new Blob([writeDxf(document).data as BlobPart]), { signal, progress });
    return { key: created.key, name: free, itemNames: names };
  }

  /** Deletes a drawing this upload made, when what it was made for failed. */
  async discard(key: string): Promise<void> {
    await firstValueFrom(this.http.delete(`/api/mercator/drawings/${encodeURIComponent(key)}`)).catch(() => undefined);
  }

  private async uploadDrawing(file: File, folderId: string | null, { signal, progress }: UploadOptions): Promise<UploadOutcome> {
    const created = await this.createDrawing({ name: drawingNameOf(file.name), folderId });
    await this.importOrDelete(created, file, { signal, progress });
    return { keys: [created.key], folderId: null };
  }

  private async importOrDelete(created: { key: string; version: number }, content: Blob, options: ImportOptions): Promise<void> {
    try {
      await this.imports.import(created.key, created.version, content, options);
    } catch (error) {
      await this.discard(created.key);
      throw error;
    }
  }

  /** A new drawing of the caller's, or the API's refusal (a quota, a folder that is gone) as the error's message. */
  private async createDrawing(body: { name: string; kind?: 'StyleDrawing'; folderId?: string | null }): Promise<{ key: string; version: number }> {
    try {
      return await firstValueFrom(this.http.post<{ key: string; version: number }>('/api/mercator/drawings', body));
    } catch (error) {
      throw new Error(apiRefusal(error));
    }
  }
}
