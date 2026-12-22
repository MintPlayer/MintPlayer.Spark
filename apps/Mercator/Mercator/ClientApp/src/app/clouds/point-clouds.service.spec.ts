import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { gzipJson } from '@mintplayer/mercator-cloud';
import { SparkUploadSessionsService } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alone, clearClouds, cloudFolder, sweepClouds } from './cloud-folders';
import { FakeCloudWorker, FakeFolder, fakeStorage, keptOf, seenOf } from './cloud-test-kit';
import type { CloudRequest, CloudResponse } from './cloud.protocol';
import { CloudFiles, CloudRoomError, PointCloudsService, wasStopped } from './point-clouds.service';

// The user's point clouds in this browser (docs/mercator_point_clouds_PRD.md D1, D2).

const NEW = { name: 'Site', crs: 'EPSG:31370', unit: 1 };
const bytesOf = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));

describe('PointCloudsService', () => {
  let storage: ReturnType<typeof fakeStorage>;
  let http: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
  let progress: number[];

  /** The upload session of the library, as far as this uses it. */
  let sessions: { open: ReturnType<typeof vi.fn>; upload: ReturnType<typeof vi.fn>; commit: ReturnType<typeof vi.fn>; abort: ReturnType<typeof vi.fn> };

  const service = (): PointCloudsService => {
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: SparkUploadSessionsService, useValue: sessions },
        { provide: SparkLanguageService, useValue: { t: (key: string, fallback?: string) => fallback ?? key } },
      ],
    });
    return TestBed.inject(PointCloudsService);
  };
  /** The posts that make a cloud's document, not the question whether there is room. */
  const documents = (): unknown[][] => http.post.mock.calls.filter(([url]) => url === '/api/mercator/point-clouds');
  /** The worker puts the last file of a cloud in its folder, as the real one does. */
  const making = (request: CloudRequest): readonly CloudResponse[] => {
    if (request.type !== 'make') return [];
    const clouds = storage.root.entries.get('mercator-clouds') as FakeFolder | undefined;
    const folder = new FakeFolder();
    folder.entries.set('index.json', bytesOf(keptOf([60, 40], [152_000, 168_000, 10])));
    if (clouds === undefined) {
      const made = new FakeFolder();
      made.entries.set(request.folder, folder);
      storage.root.entries.set('mercator-clouds', made);
    } else clouds.entries.set(request.folder, folder);
    return [{ type: 'progress', part: 0.5 }, { type: 'made', cloud: keptOf([60, 40], [152_000, 168_000, 10]) }];
  };

  beforeEach(() => {
    storage = fakeStorage();
    progress = [];
    http = { get: vi.fn(() => of({ fingerprints: ['f00d'] })), post: vi.fn(() => of({ id: 'pointclouds/1', key: '1', name: 'Site' })) };
    // Whatever is sent to the server after the cloud was made is not what these tests are about: it fails, and the page shows that.
    sessions = { open: vi.fn(async () => ({ id: 's1', data: null })), upload: vi.fn(async () => undefined), commit: vi.fn(async () => ({})), abort: vi.fn(async () => undefined) };
  });

  afterEach(() => vi.unstubAllGlobals());

  it('makes the tiles, and tells the server what is known of the cloud and never a point', async () => {
    const worker = new FakeCloudWorker(making);
    const clouds = service();
    expect(await clouds.create(new CloudFiles(() => worker), seenOf(), NEW, (part) => progress.push(part))).toEqual({ id: 'pointclouds/1', key: '1', name: 'Site' });
    expect(http.post).toHaveBeenCalledWith('/api/mercator/point-clouds', {
      ...NEW,
      points: 100,
      box: { minX: 152_000, minY: 168_000, minZ: 10, maxX: 152_010, maxY: 168_005, maxZ: 12 },
      files: [{ name: 'Scan 1.las', points: 60 }, { name: 'Scan 2.las', points: 40 }],
      fingerprint: 'f00d',
    });
    expect([progress, storage.clouds()]).toEqual([[0.5], ['f00d']]);
    const open = await clouds.open('f00d');
    expect(open!.kept.names).toEqual(['Scan 1.las', 'Scan 2.las']);
    expect(await clouds.open('another')).toBeNull();
  });

  it('has no cloud whose tiles are thrown away while it opens it', async () => {
    const kept = keptOf([60, 40]);
    const tile = { level: 0, x: 0, y: 0, z: 0, count: 100, box: kept.index.box, file: 'tiles.bin', at: 0, bytes: 10 };
    const [clouds, folder] = [new FakeFolder(), new FakeFolder()];
    storage.root.entries.set('mercator-clouds', clouds);
    clouds.entries.set('f00d', folder);
    folder.entries.set('index.json', bytesOf({ ...kept, index: { ...kept.index, tiles: [tile] } }));
    expect(await service().open('f00d')).toBeNull();
  });

  it('doesn\'t read files again whose tiles are there, also after the server refused the cloud', async () => {
    // There is room (field notes PRD D55): the tiles are made, and then the server refuses the cloud's document.
    http.post.mockReturnValueOnce(of(null)).mockReturnValueOnce(throwError(() => new Error('no net')));
    const clouds = service();
    await expect(clouds.create(new CloudFiles(() => new FakeCloudWorker(making)), seenOf(), NEW, () => undefined)).rejects.toThrow('no net');
    const second = new FakeCloudWorker(making);
    await clouds.create(new CloudFiles(() => second), seenOf(), NEW, () => undefined);
    await clouds.restore(new CloudFiles(() => second), seenOf(), () => undefined);
    expect([second.asked, documents().length]).toEqual([[], 2]);
  });

  it('leaves nothing behind of a cloud that was stopped or that failed, and makes one that was never finished anew', async () => {
    const clouds = service();
    const [folder, unfinished] = [new FakeFolder(), new FakeFolder()];
    unfinished.entries.set('w0-1.bin', new Uint8Array(3));
    folder.entries.set('f00d', unfinished);
    storage.root.entries.set('mercator-clouds', folder);
    expect(await clouds.open('f00d')).toBeNull();

    const slow = new FakeCloudWorker();
    const files = new CloudFiles(() => slow);
    const making = clouds.create(files, seenOf(), NEW, () => undefined).catch((error: unknown) => error);
    await vi.waitFor(() => expect(slow.asked).toEqual([{ type: 'make', folder: 'f00d' }]));
    expect([storage.clouds(), storage.held.has('mercator-cloud:f00d')]).toEqual([[], true]);
    files.close();
    expect(wasStopped(await making)).toBe(true);
    expect([slow.stopped, storage.held.size]).toEqual([true, 0]);

    const full = new FakeCloudWorker(() => [{ type: 'failed', trouble: { problem: 'full', message: 'The storage is full.' } }]);
    await expect(clouds.create(new CloudFiles(() => full), seenOf(), NEW, () => undefined)).rejects.toMatchObject({ problem: 'full' });
    expect([full.stopped, storage.clouds()]).toEqual([true, []]);
  });

  it('says how much room there has to be, before it begins: what the worker said the tiles take while they are made', async () => {
    vi.unstubAllGlobals();
    storage = fakeStorage({ quota: 5000, usage: 3000 });
    const worker = new FakeCloudWorker(making);
    const refused = await service().create(new CloudFiles(() => worker), seenOf({ room: 2500 }), NEW, () => undefined).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(CloudRoomError);
    expect([(refused as CloudRoomError).needed, (refused as CloudRoomError).free, worker.asked]).toEqual([2500, 2000, []]);
  });

  it('asks the server whether the tiles will fit before they are made, and makes none when they will not', async () => {
    http.post.mockImplementation((url: string) => (url.endsWith('/room') ? throwError(() => new Error('quota.storage')) : of({ id: 'pointclouds/1', key: '1', name: 'Site' })));
    const worker = new FakeCloudWorker(making);
    await expect(service().create(new CloudFiles(() => worker), seenOf({ points: 5000 }), NEW, () => undefined)).rejects.toThrow('quota.storage');
    expect(http.post).toHaveBeenCalledWith('/api/mercator/point-clouds/room', { points: 5000 });
    expect([worker.asked, documents().length]).toEqual([[], 0]);
  });

  describe('the tiles on the server', () => {
    /** A cloud in this browser, whose three tiles are in one pack of 30 bytes. */
    const madeHere = (): void => {
      const kept = keptOf([60, 40]);
      const tile = (x: number) => ({ level: 1, x, y: 0, z: 0, count: 1, box: kept.index.box, file: 'tiles-0.bin', at: 10 * x, bytes: 10 });
      const [clouds, folder] = [new FakeFolder(), new FakeFolder()];
      storage.root.entries.set('mercator-clouds', clouds);
      clouds.entries.set('f00d', folder);
      folder.entries.set('index.json', bytesOf({ ...kept, index: { ...kept.index, tiles: [tile(0), tile(1), tile(2)] } }));
      folder.entries.set('tiles-0.bin', Uint8Array.from({ length: 30 }, (_, i) => i));
    };

    it('sends the slabs as the parts of a session, the index last, and counts it done at the commit', async () => {
      madeHere();
      const sent: { name: string; size: number }[] = [];
      sessions.upload.mockImplementation(async (_session: unknown, parts: { name: string; blob: Blob }[]) => {
        for (const { name, blob } of parts) sent.push({ name, size: blob.size });
      });
      const clouds = service();
      await clouds.upload('1', 'f00d');
      expect(sessions.open).toHaveBeenCalledWith('mercator.cloud', '1', { bytes: 30 });
      expect(sent.map(({ name }) => name)).toEqual(['1', 'index']);
      expect(sent[0].size).toBe(30);
      expect(sessions.commit).toHaveBeenCalledWith({ id: 's1', data: null }, { slabs: 1, bytes: 30 });
      expect(clouds.uploads().size).toBe(0);
    });

    it('says that it failed, gives the session up, and sends again when asked', async () => {
      madeHere();
      sessions.upload.mockRejectedValueOnce(new Error('The line is down.'));
      const clouds = service();
      await clouds.upload('1', 'f00d');
      expect(clouds.uploads().get('1')).toMatchObject({ state: 'failed', error: 'The line is down.' });
      expect(sessions.abort).toHaveBeenCalled();
      expect(sessions.commit).not.toHaveBeenCalled();
      await clouds.upload('1', 'f00d');
      expect(clouds.uploads().size).toBe(0);
      expect(sessions.commit).toHaveBeenCalledTimes(1);
    });

    it('fails, and says so, for a cloud whose tiles are not in this browser', async () => {
      const clouds = service();
      await clouds.upload('1', 'f00d');
      expect(clouds.uploads().get('1')?.state).toBe('failed');
      expect(sessions.open).not.toHaveBeenCalled();
    });

    it('opens a cloud that is not here from the server\'s index, and keeps nothing it can\'t write', async () => {
      const kept = keptOf([60, 40]);
      const zipped = (await gzipJson(kept)).slice().buffer;
      http.get.mockImplementation((url: string) => (url === '/api/mercator/point-clouds/7/index' ? of(zipped) : of({ fingerprints: ['f00d'] })));
      const clouds = service();
      expect(await clouds.open('f00d')).toBeNull();
      const open = await clouds.open('f00d', '7');
      expect(open!.kept.names).toEqual(['Scan 1.las', 'Scan 2.las']);
      expect(http.get).toHaveBeenCalledWith('/api/mercator/point-clouds/7/index', { responseType: 'arraybuffer' });
    });
  });

  it('says when its worker stopped by itself', async () => {
    const worker = new FakeCloudWorker();
    const looking = new CloudFiles(() => worker).look([]);
    worker.onerror!({ message: 'Out of memory' } as ErrorEvent);
    await expect(looking).rejects.toThrow('Out of memory');
  });
});

describe('the folders of clouds', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('throws away those that no cloud is named after, but not one that is being made', async () => {
    const storage = fakeStorage();
    for (const name of ['kept', 'deleted', 'made now']) await cloudFolder(name, true);
    await alone('made now', () => sweepClouds(new Set(['kept'])));
    expect(storage.clouds()).toEqual(['kept', 'made now']);
    // Another account: all of them.
    await clearClouds(storage.root as unknown as FileSystemDirectoryHandle);
    expect(storage.root.entries.size).toBe(0);
    await clearClouds(storage.root as unknown as FileSystemDirectoryHandle);
    await sweepClouds(new Set());
    expect(await cloudFolder('kept')).toBeNull();
  });
});
