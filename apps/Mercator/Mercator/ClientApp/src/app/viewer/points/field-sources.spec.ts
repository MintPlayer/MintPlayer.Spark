import { describe, expect, it, vi } from 'vitest';
import type { DrawingFilesService } from '../files/drawing-files.service';
import type { DrawingFileInfo } from '../files/file-types';
import { FieldSources, fieldOfFile } from './field-sources';
import { totalStationJob } from './survey-file.testing';

// docs/mercator_field_notes_PRD.md D44: a source's field data is read from its newest kept file when it is first asked for, and kept while
// the drawing is open.

const A = 'a'.repeat(32);

const kept = (id: string, source: string, createdAt: string): DrawingFileInfo => ({
  id,
  name: `${id}.job`,
  kind: 'job',
  contentType: 'application/octet-stream',
  bytes: 1,
  sha256: '',
  width: 0,
  height: 0,
  createdAt,
  source,
  download: '',
});

function sources(list: DrawingFileInfo[]) {
  const job = totalStationJob();
  const download = vi.fn(async () => new Blob([job as BlobPart]));
  const files = { list: async () => ({ files: list, storageBytes: 0, maxStorageBytes: 1 }), download } as unknown as DrawingFilesService;
  return { field: new FieldSources(files, () => 'd1'), download };
}

describe('the field data of a drawing’s sources', () => {
  it('is read from the newest file of the source, once', async () => {
    const { field, download } = sources([kept('f1', A, '2026-12-01T00:00:00Z'), kept('f2', A, '2026-12-02T00:00:00Z')]);
    const read = await field.of(A);
    expect(read?.name).toBe('f2.job');
    expect(read?.field.points.size).toBeGreaterThan(0);
    await field.of(A);
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith('d1', 'f2');
    // A newer file was kept: the source is read again.
    field.forget();
    await field.of(A);
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('is none for a source the drawing keeps no file of, and a download that failed is tried again', async () => {
    const { field, download } = sources([kept('f1', A, '2026-12-01T00:00:00Z')]);
    expect(await field.of('b'.repeat(32))).toBeNull();
    download.mockRejectedValueOnce(new Error('404'));
    expect(await field.of(A)).toBeNull();
    expect(await field.of(A)).not.toBeNull();
  });

  it('is none for a file that is not a job, or a job that can’t be read', () => {
    expect(fieldOfFile({ kind: 'image' }, totalStationJob())).toBeNull();
    expect(fieldOfFile({ kind: 'job' }, new Uint8Array(60))).toBeNull();
  });

  it('is read from a kept JobXML as from a job (D53)', () => {
    const text = `<?xml version="1.0" encoding="UTF-8"?><JOBFile jobName="a" version="5.72"><FieldBook><PointRecord ID="0000000a" TimeStamp="2026-01-02T10:00:00"><Name>P1</Name><Notes><Note>Made up</Note></Notes></PointRecord></FieldBook></JOBFile>`;
    expect(fieldOfFile({ kind: 'jobxml' }, new TextEncoder().encode(text))?.points.get(10)?.notes).toEqual(['Made up']);
    expect(fieldOfFile({ kind: 'jobxml' }, new TextEncoder().encode('<JOBFile'))).toBeNull();
  });
});
