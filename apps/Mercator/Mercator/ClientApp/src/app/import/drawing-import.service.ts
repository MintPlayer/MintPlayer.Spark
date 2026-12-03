import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  SparkProgress,
  SparkUploadSessionsService,
  type SparkProgressPhaseDefinition,
  type SparkUploadPart,
  type SparkUploadSession,
} from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type {
  ImportManifest,
  ImportManifestCell,
  RasterLimits,
  StreamImportProgress,
  StreamImportRequest,
  StreamImportResponse,
} from './import.protocol';

/** The upload session's kind: Mercator's import handler (`DrawingUploadHandler`). */
const DRAWING_KIND = 'mercator.drawing';

/**
 * The rasters an import draws (docs/mercator_PRD.md §5.16, measured on the corpus): a node over 4,096 primitives has one,
 * one over 65,536 is composed from its children, and a batch loads at most 262,144.
 */
export const IMPORT_RASTERS: RasterLimits = { t: 4096, r: 65_536, b: 262_144 };

/** A streaming import's answer. */
export type StreamedImport = Extract<StreamImportResponse, { ok: true }>;

/** An import that reached the server: what the worker made, what each step took, and the drawing's new version. */
export interface ImportOutcome {
  streamed: StreamedImport;
  workerMs: number;
  parts: number;
  uploadBytes: number;
  uploadMs: number;
  commitMs: number;
  version: number;
  generation: string;
}

export interface ImportOptions {
  /** Aborting it stops the worker or the upload, and aborts the session on the server. */
  signal?: AbortSignal;
  /** Called once the file's format is known, with the import's phases: show them with `<spark-progress>`. */
  progress?: (progress: SparkProgress) => void;
}

/**
 * The import's phases (D34). A DXF is read front to back twice, so both passes count its bytes; a DWG is read by pages
 * on demand, so its reading counts entities, with no total. `<spark-progress>` shows a label as given, so `t` translates
 * each one (the `app.import*` keys of translations.json).
 */
export function importPhases(format: 'dwg' | 'dxf', fileBytes: number, t: (key: string) => string): SparkProgressPhaseDefinition[] {
  const reading: SparkProgressPhaseDefinition[] =
    format === 'dxf'
      ? [
          { key: 'head', label: t('app.importHead'), unit: 'bytes', total: fileBytes },
          { key: 'entities', label: t('app.importEntities'), unit: 'bytes', total: fileBytes },
        ]
      : [{ key: 'entities', label: t('app.importEntities'), unit: 'items' }];
  return [
    ...reading,
    { key: 'cells', label: t('app.importCells'), unit: 'items' },
    { key: 'rasters', label: t('app.importRasters'), unit: 'items' },
    { key: 'upload', label: t('app.importUpload'), unit: 'bytes' },
    { key: 'commit', label: t('app.importCommit'), unit: 'none' },
  ];
}

/** A DWG starts with its version, `AC1015` and on; anything else is read as a DXF. */
export async function importFormatOf(file: Blob): Promise<'dwg' | 'dxf'> {
  const head = new TextDecoder('latin1').decode(await file.slice(0, 6).arrayBuffer());
  return /^AC\d{4}/.test(head) ? 'dwg' : 'dxf';
}

/** The Web Lock an import holds on its OPFS directory while it uses it; the browser releases it when the tab closes. */
const LOCK_PREFIX = 'mercator-import:';

/**
 * Runs `use` with an OPFS directory of its own, under a Web Lock, and removes the directory afterwards. First it removes
 * every import directory that no lock holds: a tab closed or reloaded mid-import cannot remove its own (seen
 * 2026-12-02, a live reload during an import left 27 MB behind).
 */
export async function withImportDirectory<T>(use: (directory: string) => Promise<T>): Promise<T> {
  const root = await navigator.storage.getDirectory();
  const directory = `import-${crypto.randomUUID()}`;
  return await navigator.locks.request(LOCK_PREFIX + directory, async () => {
    await sweepImports(root);
    try {
      return await use(directory);
    } finally {
      // A worker stopped mid-way may still hold its files a moment; the directory then goes with the next sweep.
      await root.removeEntry(directory, { recursive: true }).catch(() => undefined);
    }
  });
}

