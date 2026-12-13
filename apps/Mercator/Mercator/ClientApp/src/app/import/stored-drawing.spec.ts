// @vitest-environment node
import type { RecordObject } from '@mintplayer/mercator-cad';
import { gzipText, type CellRecords } from '@mintplayer/mercator-render';
import { describe, expect, it, vi } from 'vitest';
import { StoredDrawing, writeStoredDrawing, type StoredDrawingSource } from './stored-drawing';

// The saved drawing on its way to a conversion (docs/mercator_surveying_PRD.md D26, M9). Workers do this, and jsdom's Blob has no
// stream.

/** A directory of the browser's private file system, in memory. */
function folder(): FileSystemDirectoryHandle & { files: Map<string, Blob> } {
  const files = new Map<string, Blob>();
  const handle = (name: string) => ({
    getFile: async () => files.get(name)!,
    createWritable: async () => {
      const parts: BlobPart[] = [];
      return {
        // The bytes as they are now: a writer may reuse its buffer.
        write: async (part: BlobPart) => void parts.push(part instanceof Uint8Array ? part.slice() : part),
        close: async () => void files.set(name, new Blob(parts)),
        abort: async () => undefined,
      };
    },
  });
  return { files, getFileHandle: async (name: string) => handle(name) } as unknown as FileSystemDirectoryHandle & { files: Map<string, Blob> };
}

/** As the server stores a cell: a record a line. */
const gzipped = (cell: CellRecords): Promise<ArrayBuffer> => gzipText(cell.map((line) => JSON.stringify(line)).join('\n'));

const record = (value: number): RecordObject => ({ $t: 'Line', value });

function source(cells: readonly CellRecords[]): StoredDrawingSource {
  return {
    head: { schema: 3, document: { $t: 'CadDocument', name: 'Zoé' }, records: new Map([['1', record(1)], ['2', record(2)]]) },
    blocks: [['30', record(30)]],
    cells: cells.map((cell, i) => ({ name: `c${i}`, entities: cell.length })),
    bytes: (name) => gzipped(cells[Number(name.slice(1))]),
  };
}

describe('the saved drawing for a conversion', () => {
  it('reads back what was written, the cells in their order', async () => {
    const cells: CellRecords[] = Array.from({ length: 9 }, (_, i) => [[`A${i}`, record(i)], [`B${i}`, record(i * 2)]]);
    const at = folder();
    const progress = vi.fn();
    await writeStoredDrawing(at, source(cells), progress);
    expect(progress.mock.calls.at(0)).toEqual([0, 9]);
    expect(progress.mock.calls.at(-1)).toEqual([9, 9]);

    const stored = await StoredDrawing.open(at);
    expect(stored.entities).toBe(18);
    const head = await stored.head();
    expect([head.schema, head.document, [...head.records]]).toEqual([3, { $t: 'CadDocument', name: 'Zoé' }, [['1', record(1)], ['2', record(2)]]]);
    expect(await stored.blocks()).toEqual([['30', record(30)]]);
    const read: CellRecords[] = [];
    for await (const cell of stored.cells()) read.push(cell);
    expect(read).toEqual(cells);
  });

  it('leaves no list behind when a cell cannot be read', async () => {
    const at = folder();
    const broken = { ...source([[['A', record(1)]]]), bytes: () => Promise.reject(new Error('gone')) };
    await expect(writeStoredDrawing(at, broken, () => undefined)).rejects.toThrow('gone');
    expect([...at.files.keys()]).toEqual([]);
  });
});
