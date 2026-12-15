import { readImageHeader, type ByteReader } from '@mintplayer/mercator-underlay';
import type { DrawingFileInfo } from './file-types';

// Whether a stored picture is a black and white scan (one bit per pixel), which is the only kind whose paper colour is see-through when the
// drawing says so (AutoCAD's transparency flag). Only the file's header is read, by byte ranges, so a 200 MB scan costs a few kilobytes.

/** A reader of a file by HTTP byte ranges; a server that does not answer a range with 206 gives no answer (the file is then not called bitonal). */
export function rangeReader(url: string, size: number, signal: AbortSignal, fetcher: typeof fetch = (input, init) => fetch(input, init)): ByteReader {
  return {
    size,
    async read(offset, length) {
      const end = Math.min(size, offset + length) - 1;
      if (end < offset) return new Uint8Array(0);
      const response = await fetcher(url, { credentials: 'same-origin', signal, headers: { Range: `bytes=${offset}-${end}` } });
      if (response.status !== 206) throw new Error('ranges are not served');
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

/** True for a one-bit file, false for another, null when the header could not be read. */
export async function isBitonalFile(file: Pick<DrawingFileInfo, 'download' | 'bytes'>, signal: AbortSignal, fetcher?: typeof fetch): Promise<boolean | null> {
  try {
    return (await readImageHeader(rangeReader(file.download, file.bytes, signal, fetcher))).oneBit;
  } catch {
    return null;
  }
}
