import { findInTurns, type FindRun, type FoundShape, type LineFinder } from '@mintplayer/mercator-fit';
import type { FindLinesRequest, FindLinesResponse } from './find-lines.protocol';

const inWorker: LineFinder = (points, progress) => {
  const worker = new Worker(new URL('./find-lines.worker', import.meta.url), { type: 'module' });
  const send = (message: FindLinesRequest): void => worker.postMessage(message);
  const result = new Promise<readonly FoundShape[]>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<FindLinesResponse>) => {
      if (data.kind === 'progress') {
        progress(data.part);
        return;
      }
      worker.terminate();
      if (data.kind === 'result') resolve(data.found);
      else reject(new Error(data.error));
    };
    worker.onerror = ({ message }) => {
      worker.terminate();
      reject(new Error(message));
    };
  });
  send({ kind: 'start', points });
  return { result, stop: () => send({ kind: 'stop' }), drop: () => worker.terminate() };
};

/** Finds the lines in a worker; when that doesn't start, as after a release that took its file away, the page does it itself. */
export function findLinesBeside(start: LineFinder = inWorker): LineFinder {
  return (points, progress) => {
    let run: FindRun = start(points, progress);
    let stopped = false;
    const result = run.result.catch(() => {
      run = findInTurns(points, progress);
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
