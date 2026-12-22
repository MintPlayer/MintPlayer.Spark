import { signal, type Signal } from '@angular/core';
import type { KeptSurveyJob } from '@mintplayer/mercator-cad';
import type { LayerState } from '@mintplayer/mercator-render';
import { unitsPerMetreOf } from '@mintplayer/mercator-snap';
import { startViewWorker } from '../view-worker';
import type { ViewRequest, ViewResponse } from '../view.protocol';
import { WorkerSpace } from './worker-space';

// Stored drawings that are only looked at in 3D (docs/mercator_3d_views_PRD.md D27): each has a worker of its own, the editor's, that is asked for
// nothing but its cells in space.

/** A stored drawing that is open. */
export interface StoredDrawing {
  readonly space: WorkerSpace;
  readonly crs: string;
  /** Millimetres in one of its units. */
  readonly unit: number;
  readonly layers: readonly LayerState[];
  /** The corrections it keeps of its jobs (docs/mercator_field_scans_PRD.md D34): the scans of a job's cloud move with them. */
  readonly jobs: Signal<readonly KeptSurveyJob[]>;
}

/** A drawing that somebody needs, as it was saved last. */
export interface WantedDrawing {
  readonly key: string;
  readonly version: string;
}

/** What a drawing is read by: a worker, or in a test what stands in for it. */
export interface DrawingPort {
  post(request: ViewRequest): void;
  stop(): void;
}

export type DrawingStarter = (heard: (message: ViewResponse) => void, broken: (error: string) => void) => DrawingPort;

const inWorker: DrawingStarter = (heard, broken) => {
  const worker = startViewWorker();
  worker.onmessage = ({ data }: MessageEvent<ViewResponse>) => heard(data);
  worker.onerror = ({ message }) => broken(message ?? '');
  return { post: (request) => worker.postMessage(request), stop: () => worker.terminate() };
};

interface Reader {
  readonly version: string;
  readonly opened: Promise<StoredDrawing>;
  stop(): void;
}

function read(start: DrawingStarter, { key, version }: WantedDrawing): Reader {
  let port: DrawingPort;
  let space: WorkerSpace | null = null;
  let close: (why: string) => void = () => undefined;
  const jobs = signal<readonly KeptSurveyJob[]>([]);
  const opened = new Promise<StoredDrawing>((resolve, reject) => {
    let facts: Extract<ViewResponse, { type: 'opened' }> | null = null;
    close = (why) => {
      reject(new Error(why));
      space?.close();
    };
    port = start((message) => {
      switch (message.type) {
        case 'opened':
          facts = message;
          break;
        // It follows at once, and everything in 3D is in millimetres.
        case 'drawingUnit':
          if (facts === null || space !== null) break;
          if (facts.layouts.length === 0) return close('The drawing has no model space.');
          space = new WorkerSpace(facts.layouts[0], (request) => port.post(request));
          resolve({ space, crs: facts.crs, unit: 1000 / unitsPerMetreOf(message.insUnits), layers: facts.layers, jobs: jobs.asReadonly() });
          break;
        // When it is opened, and after a change another tab made to them.
        case 'surveyJobs':
          jobs.set(message.jobs);
          break;
        case 'space':
          space?.answered(message);
          break;
        // The fonts came.
        case 'relaid':
          space?.changed('letters');
          break;
        case 'failed':
          if (message.fatal) close(message.message);
      }
    }, close);
    port.post({ type: 'open', key, cache: true });
  });
  return {
    version,
    opened,
    stop: () => {
      close('The drawing was closed.');
      port.stop();
    },
  };
}

/**
 * The stored drawings that somebody looks at. Each `who` says which it wants; one that nobody wants any more is closed, and one that was saved since is
 * opened again, with the one before it there until then.
 */
export class StoredDrawings {
  /** Those that are open, by key. */
  readonly open = signal<ReadonlyMap<string, StoredDrawing>>(new Map());
  /** Why one couldn't be opened, by key. */
  readonly failed = signal<ReadonlyMap<string, string>>(new Map());
  private readonly wanted = new Map<string, readonly WantedDrawing[]>();
  private readonly readers = new Map<string, { readonly reader: Reader; readonly drawing: StoredDrawing }>();
  private readonly opening = new Map<string, { readonly reader: Reader; readonly done: Promise<void> }>();
  private readonly refused = new Map<string, { readonly version: string; readonly why: string }>();

  constructor(private readonly start: DrawingStarter = inWorker) {}

  want(who: string, drawings: readonly WantedDrawing[]): void {
    this.wanted.set(who, drawings);
    this.settle();
  }

  /** The same, for who can't go on before they are all open; rejects when one can't be opened. */
  async whole(who: string, drawings: readonly WantedDrawing[]): Promise<readonly StoredDrawing[]> {
    for (const { key } of drawings) this.refused.delete(key);
    this.want(who, drawings);
    const waiting = (): Promise<void>[] => drawings.flatMap(({ key }) => this.opening.get(key)?.done ?? []);
    for (let now = waiting(); now.length > 0; now = waiting()) await Promise.all(now);
    return drawings.map(({ key }) => {
      const found = this.readers.get(key)?.drawing;
      if (found === undefined) throw new Error(this.refused.get(key)?.why ?? 'The drawing was closed.');
      return found;
    });
  }

  /** Those that couldn't be opened are tried again. */
  retry(): void {
    this.refused.clear();
    this.settle();
  }

  stop(): void {
    this.wanted.clear();
    this.settle();
  }

  private settle(): void {
    const wanted = new Map([...this.wanted.values()].flat().map((drawing) => [drawing.key, drawing]));
    for (const open of [this.readers, this.opening]) {
      for (const [key, { reader }] of [...open]) {
        if (wanted.has(key)) continue;
        reader.stop();
        open.delete(key);
      }
    }
    for (const key of [...this.refused.keys()]) if (!wanted.has(key)) this.refused.delete(key);
    for (const [key, drawing] of wanted) {
      // One at a time: what was saved while it was being opened is opened after that.
      if (this.opening.has(key) || [this.readers.get(key)?.reader, this.refused.get(key)].some((one) => one?.version === drawing.version)) continue;
      this.begin(drawing);
    }
    this.open.update((now) => (now.size === this.readers.size && [...this.readers].every(([key, { drawing }]) => now.get(key) === drawing) ? now : new Map([...this.readers].map(([key, { drawing }]) => [key, drawing]))));
    this.failed.set(new Map([...this.refused].map(([key, { why }]) => [key, why])));
  }

  private begin(wanted: WantedDrawing): void {
    const { key, version } = wanted;
    const reader = read(this.start, wanted);
    const mine = (): boolean => this.opening.get(key)?.reader === reader;
    const done = reader.opened
      .then(
        (drawing) => {
          if (!mine()) return;
          this.readers.get(key)?.reader.stop();
          this.refused.delete(key);
          this.readers.set(key, { reader, drawing });
        },
        (error: unknown) => {
          if (!mine()) return;
          reader.stop();
          this.refused.set(key, { version, why: error instanceof Error ? error.message : String(error) });
        },
      )
      .then(() => {
        if (!mine()) return;
        this.opening.delete(key);
        this.settle();
      });
    this.opening.set(key, { reader, done });
  }
}
