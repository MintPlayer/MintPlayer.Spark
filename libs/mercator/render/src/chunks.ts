// The head's chunks (docs/mercator_PRD.md D32, §5.14): the server stores the head's records in chunks by a hash of their
// handle, and an upload sends them already chunked, so no request holds the whole head. The hash and the depth rule are
// the server's (`DrawingService.ChunkKeyOf`, `DepthFor`); a golden in both test suites keeps the two the same.

/** Depth 1 gives up to 16 chunks, 3 up to 4,096. */
export const MAX_CHUNK_DEPTH = 3;

/** The chunk size a whole head aims for: a save rewrites each chunk it touches. */
const TARGET_CHUNK_BYTES = 64 * 1024;

/** A chunk past this size goes one level deeper, as a save splits it on the server. */
const CHUNK_SPLIT_BYTES = 256 * 1024;

/**
 * A record's chunk: the first `depth` hex digits of a 32-bit hash of its handle. FNV-1a over the handle's UTF-16 code
 * units, then MurmurHash3's finalizer, as the server computes it.
 */
export function chunkKeyOf(handle: string, depth: number): string {
  let hash = 2166136261;
  for (let i = 0; i < handle.length; i++) {
    hash ^= handle.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, depth);
}

/** The shallowest depth whose chunks average at most 64 KB. */
export function chunkDepthFor(bytes: number): number {
  let depth = 1;
  while (depth < MAX_CHUNK_DEPTH && bytes / 16 ** depth > TARGET_CHUNK_BYTES) depth++;
  return depth;
}

/** The head's records in chunks: each chunk a JSON object keyed by handle, as the server stores it. */
export interface HeadChunks {
  depth: number;
  chunks: Map<string, string>;
  records: number;
}

/**
 * Chunks the head's records: the depth from their size, one level deeper while a chunk passes the split size. Each
 * record is written once, as the member `"handle":record`; sizes are counted in UTF-8 bytes.
 */
export function chunkHead(records: Iterable<readonly [string, unknown]>): HeadChunks {
  const encoder = new TextEncoder();
  // The members by their deepest chunk, so a shallower depth joins the groups it prefixes.
  const groups = new Map<string, { members: string[]; bytes: number }>();
  let total = 0;
  let count = 0;
  for (const [handle, record] of records) {
    const member = `${JSON.stringify(handle)}:${JSON.stringify(record)}`;
    const bytes = encoder.encode(member).length;
    const key = chunkKeyOf(handle, MAX_CHUNK_DEPTH);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { members: [member], bytes });
    else {
      group.members.push(member);
      group.bytes += bytes;
    }
    total += bytes;
    count++;
  }
  const largest = (depth: number): number => {
    const sizes = new Map<string, number>();
    for (const [key, group] of groups) {
      const prefix = key.slice(0, depth);
      // The braces, and a comma between members.
      sizes.set(prefix, (sizes.get(prefix) ?? 1) + group.bytes + group.members.length);
    }
    return Math.max(0, ...sizes.values());
  };
  let depth = chunkDepthFor(total);
  while (depth < MAX_CHUNK_DEPTH && largest(depth) > CHUNK_SPLIT_BYTES) depth++;
  const members = new Map<string, string[]>();
  for (const key of [...groups.keys()].sort()) {
    const prefix = key.slice(0, depth);
    const list = members.get(prefix);
    if (list === undefined) members.set(prefix, [...groups.get(key)!.members]);
    else list.push(...groups.get(key)!.members);
  }
  const chunks = new Map<string, string>();
  for (const [key, list] of members) chunks.set(key, `{${list.join(',')}}`);
  return { depth, chunks, records: count };
}
