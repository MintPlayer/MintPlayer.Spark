// The worker of `split`: import this file in a worker of the app. An error in it reaches the page as the worker's own.
import { SplitNet } from './net';
import type { SplitRequest, SplitResponse } from './split';

const scope = globalThis as unknown as {
  onmessage: ((event: { readonly data: SplitRequest }) => void) | null;
  postMessage(message: SplitResponse, transfer: readonly ArrayBufferLike[]): void;
};

let net: Promise<SplitNet> | null = null;

async function answer(data: SplitRequest): Promise<void> {
  if ('network' in data) {
    net = SplitNet.open(data);
    await net;
    return;
  }
  if (net === null) throw new Error('A window came before the network.');
  const sounds = await (await net).run(data.left, data.right);
  scope.postMessage({ index: data.index, sounds }, sounds.map((sound) => sound.buffer));
}

scope.onmessage = ({ data }) => {
  // The page hears of an error, not of a promise that is refused.
  answer(data).catch((error: unknown) => setTimeout(() => {
    throw error;
  }));
};
