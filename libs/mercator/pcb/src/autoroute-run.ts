import { Autorouter, type AutoInput, type AutoProgress, type AutoResult } from './generated/autoroute';

// Runs the autorouter beside other work (docs/mercator_pcb_quality_PRD.md Q-D30, Q-D31): a slice at a time, with news of the best board so far;
// and several of them at once, each with other tries, of which the best board counts.

export interface AutorouteNews {
  readonly progress: AutoProgress;
  /** The best board, when it is another one than the last news had. */
  readonly board: AutoResult | null;
}

export interface AutorouteRun {
  /** The best board there is, once the router has found nothing better for a while or was told to stop. */
  readonly result: Promise<AutoResult>;
  stop(): void;
  /** Ends it without a result, which then never comes. */
  drop(): void;
}

export type AutorouteStarter = (input: AutoInput, news: (news: AutorouteNews) => void) => AutorouteRun;

/** How long the router works before others get a turn, and how far apart its news is, in milliseconds. */
const SLICE = 30;
const NEWS = 400;

/** The router in this thread, in slices between which the rest of the thread runs: what a worker does, and a page without one. */
export const runAutorouter: AutorouteStarter = (input, news) => {
  let stopped = false;
  let dropped = false;
  const work = async (): Promise<AutoResult> => {
    const router = new Autorouter();
    router.start(input);
    let told = performance.now();
    let boards = 0;
    for (let more = true; more; ) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (dropped) return new Promise(() => undefined);
      if (stopped) break;
      const until = performance.now() + SLICE;
      do more = router.step();
      while (more && performance.now() < until);
      if (!more || performance.now() - told < NEWS) continue;
      told = performance.now();
      const progress = router.progress();
      const better = progress.boards !== boards;
      boards = progress.boards;
      news({ progress, board: better ? router.soFar() : null });
    }
    return router.result();
  };
  return {
    result: work(),
    stop: () => (stopped = true),
    drop: () => (dropped = true),
  };
};

/**
 * Several runs of the same board at once, each with tries of its own. The news is that of the one which is furthest. One that fails is left out;
 * when all of them fail, so does this.
 */
export function runTogether(starters: readonly AutorouteStarter[]): AutorouteStarter {
  return (input, news) => {
    const costs = starters.map(() => Infinity);
    let shown = Infinity;
    const runs = starters.map((start, i) =>
      start(Object.assign(Object.create(Object.getPrototypeOf(input) as object) as AutoInput, input, { seed: input.seed + i }), ({ progress, board }) => {
        costs[i] = progress.cost;
        const best = Math.min(...costs);
        if (progress.cost > best) return;
        // A board that was the best already is not told of again; before there is any, the first run speaks.
        if (board !== null && progress.cost < shown) {
          shown = progress.cost;
          news({ progress, board });
        } else if (shown < Infinity || i === 0) news({ progress, board: null });
      }),
    );
    const result = Promise.allSettled(runs.map((run) => run.result)).then((ends) => {
      const made = ends.flatMap((end) => (end.status === 'fulfilled' ? [end.value] : []));
      if (made.length === 0) throw (ends[0] as PromiseRejectedResult).reason;
      return made.reduce((best, one) => (one.cost < best.cost ? one : best));
    });
    return {
      result,
      stop: () => runs.forEach((run) => run.stop()),
      drop: () => runs.forEach((run) => run.drop()),
    };
  };
}