/** Removes the import directories no tab holds a lock on. */
export async function sweepImports(root: FileSystemDirectoryHandle): Promise<void> {
  const held = new Set(((await navigator.locks.query()).held ?? []).map((lock) => lock.name));
  // OPFS directory iteration, typed here: the app's libs may leave out lib.dom.asynciterable.
  const entries = (root as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
  const stale: string[] = [];
  for await (const [name, handle] of entries) {
    if (handle.kind === 'directory' && name.startsWith('import-') && !held.has(LOCK_PREFIX + name)) stale.push(name);
  }
  for (const name of stale) await root.removeEntry(name, { recursive: true }).catch(() => undefined);
}

/** A cell's part name, as the server's handler reads it: a block record's tree node, or a pack of small blocks. */
export function importCellName(cell: ImportManifestCell): string {
  return cell.owner !== null ? `${cell.owner}:${cell.key.split('/').join(':')}` : `pack:${cell.pack}`;
}

/**
 * Imports a DWG or DXF into a drawing (docs/mercator_PRD.md D33, D34, §5.14). A Web Worker reads the file in slices into
 * cells in the browser's private file system (OPFS) and chunks the head; the parts then go to the server through a
 * Spark.Files upload session, a few batches at once, and the commit swaps them in for the drawing's content in one step.
 * Nothing of the file is held in the page: each part is a slice of an OPFS file, read as its batch is sent.
 */
@Injectable({ providedIn: 'root' })
export class DrawingImportService {
  private readonly sessions = inject(SparkUploadSessionsService);
  private readonly lang = inject(SparkLanguageService);

  /**
   * Reads the file in a worker. With `keep`, what it made stays in the OPFS directory `directory` (the caller removes
   * it); otherwise the worker removes it. With `rasters`, the worker draws the layouts' rasters after the cells (S16).
   */
  async stream(
    file: Blob,
    directory: string,
    keep: boolean,
    onProgress?: (progress: StreamImportProgress) => void,
    signal?: AbortSignal,
    rasters?: RasterLimits[],
  ): Promise<StreamedImport> {
    const worker = new Worker(new URL('./stream-import.worker', import.meta.url), { type: 'module' });
    let rejectAbort: ((reason: unknown) => void) | null = null;
    const onAbort = () => rejectAbort?.(new DOMException('The import was aborted.', 'AbortError'));
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await new Promise<StreamImportResponse>((resolve, reject) => {
        rejectAbort = reject;
        if (signal?.aborted) return onAbort();
        worker.onmessage = (event: MessageEvent<StreamImportResponse | StreamImportProgress>) => {
          if ('progress' in event.data) onProgress?.(event.data);
          else resolve(event.data);
        };
        // The worker dies on running out of memory; say so rather than wait forever.
        worker.onerror = (event) => resolve({ ok: false, error: event.message || 'The import ran out of memory.' });
        worker.postMessage({ file, directory, keep, rasters } satisfies StreamImportRequest);
      });
      if (!response.ok) throw new Error(response.error);
      return response;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    }
  }

  /** Reads the file, uploads what it made, and commits it at the drawing's `version`. A refusal throws its message. */
  async import(key: string, version: number, file: Blob, options: ImportOptions = {}): Promise<ImportOutcome> {
    const { signal } = options;
    const progress = new SparkProgress(importPhases(await importFormatOf(file), file.size, (key) => this.lang.t(key)));
    options.progress?.(progress);
    return await withImportDirectory((directory) => this.run(key, version, file, directory, progress, signal));
  }

  private async run(
    key: string,
    version: number,
    file: Blob,
    directory: string,
    progress: SparkProgress,
    signal: AbortSignal | undefined,
  ): Promise<ImportOutcome> {
    let session: SparkUploadSession<{ generation: string }> | null = null;
    try {
      let started = performance.now();
      let phase: string | null = null;
      const streamed = await this.stream(
        file,
        directory,
        true,
        (report) => {
          // A phase that moved on is done.
          if (phase !== null && phase !== report.progress) progress.finish(phase);
          phase = report.progress;
          progress.report(report.progress, report.done, report.total);
        },
        signal,
        [IMPORT_RASTERS],
      );
      // A drawing with nothing over T draws no raster: its phase ends without a report.
      progress.finish('cells');
      progress.finish('rasters');
      const workerMs = Math.round(performance.now() - started);

      const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory);
      const { parts, head } = await importParts(folder);
      const uploadBytes = parts.reduce((sum, part) => sum + part.blob.size, 0);

      started = performance.now();
      progress.start('upload', uploadBytes);
      session = await this.sessions.open<{ generation: string }>(DRAWING_KIND, key, { baseVersion: version }, signal);
      await this.sessions.upload(session, parts, {
        signal,
        onProgress: (sent) => progress.report('upload', sent.bytesDone, sent.bytesTotal),
      });
      progress.finish('upload');
      const uploadMs = Math.round(performance.now() - started);

      started = performance.now();
      progress.start('commit');
      const committed = await this.sessions.commit<{ version: number; generation: string }>(session, { head }, { signal });
      progress.finish('commit');
      session = null;
      return {
        streamed,
        workerMs,
        parts: parts.length,
        uploadBytes,
        uploadMs,
        commitMs: Math.round(performance.now() - started),
        version: committed.version,
        generation: committed.generation,
      };
    } catch (error) {
      progress.fail();
      // The server drops the parts; a commit that went through before its answer was lost stays (§5.15).
      if (session !== null) await this.sessions.abort(session).catch(() => undefined);
      throw new Error(refusalOf(error));
    }
  }
}

