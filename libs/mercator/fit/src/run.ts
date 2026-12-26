import { finding, type FindOptions, type FoundShape } from './find';
import type { Points } from './surface';

/** Lines being looked for. */
export interface FindRun {
  /** What was found, or found until it was stopped. */
  readonly result: Promise<readonly FoundShape[]>;
  stop(): void;
  /** Gives it up: nobody waits for the result any more. */
  drop(): void;
}

/** Starts looking. `progress` gets the part of the points that is done, from 0 to 1. */
export type LineFinder = (points: Points, progress: (part: number) => void) => FindRun;

/** So long it works before it lets others have a turn, in milliseconds. */
const TURN = 40;

/** Looks here, a little at a time, so that a stop gets through. */
export const findInTurns: LineFinder = (points, progress) => {
  const signal: { aborted: boolean } = { aborted: false };
  const options: FindOptions = { signal };
  const work = async (): Promise<readonly FoundShape[]> => {
    // The first turn comes before the slow part, too.
    await turn();
    const steps = finding(points, options);
    let since = performance.now();
    for (;;) {
      const step = steps.next();
      if (step.done === true) return step.value;
      if (performance.now() - since < TURN) continue;
      progress(step.value);
      await turn();
      since = performance.now();
    }
  };
  const stop = (): void => {
    signal.aborted = true;
  };
  return { result: work(), stop, drop: stop };
};

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
