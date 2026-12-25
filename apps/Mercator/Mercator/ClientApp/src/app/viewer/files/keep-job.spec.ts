import { describe, expect, it, vi } from 'vitest';
import { totalStationJob } from '../points/survey-file.testing';
import type { DrawingFilesService } from './drawing-files.service';
import type { DrawingFileInfo } from './file-types';
import { keepJob, newestOfSource, newSourceId, sourceOfJob } from './keep-job';

// A job is a source, by its id (docs/mercator_field_notes_PRD.md D42): the same file or a newer version of it is the source it was, and the
// drawing keeps each file of a source once.

const A = 'a'.repeat(32);
const B = 'b'.repeat(32);

const kept = (id: string, name: string, bytes: number, source: string | null, createdAt: string, kind: DrawingFileInfo['kind'] = 'job'): DrawingFileInfo => ({
  id,
  name,
  kind,
  contentType: 'application/octet-stream',
  bytes,
  sha256: '',
  width: 0,
  height: 0,
  createdAt,
  source,
  download: '',
});

function filesOf(list: DrawingFileInfo[], bytes: ReadonlyMap<string, Uint8Array> = new Map()) {
  const upload = vi.fn(async () => list[0]);
  const download = vi.fn(async (_: string, id: string) => new Blob([(bytes.get(id) ?? new Uint8Array()) as BlobPart]));
  const files = { list: async () => ({ files: list, storageBytes: 0, maxStorageBytes: 1 }), upload, download } as unknown as DrawingFilesService;
  return { files, upload, download };
}

describe('the source of a job', () => {
  const job = totalStationJob();

  it('is new: 32 lower-case hexadecimal digits', () => {
    expect(newSourceId()).toMatch(/^[0-9a-f]{32}$/u);
    expect(newSourceId()).not.toBe(newSourceId());
  });

  it('is that of the kept file with its name and size, without downloading it', async () => {
    const { files, download } = filesOf([kept('f1', 'Street.job', job.length, A, '2026-12-01T00:00:00Z')]);
    expect(await sourceOfJob(files, 'd1', job, 'Street.job')).toBe(A);
    expect(download).not.toHaveBeenCalled();
  });

  it('is none of a kept job that it doesn’t extend: then it is a source of its own', async () => {
    const other = totalStationJob(0, [150500, 170500]);
    const { files, download } = filesOf([kept('f1', 'Other.job', other.length, B, '2026-12-01T00:00:00Z')], new Map([['f1', other]]));
    expect(await sourceOfJob(files, 'd1', job, 'Street.job')).toBeNull();
    expect(download).toHaveBeenCalledWith('d1', 'f1');
  });

  it('is held by the newest file of the source', () => {
    const list = [kept('f1', 'Street.job', 10, A, '2026-12-01T00:00:00Z'), kept('f2', 'Street.job', 20, A, '2026-12-02T00:00:00Z'), kept('f3', 'Other.job', 5, B, '2026-12-03T00:00:00Z')];
    expect(newestOfSource(list, A)?.id).toBe('f2');
    expect(newestOfSource(list, 'c'.repeat(32))).toBeNull();
  });
});

describe('a JobXML as a source (D53)', () => {
  // Made up: a record each, by its kind, id and time. The server keeps the file written anew, so the bytes differ from what was sent.
  const xml = (...ids: string[]): Uint8Array =>
    new TextEncoder().encode(
      `<?xml version="1.0" encoding="UTF-8"?><JOBFile jobName="a" version="5.72"><FieldBook>${ids.map((id) => `<PointRecord ID="${id}" TimeStamp="2026-01-02T10:00:00"><Name>${id}</Name></PointRecord>`).join('')}</FieldBook></JOBFile>`,
    );
  const keptXml = xml('00000009');
  const sent = xml('00000009', '0000000a');

  it('is the source of the kept JobXML it holds every record of, and of no `.job`', async () => {
    const job = totalStationJob();
    const list = [kept('f1', 'Street.jxl', keptXml.length + 7, A, '2026-12-01T00:00:00Z', 'jobxml'), kept('f2', 'Street.job', job.length, B, '2026-12-02T00:00:00Z')];
    const { files, download } = filesOf(list, new Map([['f1', keptXml]]));
    expect(await sourceOfJob(files, 'd1', sent, 'Street.jxl')).toBe(A);
    expect(download.mock.calls.map(([, id]) => id)).toEqual(['f1']);
    // Fewer records than the kept one: another job.
    expect(await sourceOfJob(files, 'd1', xml('0000000a'), 'Street.jxl')).toBeNull();
  });

  it('is had when the newest file of its source holds every record of it, whatever its bytes', async () => {
    const list = [kept('f1', 'Street.jxl', 1, A, '2026-12-01T00:00:00Z', 'jobxml')];
    const { files, upload } = filesOf(list, new Map([['f1', sent]]));
    expect(await keepJob(files, 'd1', new Blob([keptXml as BlobPart]), 'Street.jxl', A)).toBe('had');
    expect(upload).not.toHaveBeenCalled();
    // Measured further than the kept one: a newer version, sent.
    const { files: older, upload: sends } = filesOf(list, new Map([['f1', keptXml]]));
    expect(await keepJob(older, 'd1', new Blob([sent as BlobPart]), 'Street.jxl', A)).toBe('kept');
    expect(sends).toHaveBeenCalledTimes(1);
  });
});

describe('keeping a job', () => {
  const job = new Blob([totalStationJob() as BlobPart]);

  it('sends it as a version of its source', async () => {
    const { files, upload } = filesOf([]);
    expect(await keepJob(files, 'd1', job, 'Street.job', A)).toBe('kept');
    expect(upload).toHaveBeenCalledWith('d1', job, 'Street.job', { source: A });
  });

  it('doesn’t send a file the source has already', async () => {
    const { files, upload } = filesOf([kept('f1', 'Street.job', job.size, A, '2026-12-01T00:00:00Z')]);
    expect(await keepJob(files, 'd1', job, 'Street.job', A)).toBe('had');
    expect(upload).not.toHaveBeenCalled();
    // The same file of another source is sent: it is that source's.
    expect(await keepJob(files, 'd1', job, 'Street.job', B)).toBe('kept');
  });
});