/**
 * The parts a kept import left in OPFS (§5.14): the head's chunks (`chunk:{key}`), each cell (`cell:{name}`, its gzip'd
 * records, with its entities, primitives and box), then each raster (`raster:{name}`, its colour and layer images back to
 * back, with its count, where the colour ends and their type, §5.16). Each is a slice of an OPFS file, read only as its
 * batch is sent.
 */
async function importParts(folder: FileSystemDirectoryHandle): Promise<{ parts: SparkUploadPart[]; head: unknown }> {
  const read = async (name: string) => await (await folder.getFileHandle(name)).getFile();
  const manifest = JSON.parse(await (await read('manifest.json')).text()) as ImportManifest;
  const head = JSON.parse(await (await read('head.json')).text()) as unknown;
  const chunks = await read('chunks');
  const cells = await read('cells');
  const parts: SparkUploadPart[] = manifest.chunks.map((chunk) => ({
    name: `chunk:${chunk.key}`,
    blob: chunks.slice(chunk.at, chunk.at + chunk.bytes),
  }));
  for (const cell of manifest.cells) {
    parts.push({
      name: `cell:${importCellName(cell)}`,
      blob: cells.slice(cell.at, cell.at + cell.gzipBytes),
      meta: {
        entities: cell.entities,
        primitives: cell.primitives,
        box: cell.box,
      },
    });
  }
  // A drawing with nothing over T has no rasters file.
  const rasters = manifest.rasters.length > 0 ? await read('rasters') : null;
  for (const raster of manifest.rasters) {
    parts.push({
      name: `raster:${raster.owner}:${raster.key.split('/').join(':')}`,
      // Two slices in one Blob: neither is read until the batch is sent.
      blob: new Blob([rasters!.slice(raster.colourAt, raster.colourAt + raster.colourBytes), rasters!.slice(raster.layerAt, raster.layerAt + raster.layerBytes)]),
      meta: {
        count: raster.count,
        colourBytes: raster.colourBytes,
        type: raster.type,
      },
    });
  }
  return { parts, head };
}

/** The server's message for a refusal (Spark.Files answers `{ error, code }`), else the error's own. */
function refusalOf(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as { error?: string } | null;
    return body?.error ?? error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
