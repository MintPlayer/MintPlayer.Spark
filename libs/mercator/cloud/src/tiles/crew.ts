import { CloudFileError, cloudTrouble, type CloudTrouble } from '../file';
import type { TileHand } from './make';
import type { TileTask, TileTasks } from './worker';

// Tasks for the tiles of a cloud, done in a worker (docs/mercator_point_clouds_PRD.md D4): both ends of what is said between it and the one that
// divides the work.

/** A worker, or what a worker talks through. */
export interface CrewPort {
  postMessage(message: unknown): void;
}

export type CrewAsk = { readonly id: number; readonly task: TileTask };
export type CrewAnswer = { readonly id: number; readonly answer: unknown } | { readonly id: number; readonly trouble: CloudTrouble };

type Answer = TileTasks[keyof TileTasks]['answer'];

/** The end of the one that divides the work. */
export class RemoteHand implements TileHand {
  private readonly waiting = new Map<number, { readonly resolve: (answer: never) => void; readonly reject: (error: Error) => void }>();
  private next = 0;
  private broken: Error | null = null;

  constructor(private readonly port: CrewPort) {}

  run<Kind extends keyof TileTasks>(task: { readonly kind: Kind; readonly ask: TileTasks[Kind]['ask'] }): Promise<TileTasks[Kind]['answer']> {
    if (this.broken !== null) return Promise.reject(this.broken);
    return new Promise((resolve, reject) => {
      const id = this.next++;
      this.waiting.set(id, { resolve, reject });
      this.port.postMessage({ id, task } satisfies { id: number; task: unknown });
    });
  }

  heard(said: CrewAnswer): void {
    const asked = this.waiting.get(said.id);
    this.waiting.delete(said.id);
    if ('answer' in said) asked?.resolve(said.answer as never);
    else asked?.reject(errorOf(said.trouble));
  }

  /** The worker itself stopped: whatever it was asked never gets an answer. */
  lost(error: Error): void {
    this.broken = error;
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
  }
}

/** The end of the worker: does one task, and says how it went. */
export async function doTask(hand: TileHand, port: CrewPort, { id, task }: CrewAsk): Promise<void> {
  let said: CrewAnswer;
  try {
    said = { id, answer: (await hand.run(task)) satisfies Answer };
  } catch (error) {
    said = { id, trouble: cloudTrouble(error) };
  }
  port.postMessage(said);
}

/** What went wrong in another worker, as an error of this one. */
export const errorOf = ({ problem, message }: CloudTrouble): Error => (problem === null ? new Error(message) : new CloudFileError(problem, message));
