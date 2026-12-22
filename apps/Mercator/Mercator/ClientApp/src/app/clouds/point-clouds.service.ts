import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { CloudTiles, errorOf, folderDisk, keptIn, measureCloud, type CloudDisk, type CloudMeasure, type CloudProblem, type KeptCloud } from '@mintplayer/mercator-cloud';
import type { StationPlace } from '@mintplayer/mercator-formats';
import { firstValueFrom } from 'rxjs';
import { alone, canKeepClouds, cloudFolder, dropCloud, sweepClouds } from './cloud-folders';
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

  /** `job` is the name of the job whose scans are among the files. */
  look(files: readonly CloudFile[], job?: string): Promise<SeenCloud> {
    return this.ask({ type: 'look', files, ...(job === undefined ? {} : { job }) }, (response) => (response.type === 'seen' ? response.cloud : null));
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
  private swept: Promise<void> | null = null;

  readonly possible = canKeepClouds();

  /** To look into files with, and then make a cloud of them. */
  files(): CloudFiles {
    return new CloudFiles();
  }

  /** Null when its points aren't in this browser. */
  async open(fingerprint: string): Promise<OpenCloud | null> {
    if (!this.possible) return null;
    void this.sweep();
    const folder = await cloudFolder(fingerprint);
    if (folder === null) return null;
    const disk = folderDisk(folder);
    const kept = await keptIn(disk);
    if (kept === null) return null;
    try {
      return new OpenCloud(kept, await measureCloud(kept.index, disk), disk);
    } catch (error) {
      if (isGone(error)) return null;
      throw error;
    }
  }

  /**
   * The overlaps of a job's scans (docs/mercator_field_scans_PRD.md D25, D37), matched from the cloud of them in this browser: null when none
   * is here. `stations` are the job's own read, which placed the scans.
   */
  async jobOverlaps(job: string, stations: readonly StationPlace[], progress: (done: number, of: number) => void, signal?: AbortSignal): Promise<ScanComparison | null> {
    if (!this.possible) return null;
    const found = await this.jobCloud(job);
    if (found === null) return null;
    const { scans, unplaced } = cloudScans(found.kept, stations);
    const overlaps = await matchCloud(found.fingerprint, scans, progress, signal);
    return overlaps === null ? null : { overlaps, scans: scans.length, unplaced };
  }

  /** Of the user's clouds whose tiles are in this browser, the one made of the job's scans: it names the job (D34). */
  private async jobCloud(job: string): Promise<{ readonly fingerprint: string; readonly kept: KeptCloud } | null> {
    const { fingerprints } = await firstValueFrom(this.http.get<{ fingerprints: string[] }>('/api/mercator/point-clouds'));
    for (const fingerprint of fingerprints) {
      const folder = await cloudFolder(fingerprint);
      const kept = folder === null ? null : await keptIn(folderDisk(folder));
      if (kept?.scans?.job === job) return { fingerprint, kept };
    }
    return null;
  }

  /** Makes the tiles, unless they are there already, and then a document of the cloud. */
  create(files: CloudFiles, seen: SeenCloud, { name, crs, unit }: NewCloud, progress: (part: number) => void): Promise<{ readonly id: string; readonly key: string }> {
    return this.keep(files, seen, progress, ({ index, files: named }) => {
      const { step, origin } = index.frame;
      const at = (steps: readonly number[], axis: number): number => steps[axis] * step + origin[axis];
      const { min, max } = index.box;
      const box = { minX: at(min, 0), minY: at(min, 1), minZ: at(min, 2), maxX: at(max, 0), maxY: at(max, 1), maxZ: at(max, 2) };
      return firstValueFrom(this.http.post<{ id: string; key: string }>('/api/mercator/point-clouds', { name, points: index.count, crs, unit, box, files: named, fingerprint: seen.fingerprint }));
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
