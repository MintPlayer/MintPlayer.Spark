import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import {
  CloudTiles,
  cachedIn,
  errorOf,
  folderDisk,
  gunzipJson,
  gzipJson,
  keepRemote,
  keptIn,
  measureCloud,
  planSlabs,
  readSlabs,
  remoteDisk,
  slabbed,
  type CloudDisk,
  type CloudMeasure,
  type CloudProblem,
  type KeptCloud,
  type SlabSource,
} from '@mintplayer/mercator-cloud';
import type { StationPlace } from '@mintplayer/mercator-formats';
import { SparkUploadSessionsService, type SparkUploadSession } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { describeRefusal } from '../import/refusal';
import { alone, canKeepClouds, cloudFolder, dropCloud, folderCache, sweepClouds } from './cloud-folders';
import type { CloudFile, CloudRequest, CloudResponse, SeenCloud } from './cloud.protocol';
import { cloudScans, matchCloud, type ScanComparison } from './scan-match';

/** A file isn't there, or was thrown away after it was opened. */
const isGone = (error: unknown): boolean => error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'NotReadableError');

/** A cloud whose tiles are in this browser. */
export class OpenCloud {
  private readonly missed = signal(false);
  /** Its tiles were thrown away while it was open: at a sign-out in another tab, or by the browser. */
  readonly gone = this.missed.asReadonly();

  constructor(
    readonly kept: KeptCloud,
    readonly measure: CloudMeasure,
    private readonly disk: Pick<CloudDisk, 'open'>,
  ) {}

  /** A window and a camera's picture each have some of their own, because each shows them in its own colours. */
  tiles(): CloudTiles {
    const open: CloudDisk['open'] = async (name) => {
      const file = await this.watched(this.disk.open(name));
      return { size: file.size, read: (at, length) => this.watched(file.read(at, length)) };
    };
    return new CloudTiles(this.kept.index, { open }, this.measure);
  }

  private async watched<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (isGone(error)) this.missed.set(true);
      throw error;
    }
  }
}

/** There is no room for the tiles: how many bytes they need, and how many there are. */
export class CloudRoomError extends Error {
  constructor(
    readonly needed: number,
    readonly free: number,
  ) {
    super(`The tiles need ${needed} bytes, and there are ${free}.`);
    this.name = 'CloudRoomError';
  }
}

/** The upload session's kind: Mercator's cloud handler (`PointCloudUploadHandler`). */
export const CLOUD_UPLOAD_KIND = 'mercator.cloud';

/** How many slabs (4 MB each) are in memory as parts, while they wait to be sent. */
const SLABS_AT_ONCE = 8;

/** A cloud's tiles on their way to the server, for the page to show: this tab has to stay open until it is done (field notes PRD D55). */
export interface CloudUpload {
  readonly state: 'sending' | 'failed';
  /** Bytes the server acknowledged, and all of them; 0 while the slabs are being counted. */
  readonly done: number;
  readonly total: number;
  /** The sentence for the user, when it failed. */
  readonly error?: string;
}

/** A cloud as `GET /api/mercator/point-clouds` lists it. */
export interface ServerCloud {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly fingerprint: string;
  readonly points: number;
  /** The tiles are on the server, so a browser without them fetches them. */
  readonly stored: boolean;
  readonly tileBytes: number;
  readonly slabs: number;
}

/** A cloud's document, as the server is told of it. */
export interface NewCloud {
  readonly name: string;
  readonly crs: string | null;
  /** How many metres the unit of its files is. */
  readonly unit: number;
}

/** The part of a worker that this needs, for the tests to stand in for. */
export interface CloudWorker {
  postMessage(request: CloudRequest): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<CloudResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

const startWorker = (): CloudWorker => new Worker(new URL('./cloud.worker', import.meta.url), { type: 'module' }) as unknown as CloudWorker;

/** Files that were chosen, and the worker that has them open. */
export class CloudFiles {
  private readonly worker: CloudWorker;
  private waiting: { readonly heard: (response: CloudResponse) => void; readonly failed: (error: Error) => void } | null = null;

