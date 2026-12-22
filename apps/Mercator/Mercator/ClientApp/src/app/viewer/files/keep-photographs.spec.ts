import { describe, expect, it, vi } from 'vitest';
import type { DrawingFilesService } from './drawing-files.service';
import { FileError, type DrawingFileInfo } from './file-types';
import { keepPhotographs } from './keep-photographs';

// docs/mercator_field_notes_PRD.md D50: every photograph of a job's folder is kept with its drawing, under the job's source.

const A = 'a'.repeat(32);
const photo = (name: string, bytes = 3): File => new File([new Uint8Array(bytes)], name, { type: 'image/jpeg' });
const kept = (name: string, bytes: number, source: string | null): DrawingFileInfo => ({
  id: name,
  name,
  kind: 'image',
  contentType: 'image/jpeg',
  bytes,
  sha256: '',
  width: 1,
  height: 1,
  createdAt: '2026-12-01T00:00:00Z',
  source,
  download: '',
});

function filesOf(present: DrawingFileInfo[]) {
  const upload = vi.fn<(key: string, file: Blob, name: string, options: { source: string }) => Promise<unknown>>(async () => undefined);
  const files = { list: async () => ({ files: present, storageBytes: 0, maxStorageBytes: 1 }), upload } as unknown as DrawingFilesService;
  return { files, upload };
}

describe('keeping the photographs of a job', () => {
  it('sends each one the source doesn’t have yet, under the source, and says how far it is', async () => {
    const { files, upload } = filesOf([kept('IMG_0001.JPG', 3, A), kept('IMG_0002.jpg', 3, 'b'.repeat(32))]);
    const progress = vi.fn();
    const done = await keepPhotographs(files, 'd1', A, [photo('img_0001.jpg'), photo('IMG_0002.jpg'), photo('IMG_0003.jpg')], progress);
    // The first is the source's already, whatever its case; the second is another source's.
    expect(upload.mock.calls.map(([key, , name, options]) => [key, name, options])).toEqual([
      ['d1', 'IMG_0002.jpg', { source: A }],
      ['d1', 'IMG_0003.jpg', { source: A }],
    ]);
    expect(done).toEqual({ kept: 2, refused: [] });
    expect(progress.mock.calls.at(-1)).toEqual([2, 2]);
  });

  it('goes on after a photograph is refused, and stops when there is no more room', async () => {
    const { files, upload } = filesOf([]);
    upload.mockRejectedValueOnce(new FileError('Not a picture.', 'file.type'));
    expect(await keepPhotographs(files, 'd1', A, [photo('a.jpg'), photo('b.jpg')])).toEqual({ kept: 1, refused: [{ name: 'a.jpg', why: 'Not a picture.' }] });
    upload.mockReset();
    upload.mockRejectedValueOnce(new FileError('Full.', 'quota.storage'));
    expect(await keepPhotographs(files, 'd1', A, [photo('a.jpg'), photo('b.jpg'), photo('c.jpg')])).toEqual({
      kept: 0,
      refused: ['a.jpg', 'b.jpg', 'c.jpg'].map((name) => ({ name, why: 'Full.' })),
    });
    expect(upload).toHaveBeenCalledTimes(1);
  });
});
