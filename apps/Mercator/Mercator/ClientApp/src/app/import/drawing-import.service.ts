import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ImportRequest, ImportResponse, StreamImportRequest, StreamImportResponse } from './import.protocol';

/** A prepared import: the worker's answer. */
export type PreparedImport = Extract<ImportResponse, { ok: true }>;

/** An import that reached the server: what the worker made, how long the upload took, and the drawing's new version. */
export interface ImportOutcome {
  prepared: PreparedImport;
  uploadMs: number;
  version: number;
}

/**
 * Imports a DWG or DXF into a drawing (docs/mercator_PRD.md D13, D32): a Web Worker reads the file into the library's
 * CadDocument and turns it into one gzip'd body of records, and this sends it as `PUT .../content` at the drawing's
 * version. The server replaces the whole content in one transaction, so an import is all or nothing.
 */
@Injectable({ providedIn: 'root' })
export class DrawingImportService {
  private readonly http = inject(HttpClient);

  /** Reads the file in a worker and makes the body. The bytes are transferred: the caller's buffer is detached. */
  async prepare(bytes: ArrayBuffer, version: number): Promise<PreparedImport> {
    const worker = new Worker(new URL('./import.worker', import.meta.url), { type: 'module' });
    try {
      const response = await new Promise<ImportResponse>((resolve) => {
        worker.onmessage = (event: MessageEvent<ImportResponse>) => resolve(event.data);
        // The worker dies on running out of memory; say so rather than wait forever.
        worker.onerror = (event) => resolve({ ok: false, error: event.message || 'The import ran out of memory.' });
        worker.postMessage({ bytes, version } satisfies ImportRequest, [bytes]);
      });
      if (!response.ok) throw new Error(response.error);
      return response;
    } finally {
      worker.terminate();
    }
  }

  /**
   * The streaming import (D33, S14): a worker reads the file in slices into cells in OPFS. Nothing is sent yet: the
   * upload session comes with the server's cells.
   */
  async stream(file: Blob, keep: boolean): Promise<Extract<StreamImportResponse, { ok: true }>> {
    const worker = new Worker(new URL('./stream-import.worker', import.meta.url), { type: 'module' });
    try {
      const response = await new Promise<StreamImportResponse>((resolve) => {
        worker.onmessage = (event: MessageEvent<StreamImportResponse>) => resolve(event.data);
        worker.onerror = (event) => resolve({ ok: false, error: event.message || 'The import ran out of memory.' });
        worker.postMessage({ file, keep } satisfies StreamImportRequest);
      });
      if (!response.ok) throw new Error(response.error);
      return response;
    } finally {
      worker.terminate();
    }
  }

  /** Sends a prepared body. A refusal (a quota, a stale version: 409) throws with the server's message. */
  async upload(key: string, body: Blob): Promise<number> {
    try {
      const answer = await firstValueFrom(
        this.http.put<{ version: number }>(`/api/mercator/drawings/${encodeURIComponent(key)}/content`, body, {
          headers: { 'Content-Encoding': 'gzip' },
        }),
      );
      return answer.version;
    } catch (error) {
      // The server answers a refusal as { code, message } (DrawingService.Problem).
      const refusal = error instanceof HttpErrorResponse ? (error.error as { message?: string } | null) : null;
      throw new Error(refusal?.message ?? (error instanceof Error ? error.message : String(error)));
    }
  }

  /** {@link prepare}, then {@link upload}. */
  async import(key: string, version: number, bytes: ArrayBuffer): Promise<ImportOutcome> {
    const prepared = await this.prepare(bytes, version);
    const started = performance.now();
    const newVersion = await this.upload(key, prepared.body);
    return { prepared, uploadMs: Math.round(performance.now() - started), version: newVersion };
  }
}
