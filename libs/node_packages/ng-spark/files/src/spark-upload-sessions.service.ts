import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { SPARK_CONFIG } from '@mintplayer/ng-spark';
import { sparkRetryAfterSeconds } from '@mintplayer/ng-spark/services';

/** An open upload session: its id, and the handler's answer to the opening. */
export interface SparkUploadSession<T = unknown> {
  id: string;
  data: T;
}

/** One part: its name (unique in the session), its bytes, and what the handler should know with them. */
export interface SparkUploadPart {
  name: string;
  /** An OPFS file's slice is read only as the batch is sent. */
  blob: Blob;
  meta?: unknown;
}

/** How far an upload is, counted in what the server acknowledged. */
export interface SparkUploadProgress {
  bytesDone: number;
  bytesTotal: number;
  partsDone: number;
  partsTotal: number;
}

export interface SparkUploadOptions {
  /** A batch's parts together, at most (default 8 MB). A larger part goes alone. */
  batchBytes?: number;
  /** Parts in a batch, at most (default 1,000, the server's default). */
  maxPartsPerBatch?: number;
  /** Batches in flight at once (default 3). */
  concurrency?: number;
  /** Tries per batch, the first included (default 6). */
  attempts?: number;
  /** The first retry's wait; each next one doubles, with jitter, up to 30 s (default 1 s). */
  baseDelayMs?: number;
  /** Aborting it stops the upload and aborts the session on the server. */
  signal?: AbortSignal;
  onProgress?: (progress: SparkUploadProgress) => void;
}

const MAX_DELAY_MS = 30_000;

/**
 * Upload sessions (D34 of docs/mercator_PRD.md, §5.15): a large upload in many parts. `open` gives a session, `upload`
 * sends the parts in batches, a few at once, retrying a batch that failed or was throttled, and `commit` ends it. Every
 * call goes through the app's `HttpClient`, so the antiforgery header is added as for any other Spark POST.
 *
 * Progress counts what the server acknowledged, batch by batch: Angular's default Fetch backend reports no upload
 * progress, and what is stored is the honest figure anyway.
 */
@Injectable({ providedIn: 'root' })
export class SparkUploadSessionsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(SPARK_CONFIG, { optional: true })?.baseUrl ?? '/spark';

  async open<T = unknown>(kind: string, target: string, data?: unknown, signal?: AbortSignal): Promise<SparkUploadSession<T>> {
    return await this.send(() => this.http.post<SparkUploadSession<T>>(this.url(), { kind, target, data: data ?? null }), { signal });
  }

  /** Sends every part; resolves once the server acknowledged them all. */
  async upload(session: SparkUploadSession, parts: readonly SparkUploadPart[], options: SparkUploadOptions = {}): Promise<void> {
    const batches = sparkUploadBatches(parts, options.batchBytes ?? 8 * 1024 * 1024, options.maxPartsPerBatch ?? 1000);
    const progress: SparkUploadProgress = {
      bytesDone: 0,
      bytesTotal: parts.reduce((sum, p) => sum + p.blob.size, 0),
      partsDone: 0,
      partsTotal: parts.length,
    };
    options.onProgress?.({ ...progress });

    let next = 0;
    let failure: unknown = null;
    const inner = new AbortController();
    const onAbort = () => inner.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    const worker = async () => {
      while (failure === null && next < batches.length && !inner.signal.aborted) {
        const batch = batches[next++];
        try {
          await this.send(() => this.http.post(this.url(session.id, 'parts'), batchForm(batch)), { ...options, signal: inner.signal });
        } catch (error) {
          failure ??= error;
          inner.abort();
          return;
        }
        progress.bytesDone += batch.reduce((sum, p) => sum + p.blob.size, 0);
        progress.partsDone += batch.length;
        options.onProgress?.({ ...progress });
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 3, batches.length)) }, worker));
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
    }
    if (options.signal?.aborted) {
      await this.abort(session).catch(() => undefined);
      throw abortError();
    }
    if (failure !== null) throw failure;
  }

  /** Commits; a commit whose answer was lost is retried, and the server answers it again. */
  async commit<T = unknown>(session: SparkUploadSession, data?: unknown, options: Pick<SparkUploadOptions, 'attempts' | 'baseDelayMs' | 'signal'> = {}): Promise<T> {
    return await this.send(() => this.http.post<T>(this.url(session.id, 'commit'), { data: data ?? null }), options);
  }

  /** Aborts the session: the server drops what its parts stored. */
  async abort(session: SparkUploadSession): Promise<void> {
    await this.send(() => this.http.delete<void>(this.url(session.id)), { attempts: 2 });
  }

  private url(id?: string, step?: string): string {
    return [`${this.baseUrl}/files/sessions`, id && encodeURIComponent(id), step].filter(Boolean).join('/');
  }

  /** One call, retried on a lost connection (0), 408, 429 or 5xx; a 429 waits its `Retry-After`. */
  private async send<T>(call: () => Observable<T>, options: Pick<SparkUploadOptions, 'attempts' | 'baseDelayMs' | 'signal'>): Promise<T> {
    const attempts = Math.max(1, options.attempts ?? 6);
    const base = options.baseDelayMs ?? 1000;
    for (let attempt = 1; ; attempt++) {
      if (options.signal?.aborted) throw abortError();
      try {
        return await untilAborted(call(), options.signal);
      } catch (error) {
        if (attempt >= attempts || !retryable(error)) throw error;
        const retryAfter = sparkRetryAfterSeconds(error);
        const backoff = Math.min(MAX_DELAY_MS, base * 2 ** (attempt - 1));
        await wait(retryAfter !== null ? retryAfter * 1000 : backoff / 2 + Math.random() * (backoff / 2), options.signal);
      }
    }
  }
}

/**
 * Packs parts into batches in their order: up to `maxBytes` and `maxParts` each. A part larger than `maxBytes` goes
 * alone.
 */
export function sparkUploadBatches(parts: readonly SparkUploadPart[], maxBytes: number, maxParts: number): SparkUploadPart[][] {
  const batches: SparkUploadPart[][] = [];
  let batch: SparkUploadPart[] = [];
  let bytes = 0;
  for (const part of parts) {
    if (batch.length > 0 && (bytes + part.blob.size > maxBytes || batch.length >= maxParts)) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(part);
    bytes += part.blob.size;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/** The `parts` field first, then each part as a file named for the part. */
function batchForm(batch: readonly SparkUploadPart[]): FormData {
  const form = new FormData();
  form.append('parts', JSON.stringify(batch.map(p => ({ name: p.name, size: p.blob.size, meta: p.meta ?? null }))));
  for (const part of batch) form.append('part', part.blob, part.name);
  return form;
}

function retryable(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse)) return false;
  return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
}

function abortError(): DOMException {
  return new DOMException('The upload was cancelled.', 'AbortError');
}

/** The call's one answer; an abort unsubscribes, which cancels the request. */
function untilAborted<T>(call: Observable<T>, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let settled = false;
    const onAbort = () => {
      subscription.unsubscribe();
      if (!settled) reject(abortError());
    };
    const subscription = call.subscribe({
      next: value => {
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      },
      error: error => {
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        reject(error);
      },
      complete: () => {
        if (!settled) {
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          resolve(undefined as T);
        }
      },
    });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
