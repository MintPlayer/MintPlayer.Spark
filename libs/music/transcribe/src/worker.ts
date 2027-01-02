// The worker of `hear`: import this file in a worker of the app. An error in it reaches the page as the worker's own.
import type { HearRequest, HearResponse } from './hear';
import { PitchNet } from './net';

const scope = globalThis as unknown as {
  onmessage: ((event: { readonly data: HearRequest }) => void) | null;
  postMessage(message: HearResponse, transfer: readonly ArrayBufferLike[]): void;
};

let net: Promise<PitchNet> | null = null;

async function answer(data: HearRequest): Promise<void> {
  if ('networks' in data) {
    net = PitchNet.open(data.networks, data.tone, data.cents);
    await net;
    return;
  }
  if (net === null) throw new Error('A window came before the networks.');
  const { notes, onsets, kinds } = await (await net).run(data.sound);
  scope.postMessage({ index: data.index, notes, onsets, kinds }, [notes.buffer, onsets.buffer, kinds.buffer]);
}

scope.onmessage = ({ data }) => {
  // The page hears of an error, not of a promise that is refused.
  answer(data).catch((error: unknown) => setTimeout(() => {
    throw error;
  }));
};
