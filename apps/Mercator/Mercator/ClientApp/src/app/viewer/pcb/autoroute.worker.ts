/// <reference lib="webworker" />
import { runAutorouter, type AutorouteRun } from '@mintplayer/mercator-pcb';
import type { AutorouteRequest, AutorouteResponse } from './autoroute.protocol';

// One autorouter beside the page (docs/mercator_pcb_quality_PRD.md Q-D30), so that the page stays free and a hidden tab goes on.

const post = (message: AutorouteResponse): void => postMessage(message);

let run: AutorouteRun | null = null;

addEventListener('message', ({ data }: MessageEvent<AutorouteRequest>) => {
  if (data.kind === 'stop') {
    run?.stop();
    return;
  }
  run = runAutorouter(data.input, (news) => post({ kind: 'news', news }));
  run.result.then(
    (result) => post({ kind: 'result', result }),
    (error: unknown) => post({ kind: 'failed', error: error instanceof Error ? error.message : String(error) }),
  );
});
