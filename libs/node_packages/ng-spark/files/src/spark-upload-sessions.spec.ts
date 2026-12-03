import { TestBed } from '@angular/core/testing';
import { HttpRequest, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { SparkProgress, sparkProgressPercent } from './spark-progress';
import { SparkUploadPart, SparkUploadProgress, SparkUploadSessionsService, sparkUploadBatches } from './spark-upload-sessions.service';

function part(name: string, size: number): SparkUploadPart {
  return { name, blob: new Blob([new Uint8Array(size)]), meta: { size } };
}

describe('sparkUploadBatches (D34)', () => {
  it('packs parts in their order up to the size and the count, and sends a larger part alone', () => {
    const batches = sparkUploadBatches([part('a', 4), part('b', 4), part('c', 4), part('big', 20), part('d', 1), part('e', 1), part('f', 1)], 10, 2);
    expect(batches.map(b => b.map(p => p.name))).toEqual([['a', 'b'], ['c'], ['big'], ['d', 'e'], ['f']]);
  });
});

describe('SparkUploadSessionsService (D34)', () => {
  let http: HttpTestingController;
  let service: SparkUploadSessionsService;
  const session = { id: 'abc', data: null };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(SparkUploadSessionsService);
  });
  afterEach(() => http.verify());

  async function next(match: (req: HttpRequest<unknown>) => boolean): Promise<TestRequest> {
    let found: TestRequest[] = [];
    await vi.waitFor(() => {
      found = http.match(match);
      if (found.length === 0) throw new Error('no request yet');
    });
    expect(found).toHaveLength(1);
    return found[0];
  }

  const parts = (req: HttpRequest<unknown>) => req.url === '/spark/files/sessions/abc/parts';

  it('opens a session with the kind, the target and the data', async () => {
    const pending = service.open('mercator.drawing', 'd-1', { baseVersion: 3 });
    const req = await next(r => r.url === '/spark/files/sessions');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ kind: 'mercator.drawing', target: 'd-1', data: { baseVersion: 3 } });
    req.flush({ id: 'abc', data: { generation: 'g' } });
    expect(await pending).toEqual({ id: 'abc', data: { generation: 'g' } });
  });

  it('sends each batch as its parts field and then its parts, and reports what was acknowledged', async () => {
    const reports: SparkUploadProgress[] = [];
    const pending = service.upload(session, [part('a', 4), part('b', 4), part('c', 4)], { batchBytes: 8, concurrency: 1, onProgress: p => reports.push(p) });

    const first = await next(parts);
    const form = first.request.body as FormData;
    expect(JSON.parse(form.get('parts') as string)).toEqual([{ name: 'a', size: 4, meta: { size: 4 } }, { name: 'b', size: 4, meta: { size: 4 } }]);
    expect((form.getAll('part') as File[]).map(f => f.name)).toEqual(['a', 'b']);
    // One in flight: the second batch waits for the first.
    expect(http.match(parts)).toHaveLength(0);
    first.flush({ parts: 2, bytes: 8 });
    (await next(parts)).flush({ parts: 1, bytes: 4 });
    await pending;

    expect(reports.map(r => [r.bytesDone, r.partsDone])).toEqual([[0, 0], [8, 2], [12, 3]]);
    expect(reports[0].bytesTotal).toBe(12);
  });

  it('retries a batch that failed or was throttled, and waits its Retry-After', async () => {
    const pending = service.upload(session, [part('a', 4)], { baseDelayMs: 1 });
    (await next(parts)).flush(null, { status: 503, statusText: 'Unavailable' });
    (await next(parts)).flush(null, { status: 429, statusText: 'Too Many', headers: { 'Retry-After': '0' } });
    (await next(parts)).flush({ parts: 1, bytes: 4 });
    await expect(pending).resolves.toBeUndefined();
  });

  it('stops at a refusal it cannot retry, sending no further batch', async () => {
    const pending = service.upload(session, [part('a', 4), part('b', 4)], { batchBytes: 4, concurrency: 1, baseDelayMs: 1 });
    (await next(parts)).flush({ error: 'Over quota.', code: 'quota.storage' }, { status: 413, statusText: 'Too Large' });
    await expect(pending).rejects.toMatchObject({ status: 413 });
    expect(http.match(parts)).toHaveLength(0);
  });

  it('aborts the session on the server when the signal aborts', async () => {
    const controller = new AbortController();
    const pending = service.upload(session, [part('a', 4)], { signal: controller.signal });
    const req = await next(parts);
    controller.abort();
    await vi.waitFor(() => expect(req.cancelled).toBe(true));
    (await next(r => r.method === 'DELETE' && r.url === '/spark/files/sessions/abc')).flush(null, { status: 204, statusText: 'No Content' });
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('commits with the data, retrying a lost answer', async () => {
    const pending = service.commit<{ version: number }>(session, { head: {} }, { baseDelayMs: 1 });
    (await next(r => r.url === '/spark/files/sessions/abc/commit')).error(new ProgressEvent('error'), { status: 0, statusText: '' });
    const req = await next(r => r.url === '/spark/files/sessions/abc/commit');
    expect(req.request.body).toEqual({ data: { head: {} } });
    req.flush({ version: 4 });
    expect(await pending).toEqual({ version: 4 });
  });
});

describe('SparkProgress (D34)', () => {
  it('moves each phase from pending through active to done or failed', () => {
    const progress = new SparkProgress([
      { key: 'read', label: 'Reading', unit: 'bytes', total: 200 },
      { key: 'upload', label: 'Uploading', unit: 'bytes' },
    ]);
    expect(progress.current()).toBeNull();

    progress.report('read', 50);
    expect(progress.current()?.key).toBe('read');
    expect(sparkProgressPercent(progress.phases()[0])).toBe(25);

    progress.finish('read');
    progress.start('upload');
    expect(sparkProgressPercent(progress.phases()[0])).toBe(100);
    expect(sparkProgressPercent(progress.phases()[1])).toBe(0);

    progress.fail();
    expect(progress.phases()[1].state).toBe('failed');
    expect(progress.failed()).toBe(true);
  });
});
