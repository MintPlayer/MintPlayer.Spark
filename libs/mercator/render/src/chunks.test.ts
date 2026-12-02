import { describe, expect, it } from 'vitest';
import { chunkDepthFor, chunkHead, chunkKeyOf, MAX_CHUNK_DEPTH } from './chunks';

// The same handles and hashes are asserted against the server's DrawingService.ChunkKeyOf in DrawingServiceTests, so
// the browser and the server put every head record in the same chunk.
const GOLDEN: [string, string][] = [
  ['1', '551f758f'],
  ['1F', '65b502e3'],
  ['2A0', '8d9763b8'],
  ['FFFF', '59a7b0a3'],
  ['7FFFFFFFFFFFFFFF', '369d24a0'],
  ['10000000', 'fea5dd4d'],
];

describe('the head chunks (D32, §5.14)', () => {
  it('hashes a handle as the server does', () => {
    for (const [handle, hash] of GOLDEN) {
      expect(chunkKeyOf(handle, 8), handle).toBe(hash);
      expect(chunkKeyOf(handle, 3), handle).toBe(hash.slice(0, 3));
    }
  });

  it('chooses the depth from the size, as the server does', () => {
    expect(chunkDepthFor(0)).toBe(1);
    expect(chunkDepthFor(16 * 64 * 1024)).toBe(1);
    expect(chunkDepthFor(16 * 64 * 1024 + 1)).toBe(2);
    expect(chunkDepthFor(10 ** 12)).toBe(MAX_CHUNK_DEPTH);
  });

  it('puts each record in its chunk once, as one JSON object per chunk', () => {
    const records: [string, unknown][] = [];
    for (let handle = 1; handle <= 5000; handle++) records.push([handle.toString(16).toUpperCase(), { $t: 'Layer', name: `L${handle}` }]);
    const head = chunkHead(records);
    expect(head.records).toBe(5000);
    let seen = 0;
    for (const [key, json] of head.chunks) {
      expect(key).toHaveLength(head.depth);
      const members = JSON.parse(json) as Record<string, { name: string }>;
      for (const [handle, record] of Object.entries(members)) {
        expect(chunkKeyOf(handle, head.depth)).toBe(key);
        expect(record.name).toBe(`L${parseInt(handle, 16)}`);
        seen++;
      }
    }
    expect(seen).toBe(5000);
  });

  it('goes a level deeper while a chunk passes the split size', () => {
    // 20 records of 300 KB: depth 2 by their size (6 MB over 256 chunks), but a chunk with one of them passes 256 KB.
    const big = 'x'.repeat(300 * 1024);
    const records: [string, unknown][] = [];
    for (let handle = 1; handle <= 20; handle++) records.push([handle.toString(16).toUpperCase(), { big }]);
    const head = chunkHead(records);
    expect(chunkDepthFor(20 * 300 * 1024)).toBe(2);
    expect(head.depth).toBe(MAX_CHUNK_DEPTH);
  });
});
