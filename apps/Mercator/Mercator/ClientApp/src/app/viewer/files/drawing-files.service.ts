import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { SparkUploadSessionsService, type SparkUploadPart, type SparkUploadSession } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { describeRefusal, refusalCode } from '../../import/refusal';
import { FileError, filesUrl, type DrawingFileInfo, type DrawingFileList, type TileManifest } from './file-types';

/** The upload session's kind: Mercator's file handler (`DrawingFileUploadHandler`). */
export const FILE_UPLOAD_KIND = 'mercator.file';

/** A part of an upload is this big; the session sends them in batches of 8 MB, three at once, and retries a batch that failed. */
export const UPLOAD_PART_BYTES = 4 * 1024 * 1024;

export interface FileUploadOptions {
  /** Aborting it stops the upload and the server drops what it received. */
  signal?: AbortSignal;
  /** What the server acknowledged so far, in bytes. */
  onProgress?: (done: number, total: number) => void;
}

/** A file cut in the parts the server names `1`, `2`, ... in order (a slice is read only when its batch is sent). */
export function uploadParts(file: Blob, partBytes = UPLOAD_PART_BYTES): SparkUploadPart[] {
  const parts: SparkUploadPart[] = [];
  for (let at = 0, n = 1; at < file.size || n === 1; at += partBytes, n++) parts.push({ name: String(n), blob: file.slice(at, at + partBytes) });
  return parts;
}

/**
 * The pictures and PDFs of a drawing (annotation PRD D17, D25, D26, D27): list, add (the session upload that adds a drawing too, with
 * progress, cancel and retry by calling it again), delete, copy from another drawing, download, and the state of the tiles. Every
 * call goes through the app's `HttpClient`, so the antiforgery header is on what changes something. A refusal reaches the caller
 * as an error whose `message` is the sentence in the user's language (`say`).
 */
@Injectable({ providedIn: 'root' })
export class DrawingFilesService {
  private readonly http = inject(HttpClient);
  private readonly sessions = inject(SparkUploadSessionsService);
  private readonly lang = inject(SparkLanguageService);

  /** A failed call as the sentence the user reads (D19): the server's code in their language, else its English. */
  say(error: unknown): string {
    return describeRefusal(error, (key, fallback) => this.lang.t(key, fallback));
  }

  async list(drawingKey: string): Promise<DrawingFileList> {
    return await this.run(() => firstValueFrom(this.http.get<DrawingFileList>(filesUrl(drawingKey))));
  }

  /** Adds `file` byte for byte as it is (D25: whatever is compressed already stays so; the caller converted what was raw). */
  async upload(drawingKey: string, file: Blob, name: string, options: FileUploadOptions = {}): Promise<DrawingFileInfo> {
    const { signal, onProgress } = options;
    let session: SparkUploadSession | null = null;
    try {
      session = await this.sessions.open(FILE_UPLOAD_KIND, drawingKey, { fileName: name, bytes: file.size }, signal);
      const parts = uploadParts(file);
      await this.sessions.upload(session, parts, {
        signal,
        onProgress: (sent) => onProgress?.(sent.bytesDone, sent.bytesTotal),
      });
      const done = await this.sessions.commit<{ file: DrawingFileInfo }>(session, { parts: parts.length, bytes: file.size }, { signal });
      session = null;
      return done.file;
    } catch (error) {
      // The server drops the parts; a cancel is not a failure to tell the user about.
      if (session !== null) await this.sessions.abort(session).catch(() => undefined);
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new FileError(this.say(error), refusalCode(error));
    }
  }

  /** Deletes the file and its tiles. Older versions of the drawing that show it lose it too: the caller says so before it asks. */
  async delete(drawingKey: string, fileId: string): Promise<void> {
    await this.run(() => firstValueFrom(this.http.delete<void>(`${filesUrl(drawingKey)}/${fileId}`)));
  }

  /** Copies a file of another drawing (that the user may read) into this one; the copy counts in the storage in full. */
  async copy(drawingKey: string, fromDrawing: string, fileId: string): Promise<DrawingFileInfo> {
    const answer = await this.run(() => firstValueFrom(this.http.post<{ file: DrawingFileInfo }>(`${filesUrl(drawingKey)}/copy`, { fromDrawing, fileId })));
    return answer.file;
  }

  /** The stored file as it was sent. */
  async download(drawingKey: string, fileId: string): Promise<Blob> {
    return await this.run(() => firstValueFrom(this.http.get(`${filesUrl(drawingKey)}/${fileId}`, { responseType: 'blob' })));
  }

  /** What is known of a page's tiles; starts nothing. */
  async manifest(drawingKey: string, fileId: string, page = 1): Promise<TileManifest> {
    return await this.run(() => firstValueFrom(this.http.get<TileManifest>(`${filesUrl(drawingKey)}/${fileId}/tiles/${page}`)));
  }

  /** Starts the tiles if they are not made or on their way. A server with a low disk answers 503 (`tiles.disk`), which comes as the error. */
  async ensureTiles(drawingKey: string, fileId: string, page = 1): Promise<TileManifest> {
    return await this.run(() => firstValueFrom(this.http.post<TileManifest>(`${filesUrl(drawingKey)}/${fileId}/tiles/${page}`, null)));
  }

  private async run<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      throw new FileError(this.say(error), refusalCode(error));
    }
  }
}
