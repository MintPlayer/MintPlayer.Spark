/// <reference lib="webworker" />
import { AssemblyDesk } from './assembly-desk';
import type { AssemblyRequest, AssemblyResponse } from './assembly.protocol';

// Boards in 3D, in their enclosures, beside the page and beside the worker of the drawing that is open (docs/mercator_multi_board_PRD.md §8.4).

const post = (message: AssemblyResponse): void => postMessage(message);

const desk = new AssemblyDesk();
let asked = 0;
let busy: Promise<void> = Promise.resolve();

/** Lets the messages that came meanwhile in, and says whether this question is still the last. */
const still = async (seq: number): Promise<boolean> => {
  await new Promise((resolve) => setTimeout(resolve));
  return seq === asked;
};

addEventListener('message', ({ data }: MessageEvent<AssemblyRequest>) => {
  if (data.kind === 'drawing') desk.take(data.drawing);
  else if (data.kind === 'model') desk.takeModel(data.key, data.model);
  else {
    const { seq, ask } = data;
    asked = seq;
    busy = busy.then(async () => {
      try {
        post({ kind: 'assembled', seq, assembly: (await still(seq)) ? await desk.assemble(ask, () => still(seq)) : null });
      } catch (error) {
        post({ kind: 'failed', seq, error: error instanceof Error ? error.message : String(error) });
      }
    });
  }
});