  constructor(start: () => CloudWorker = startWorker) {
    this.worker = start();
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'failed') this.end(errorOf(data.trouble));
      else this.waiting?.heard(data);
    };
    this.worker.onerror = ({ message }) => this.end(new Error(message ?? 'The worker stopped.'));
  }

  /** `source` is that of the job whose scans are among the files (docs/mercator_field_notes_PRD.md D42). */
  look(files: readonly CloudFile[], source?: string): Promise<SeenCloud> {
    return this.ask({ type: 'look', files, ...(source === undefined ? {} : { source }) }, (response) => (response.type === 'seen' ? response.cloud : null));
  }

  make(folder: string, progress: (part: number) => void): Promise<KeptCloud> {
    return this.ask({ type: 'make', folder }, (response) => {
      if (response.type === 'progress') progress(response.part);
      return response.type === 'made' ? response.cloud : null;
    });
  }

  /** Whatever it is doing stops, and is an `AbortError`. */
  close(): void {
    this.worker.terminate();
    this.end(new DOMException('It was stopped.', 'AbortError'));
  }

  private ask<T>(request: CloudRequest, answer: (response: CloudResponse) => T | null): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiting = {
        heard: (response) => {
          const value = answer(response);
          if (value === null) return;
          this.waiting = null;
          resolve(value);
        },
        failed: reject,
      };
      this.worker.postMessage(request);
    });
  }

  private end(error: Error): void {
    this.waiting?.failed(error);
    this.waiting = null;
  }
}

/**
 * The user's point clouds in this browser (docs/mercator_point_clouds_PRD.md D1, D2): the server knows each cloud, and never has its points; those are in the
 * browser's private storage, as tiles.
 */
@Injectable({ providedIn: 'root' })
export class PointCloudsService {
  private readonly http = inject(HttpClient);
  private readonly sessions = inject(SparkUploadSessionsService);
  private readonly lang = inject(SparkLanguageService);
  private swept: Promise<void> | null = null;
  private readonly sending = signal<ReadonlyMap<string, CloudUpload>>(new Map());

  readonly possible = canKeepClouds();

  /** The clouds that are being sent to the server, by their key; one that failed stays until it is sent again or dismissed. */
  readonly uploads = this.sending.asReadonly();

  /** The caller's clouds as the server has them: also those whose tiles are not in this browser. */
  async list(): Promise<readonly ServerCloud[]> {
    const { clouds } = await firstValueFrom(this.http.get<{ clouds: ServerCloud[] }>('/api/mercator/point-clouds'));
    return clouds;
  }

  /**
   * Whether the tiles of `points` points would fit the account's storage and the server's disk, asked before they are made (field notes PRD D55). A refusal
   * comes as the error of the call, with the room it needs.
   */
  async checkRoom(points: number): Promise<void> {
    await firstValueFrom(this.http.post('/api/mercator/point-clouds/room', { points }));
  }

  /** To look into files with, and then make a cloud of them. */
  files(): CloudFiles {
    return new CloudFiles();
  }

  /**
   * Null when its points aren't in this browser and can't be fetched. A cloud that was made here is read from its own tiles; one that is on the server
   * (`key` is its key, given only when the server has all its tiles, field notes PRD D55) is read from the server's slabs, which this browser keeps as
   * far as it fetched them.
   */
  async open(fingerprint: string, key?: string): Promise<OpenCloud | null> {
    if (!this.possible) return null;
    void this.sweep();
    const folder = await cloudFolder(fingerprint);
    const disk = folder === null ? null : folderDisk(folder);
    const kept = disk === null ? null : await keptIn(disk);
    if (disk !== null && kept !== null) {
      try {
        return new OpenCloud(kept, await measureCloud(kept.index, disk), disk);
      } catch (error) {
        if (isGone(error)) return null;
        throw error;
      }
    }
    return key === undefined ? null : this.openFromServer(fingerprint, key);
  }

  /** The tiles of a cloud that is on the server, whose folder here is a cache. */
  private async openFromServer(fingerprint: string, key: string): Promise<OpenCloud | null> {
    const folder = await cloudFolder(fingerprint, true);
    if (folder === null) return null;
    const [disk, cache] = [folderDisk(folder), folderCache(folder)];
    let kept = await cachedIn(disk);
    if (kept === null) {
      const zipped = await firstValueFrom(this.http.get(`/api/mercator/point-clouds/${encodeURIComponent(key)}/index`, { responseType: 'arraybuffer' }));
      kept = await gunzipJson<KeptCloud>(new Uint8Array(zipped));
      // Best effort: a browser that can't keep it asks again next time.
      await keepRemote(cache, kept).catch(() => undefined);
    }
    const remote = remoteDisk(kept.index.tiles, this.slabsOf(key), cache);
    return new OpenCloud(kept, await measureCloud(kept.index, remote), remote);
  }

