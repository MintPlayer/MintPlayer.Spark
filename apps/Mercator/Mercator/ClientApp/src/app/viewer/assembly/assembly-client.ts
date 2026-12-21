import type { Model3D } from '@mintplayer/mercator-view3d';
import type { Board3DFacts } from '../annotate/annotation.protocol';
import type { Assembly, AssemblyAsk, AssemblyDrawing, AssemblyRequest, AssemblyResponse } from './assembly.protocol';

// The page's side of the assembly worker (docs/mercator_multi_board_PRD.md §8.4): started the first time something is shown in 3D with what belongs to it.

/** What the client talks to: a worker, or in a test what stands in for it. */
export interface AssemblyPort {
  post(message: AssemblyRequest): void;
  stop(): void;
}

export type AssemblyStarter = (heard: (message: AssemblyResponse) => void, broken: (error: string) => void) => AssemblyPort;

const inWorker: AssemblyStarter = (heard, broken) => {
  const worker = new Worker(new URL('./assembly.worker', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<AssemblyResponse>) => heard(data);
  worker.onerror = ({ message }) => broken(message ?? '');
  return { post: (message) => worker.postMessage(message), stop: () => worker.terminate() };
};

export class AssemblyClient {
  private port: AssemblyPort | null = null;
  /** The state of each drawing that the worker has. */
  private readonly given = new Map<string, string>();
  private readonly looks = new Map<string, Board3DFacts>();
  private readonly waiting = new Map<number, { resolve(assembly: Assembly | null): void; reject(error: Error): void }>();
  private seq = 0;

  constructor(private readonly start: AssemblyStarter = inWorker) {}

  /** Whether the worker has this state of a drawing already. */
  has(key: string, version: string): boolean {
    return this.given.get(key) === version;
  }

  give(drawing: AssemblyDrawing): void {
    if (this.has(drawing.key, drawing.version)) return;
    this.given.set(drawing.key, drawing.version);
    this.open().post({ kind: 'drawing', drawing });
  }

  giveModel(key: string, model: Model3D | null): void {
    this.open().post({ kind: 'model', key, model });
  }

  /** Null when a later question took this one's place. */
  ask(ask: Omit<AssemblyAsk, 'have'>): Promise<Assembly | null> {
    const seq = ++this.seq;
    return new Promise<Assembly | null>((resolve, reject) => {
      this.waiting.set(seq, { resolve, reject });
      this.open().post({ kind: 'assemble', seq, ask: { ...ask, have: [...this.looks.keys()] } });
    });
  }

  /** How a board of the last assembly looks. */
  lookOf(look: string): Board3DFacts | undefined {
    return this.looks.get(look);
  }

  stop(): void {
    this.port?.stop();
    this.port = null;
    this.given.clear();
    for (const { resolve } of this.waiting.values()) resolve(null);
    this.waiting.clear();
  }

  private open(): AssemblyPort {
    this.port ??= this.start(
      (message) => this.heard(message),
      (error) => this.broken(error),
    );
    return this.port;
  }

  private heard(message: AssemblyResponse): void {
    const waiting = this.waiting.get(message.seq);
    this.waiting.delete(message.seq);
    if (message.kind === 'failed') {
      waiting?.reject(new Error(message.error));
      return;
    }
    const { assembly } = message;
    if (assembly !== null) {
      for (const [key, look] of assembly.looks) this.looks.set(key, look);
      // What a design looked like before its last change is not asked for again.
      const shown = new Set(assembly.units.flatMap(({ boards }) => boards.map(({ look }) => look)));
      const changed = new Set(assembly.units.flatMap(({ boards }) => boards.map(({ designKey, board }) => `${designKey}/${board}@`)));
      for (const key of this.looks.keys()) if (!shown.has(key) && changed.has(key.slice(0, key.lastIndexOf('@') + 1))) this.looks.delete(key);
    }
    waiting?.resolve(assembly);
  }

  /** A release can take the worker's file away under an open page: the next question starts another. */
  private broken(error: string): void {
    const waiting = [...this.waiting.values()];
    this.port?.stop();
    this.port = null;
    this.given.clear();
    this.waiting.clear();
    for (const { reject } of waiting) reject(new Error(error));
  }
}
