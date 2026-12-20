import { runAutorouter, runTogether, type AutoResult, type AutorouteRun, type AutorouteStarter } from '@mintplayer/mercator-pcb';
import type { AutorouteRequest, AutorouteResponse } from './autoroute.protocol';

// AUTOROUTE's workers (docs/mercator_pcb_quality_PRD.md Q-D30): as many as the computer has to spare, each with tries of its own, and the best board
// of them counts.

const MOST_WORKERS = 4;

/** The autorouter in a worker. */
const inWorker: AutorouteStarter = (input, news) => {
  const worker = new Worker(new URL('./autoroute.worker', import.meta.url), { type: 'module' });
  const send = (message: AutorouteRequest): void => worker.postMessage(message);
  const result = new Promise<AutoResult>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<AutorouteResponse>) => {
      if (data.kind === 'news') {
        news(data.news);
        return;
      }
      worker.terminate();
      if (data.kind === 'result') resolve(data.result);
      else reject(new Error(data.error));
    };
    worker.onerror = ({ message }) => {
      worker.terminate();
      reject(new Error(message));
    };
  });
  send({ kind: 'start', input });
  return { result, stop: () => send({ kind: 'stop' }), drop: () => worker.terminate() };
};

/** Leaves the page and the rest of the computer a core each. */
export const workersFor = (cores: number): number => Math.min(MOST_WORKERS, Math.max(1, cores - 2));

/** The autorouter in workers; when none of them comes to a result, as after a release that took their file away, the page routes itself. */
export function autorouteBeside(start: AutorouteStarter = runTogether(Array.from({ length: workersFor(navigator.hardwareConcurrency ?? 1) }, () => inWorker))): AutorouteStarter {
  return (input, news) => {
    let run: AutorouteRun = start(input, news);
    let stopped = false;
    const result = run.result.catch(() => {
      run = runAutorouter(input, news);
      if (stopped) run.stop();
      return run.result;
    });
    return {
      result,
      stop: () => {
        stopped = true;
        run.stop();
      },
      drop: () => run.drop(),
    };
  };
}