  /** The server's slabs, by range or whole. */
  private slabsOf(key: string): SlabSource {
    const url = (slab: number): string => `/api/mercator/point-clouds/${encodeURIComponent(key)}/slabs/${slab}`;
    return {
      range: async (slab, at, length) => {
        const answer = await firstValueFrom(this.http.get(url(slab), { responseType: 'arraybuffer', headers: { Range: `bytes=${at}-${at + length - 1}` }, observe: 'response' }));
        const bytes = new Uint8Array(answer.body!);
        // A server that ignored the range sent all of it.
        return bytes.length === length ? bytes : bytes.slice(at, at + length);
      },
      whole: async (slab) => new Uint8Array(await firstValueFrom(this.http.get(url(slab), { responseType: 'arraybuffer' }))),
    };
  }

  /**
   * The overlaps of a job's scans (docs/mercator_field_scans_PRD.md D25, D37), matched from the cloud of them in this browser: null when none
   * is here. `source` is the job's (field notes PRD D42); `stations` are the job's own read, which placed the scans.
   */
  async jobOverlaps(source: string, stations: readonly StationPlace[], progress: (done: number, of: number) => void, signal?: AbortSignal): Promise<ScanComparison | null> {
    if (!this.possible) return null;
    const found = await this.jobCloud(source);
    if (found === null) return null;
    const { scans, unplaced } = cloudScans(found.kept, stations);
    const overlaps = await matchCloud(found.fingerprint, scans, progress, signal);
    return overlaps === null ? null : { overlaps, scans: scans.length, unplaced };
  }

  /** Of the user's clouds whose tiles are in this browser, the one made of the job's scans: it names the job's source (D34; field notes PRD D42). */
  private async jobCloud(source: string): Promise<{ readonly fingerprint: string; readonly kept: KeptCloud } | null> {
    const { fingerprints } = await firstValueFrom(this.http.get<{ fingerprints: string[] }>('/api/mercator/point-clouds'));
    for (const fingerprint of fingerprints) {
      const folder = await cloudFolder(fingerprint);
      const kept = folder === null ? null : await keptIn(folderDisk(folder));
      if (kept?.scans?.source === source) return { fingerprint, kept };
    }
    return null;
  }

  /** Makes the tiles, unless they are there already, and then a document of the cloud. */
  async create(files: CloudFiles, seen: SeenCloud, { name, crs, unit }: NewCloud, progress: (part: number) => void): Promise<{ readonly id: string; readonly key: string }> {
    // Refused before the tiles are made, when they won't fit the account's storage or the server's disk (field notes PRD D55).
    await this.checkRoom(seen.points);
    const made = await this.keep(files, seen, progress, async ({ index, files: named }) => {
      const { step, origin } = index.frame;
      const at = (steps: readonly number[], axis: number): number => steps[axis] * step + origin[axis];
      const { min, max } = index.box;
      const box = { minX: at(min, 0), minY: at(min, 1), minZ: at(min, 2), maxX: at(max, 0), maxY: at(max, 1), maxZ: at(max, 2) };
      return firstValueFrom(this.http.post<{ id: string; key: string }>('/api/mercator/point-clouds', { name, points: index.count, crs, unit, box, files: named, fingerprint: seen.fingerprint }));
    });
    // The cloud is shown at once, from the tiles here; they go to the server beside it, while this tab stays open.
    void this.upload(made.key, seen.fingerprint);
    return made;
  }

