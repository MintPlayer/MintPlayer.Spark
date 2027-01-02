import type { NetworkShape, Run } from './networks';
import type { SplitNetwork, SplitRequest, SplitResponse } from './split';

/** Makes this worker answer `split`. An error in it reaches the page as the worker's own. */
export function serve(shape: NetworkShape, open: (network: SplitNetwork) => Promise<Run>): void {
  const scope = globalThis as unknown as {
    onmessage: ((event: { readonly data: SplitRequest }) => void) | null;
    postMessage(message: SplitResponse, transfer: readonly ArrayBufferLike[]): void;
  };
  let run: Promise<Run> | null = null;

  async function answer(data: SplitRequest): Promise<void> {
    if ('network' in data) {
      run = open(data);
      await run;
      return;
    }
    if (run === null) throw new Error('A window came before the network.');
    const sounds = await shape.split(await run, data.left, data.right);
    scope.postMessage({ index: data.index, sounds }, sounds.map((sound) => sound.buffer));
  }

  scope.onmessage = ({ data }) => {
    // The page hears of an error, not of a promise that is refused.
    answer(data).catch((error: unknown) => setTimeout(() => {
      throw error;
    }));
  };
}
