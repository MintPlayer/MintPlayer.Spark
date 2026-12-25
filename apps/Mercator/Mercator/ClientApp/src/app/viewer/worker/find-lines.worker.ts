/// <reference lib="webworker" />
import { findInTurns, type FindRun } from '@mintplayer/mercator-fit';
import type { FindLinesRequest, FindLinesResponse } from './find-lines.protocol';

// *Find the lines* beside the page (docs/mercator_3d_views_PRD.md D48): seconds of work for a large strip.

const post = (message: FindLinesResponse): void => postMessage(message);

let run: FindRun | null = null;

addEventListener('message', ({ data }: MessageEvent<FindLinesRequest>) => {
  if (data.kind === 'stop') {
    run?.stop();
    return;
  }
  run = findInTurns(data.points, (part) => post({ kind: 'progress', part }));
  run.result.then(
    (found) => post({ kind: 'result', found }),
    (error: unknown) => post({ kind: 'failed', error: error instanceof Error ? error.message : String(error) }),
  );
});
