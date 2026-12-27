import type { InstrumentData } from './instrument';
import type { WorkletRequest } from './protocol';
import { recordingId } from './protocol';
import type { RecordingData } from './recordings';

// Brings instruments and recordings into the worklet: the app fetches, the worklet reads. One at a time, so that sound is rendered between two banks.

/** Asked once per instrument; rejects for one that does not exist. */
export type LoadInstrument = (id: string) => Promise<InstrumentData>;

/** The channels of a recording at a sample rate; rejects for a file that is not there or can't be read. */
export type LoadRecording = (file: string, sampleRate: number) => Promise<readonly Float32Array[]>;

export interface InstrumentEvent {
  /** For a recording, `recordingId` of its file. */
  readonly instrument: string;
  readonly status: 'loading' | 'ready' | 'failed';
  readonly error?: string;
}

/** An instrument that has not arrived after this long has failed. */
const TIMEOUT = 30_000;
/** A recording can be some megabytes. */
const RECORDING_TIMEOUT = 120_000;

export class InstrumentLoader {
  private readonly loads = new Map<string, Promise<boolean>>();
  private readonly waiting = new Map<string, (error?: string) => void>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly fetch: (id: string) => Promise<InstrumentData | RecordingData>,
    private readonly post: (request: WorkletRequest, transfer?: Transferable[]) => void,
    private readonly report: (event: InstrumentEvent) => void,
  ) {}

  /** Resolves to whether it can be heard. A failed one stays failed until `forget`. */
  load(id: string): Promise<boolean> {
    let load = this.loads.get(id);
    if (load === undefined) this.loads.set(id, (load = this.start(id)));
    return load;
  }

  /** Lets go of every instrument that is not named, to save memory. */
  keep(ids: ReadonlySet<string>): void {
    for (const id of this.loads.keys()) {
      if (ids.has(id)) continue;
      this.loads.delete(id);
      this.post({ type: 'unload', id });
    }
  }

  /** So that the next `load` tries again. */
  async forgetFailed(): Promise<void> {
    for (const [id, load] of [...this.loads]) if (!(await load)) this.loads.delete(id);
  }

  /** The worklet's answer; no error means it is there. */
  answer(id: string, error?: string): void {
    this.waiting.get(id)?.(error);
  }

  private async start(id: string): Promise<boolean> {
    this.report({ instrument: id, status: 'loading' });
    try {
      const data = await within(this.fetch(id), id);
      // A load that nobody keeps any more is not handed over.
      const done = this.queue.then(() => (this.loads.has(id) ? this.hand(id, data) : undefined));
      this.queue = done.catch(() => undefined);
      await done;
      this.report({ instrument: id, status: 'ready' });
      return true;
    } catch (error) {
      this.report({ instrument: id, status: 'failed', error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  private hand(id: string, data: InstrumentData | RecordingData): Promise<void> {
    const answered = new Promise<void>((resolve, reject) => {
      this.waiting.set(id, (error) => (error === undefined ? resolve() : reject(new Error(error))));
    });
    // A copy goes over, so that the caller's buffer stays usable.
    if (data.kind === 'soundfont') {
      const bank = data.bank.slice(0);
      this.post({ type: 'load', id, data: { ...data, bank } }, [bank]);
    } else if (data.kind === 'recording') {
      const channels = data.channels.map((c) => c.slice());
      this.post({ type: 'load', id, data: { ...data, channels } }, channels.map((c) => c.buffer));
    } else this.post({ type: 'load', id, data });
    return within(answered, id).finally(() => this.waiting.delete(id));
  }
}

function within<T>(promise: Promise<T>, id: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`The instrument "${id}" did not arrive in time.`)), id.startsWith(recordingId('')) ? RECORDING_TIMEOUT : TIMEOUT);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
