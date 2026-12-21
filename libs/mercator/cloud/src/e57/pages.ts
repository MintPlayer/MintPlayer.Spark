import { bytesOf, CloudFileError, viewOf, type ByteFile } from '../file';

// An E57 file is cut into pages, each with a checksum at its end. Everything in it is found by its place without the checksums ("logical"),
// but some places are written with them ("physical").

const CHECKSUM = 4;

/** CRC-32C, as ASTM E2807 asks. */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = (c & 1) !== 0 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1;
  return c;
});

export function checksumOf(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (c >>> 8) ^ TABLE[(c ^ bytes[i]) & 255];
  return (c ^ 0xffffffff) >>> 0;
}

export interface PagedFile extends ByteFile {
  /** The place without the checksums, of one with them. */
  logical(physical: number): number;
}

/** The file without its checksums, each of which is compared on the way. */
export function pagedFile(file: ByteFile, pageSize: number): PagedFile {
  const own = pageSize - CHECKSUM;
  return {
    size: Math.floor(file.size / pageSize) * own,
    logical: (physical) => physical - CHECKSUM * Math.floor(physical / pageSize),
    read: async (at, length) => {
      if (length === 0) return new Uint8Array(0);
      const first = Math.floor(at / own);
      const last = Math.floor((at + length - 1) / own);
      const pages = await bytesOf(file, first * pageSize, (last - first + 1) * pageSize);
      const view = viewOf(pages);
      const bytes = new Uint8Array(length);
      for (let page = first; page <= last; page++) {
        const start = (page - first) * pageSize;
        const content = pages.subarray(start, start + own);
        if (checksumOf(content) !== view.getUint32(start + own)) throw new CloudFileError('damaged', `The checksum of page ${page} is wrong.`);
        const from = Math.max(at - page * own, 0);
        const to = Math.min(at + length - page * own, own);
        bytes.set(content.subarray(from, to), page * own + from - at);
      }
      return bytes;
    },
  };
}
