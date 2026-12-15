import type { SparkUploadPart } from '@mintplayer/ng-spark/files';

/** A part of an upload is this big; the session sends them in batches of 8 MB, three at once, and retries a batch that failed. */
export const UPLOAD_PART_BYTES = 4 * 1024 * 1024;

/**
 * A file cut in the parts the server names `1`, `2`, ... in order (a slice is read only when its batch is sent). An empty file is one
 * empty part, so the server can say what is wrong with it.
 */
export function uploadParts(file: Blob, partBytes = UPLOAD_PART_BYTES): SparkUploadPart[] {
  const parts: SparkUploadPart[] = [];
  for (let at = 0, n = 1; at < file.size || n === 1; at += partBytes, n++) parts.push({ name: String(n), blob: file.slice(at, at + partBytes) });
  return parts;
}