  /**
   * Sends the tiles of the cloud `key` that are in this browser to the server (field notes PRD D55): cut in slabs of 4 MB, ordered by level and place, each
   * a part of the upload session, and the index, gzipped, last. A break in the connection is retried by the session; closing the tab ends it, and the
   * cloud is sent from the start when this is called again. Never throws: the state is in `uploads`.
   */
  async upload(key: string, fingerprint: string): Promise<void> {
    if (this.sending().get(key)?.state === 'sending') return;
    const set = (state: CloudUpload | null): void =>
      this.sending.update((now) => {
        const next = new Map(now);
        if (state === null) next.delete(key);
        else next.set(key, state);
        return next;
      });
    set({ state: 'sending', done: 0, total: 0 });
    // Held in an object: the closure below sets it, and the catch reads it.
    const open: { session: SparkUploadSession | null } = { session: null };
    const leave = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener('beforeunload', leave);
    try {
      await alone(fingerprint, async () => {
        const folder = await cloudFolder(fingerprint);
        const disk = folder === null ? null : folderDisk(folder);
        const kept = disk === null ? null : await keptIn(disk);
        if (disk === null || kept === null) throw new Error('The tiles of this cloud are not in this browser.');
        const plan = planSlabs(kept.index.tiles);
        const total = plan.sizes.reduce((sum, size) => sum + size, 0);
        const index = await gzipJson(slabbed(kept, plan));
        set({ state: 'sending', done: 0, total });
        const session = (open.session = await this.sessions.open(CLOUD_UPLOAD_KIND, key, { bytes: total }));
        let done = 0;
        let group: { name: string; blob: Blob }[] = [];
        const send = async (): Promise<void> => {
          const before = done;
          const parts = group;
          group = [];
          await this.sessions.upload(session, parts, { onProgress: (sent) => set({ state: 'sending', done: before + sent.bytesDone, total }) });
          done = before + parts.reduce((sum, part) => sum + part.blob.size, 0);
        };
        for await (const { number, bytes } of readSlabs(plan, disk)) {
          group.push({ name: String(number), blob: new Blob([bytes as unknown as BlobPart]) });
          if (group.length === SLABS_AT_ONCE) await send();
        }
        if (group.length > 0) await send();
        // The index is the last part: the server counts the cloud as complete only from the commit.
        await this.sessions.upload(session, [{ name: 'index', blob: new Blob([index as unknown as BlobPart]) }]);
        await this.sessions.commit(session, { slabs: plan.sizes.length, bytes: total });
        open.session = null;
      });
      set(null);
    } catch (error) {
      if (open.session !== null) await this.sessions.abort(open.session).catch(() => undefined);
      set({ state: 'failed', done: 0, total: 0, error: describeRefusal(error, (text, fallback) => this.lang.t(text, fallback)) });
    } finally {
      window.removeEventListener('beforeunload', leave);
    }
  }

  /** A failed upload is given up on the page: its cloud stays, as one whose tiles are in this browser alone. */
  dismissUpload(key: string): void {
    this.sending.update((now) => {
      const next = new Map(now);
      next.delete(key);
      return next;
    });
  }

  /** Makes the tiles of a cloud that has a document already, on another computer or after they were thrown away. */
  restore(files: CloudFiles, seen: SeenCloud, progress: (part: number) => void): Promise<void> {
    return this.keep(files, seen, progress, async () => undefined);
  }

  private async keep<T>(files: CloudFiles, { fingerprint, room }: SeenCloud, progress: (part: number) => void, then: (cloud: KeptCloud) => Promise<T>): Promise<T> {
    // What nobody needs any more makes room first.
    await this.sweep();
    return alone(fingerprint, async () => {
      const here = await cloudFolder(fingerprint);
      const kept = here === null ? null : await keptIn(folderDisk(here));
      if (kept !== null) return then(kept);
      // One that was never finished.
      await dropCloud(fingerprint);
      await this.makeRoom(room);
      let made: KeptCloud;
      try {
        made = await files.make(fingerprint, progress);
      } catch (error) {
        files.close();
        await dropCloud(fingerprint).catch(() => undefined);
        throw error;
      }
      // When the server doesn't take it, the tiles stay for another try.
      return then(made);
    });
  }

  private async makeRoom(needed: number): Promise<void> {
    // Without it the browser may throw the tiles away when its disk gets full.
    await navigator.storage.persist?.().catch(() => false);
    const { quota, usage = 0 } = await navigator.storage.estimate();
    if (quota !== undefined && quota - usage < needed) throw new CloudRoomError(needed, Math.max(0, quota - usage));
  }

  /** Once a visit: throws away the tiles of clouds that were deleted. When the server can't be asked, everything stays. */
  private sweep(): Promise<void> {
    return (this.swept ??= firstValueFrom(this.http.get<{ fingerprints: string[] }>('/api/mercator/point-clouds'))
      .then(({ fingerprints }) => sweepClouds(new Set(fingerprints)))
      .catch(() => void (this.swept = null)));
  }
}

/** Whether something was stopped by the user, and so isn't a failure. */
export const wasStopped = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError';

/** What to tell about a file that couldn't be opened, as a key of the translations. */
export const cloudProblemKey = (problem: CloudProblem): string => `app.cloudProblem${problem[0].toUpperCase()}${problem.slice(1)}`;
