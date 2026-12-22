import type { CloudIndex, CloudMeasure, KeptCloud } from '@mintplayer/mercator-cloud';
import type { HeightRange, Vec3 } from '@mintplayer/mercator-view3d';
import { vi } from 'vitest';
import type { CloudRequest, CloudResponse, SeenCloud } from './cloud.protocol';
import type { CloudWorker } from './point-clouds.service';

// What the tests have instead of a browser's private storage, its locks, and the worker that makes tiles.

type Entry = FakeFolder | Uint8Array;

export class FakeFolder {
  readonly kind = 'directory';
  readonly entries = new Map<string, Entry>();

  constructor(readonly name = '') {}

  private find(name: string): Entry {
    const entry = this.entries.get(name);
    if (entry === undefined) throw new DOMException(`${name} is not there.`, 'NotFoundError');
    return entry;
  }

  async getDirectoryHandle(name: string, { create = false } = {}): Promise<FakeFolder> {
    if (create && !this.entries.has(name)) this.entries.set(name, new FakeFolder(name));
    return this.find(name) as FakeFolder;
  }

  async getFileHandle(name: string): Promise<{ getFile(): Promise<Blob> }> {
    const bytes = this.find(name) as Uint8Array;
    return { getFile: async () => new Blob([bytes as BlobPart]) };
  }

  async removeEntry(name: string): Promise<void> {
    this.find(name);
    this.entries.delete(name);
  }

  async *keys(): AsyncGenerator<string> {
    yield* [...this.entries.keys()];
  }
}

/** Gives the page a private storage of its own; `held` are the names of the locks that are held. */
export function fakeStorage(room = { quota: 1e12, usage: 0 }): { readonly root: FakeFolder; readonly held: Set<string>; readonly clouds: () => string[] } {
  const root = new FakeFolder();
  const held = new Set<string>();
  vi.stubGlobal(
    'navigator',
    Object.assign(Object.create(navigator) as Navigator, {}, {
      get storage() {
        return { getDirectory: async () => root, persist: async () => true, estimate: async () => room };
      },
      get locks() {
        return {
          query: async () => ({ held: [...held].map((name) => ({ name })) }),
          request: async (name: string, use: () => Promise<unknown>) => {
            held.add(name);
            try {
              return await use();
            } finally {
              held.delete(name);
            }
          },
        };
      },
    }),
  );
  return { root, held, clouds: () => [...((root.entries.get('mercator-clouds') as FakeFolder | undefined)?.entries.keys() ?? [])] };
}

/** A cloud without tiles, whose steps are millimetres from this place. */
export const indexOf = (counts: readonly number[], origin: readonly [number, number, number] = [0, 0, 0]): CloudIndex => ({
  version: 1,
  frame: { step: 0.001, origin },
  cube: { corner: [0, 0, 0], bits: 14 },
  box: { min: [0, 0, 0], max: [10_000, 5000, 2000] },
  count: counts.reduce((sum, count) => sum + count, 0),
  lost: 0,
  parts: counts.map((count) => ({ count, has: { brightness: true, kind: false, colors: false } })),
  tiles: [],
});

export const keptOf = (counts: readonly number[], origin?: readonly [number, number, number]): KeptCloud => ({
  index: indexOf(counts, origin),
  names: counts.map((_, i) => `Scan ${i + 1}.las`),
  files: counts.map((points, i) => ({ name: `Scan ${i + 1}.las`, points })),
});

export const measureOf = (heights: HeightRange, min: Vec3, max: Vec3): CloudMeasure => ({ bright: { low: 0, high: 100 }, heights, main: { min, max } });

export const seenOf = (more: Partial<SeenCloud> = {}): SeenCloud => ({
  files: [{ name: 'Scan 1.las', points: 100, parts: 1 }],
  refused: [],
  fingerprint: 'f00d',
  points: 100,
  room: 4000,
  system: { crs: 'EPSG:31370', unit: 1, from: 'file' },
  ...more,
});

/** Answers what it is told to, when it is told to. */
export class FakeCloudWorker implements CloudWorker {
  readonly asked: CloudRequest[] = [];
  stopped = false;
  onmessage: ((event: MessageEvent<CloudResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;

  constructor(private readonly answers: (request: CloudRequest) => readonly CloudResponse[] = () => []) {}

  postMessage(request: CloudRequest): void {
    this.asked.push(request);
    queueMicrotask(() => this.say(...this.answers(request)));
  }

  say(...responses: readonly CloudResponse[]): void {
    for (const data of responses) if (!this.stopped) this.onmessage?.({ data } as MessageEvent<CloudResponse>);
  }

  terminate(): void {
    this.stopped = true;
  }
}
