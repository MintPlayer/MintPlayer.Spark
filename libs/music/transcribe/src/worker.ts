// The worker of `hear`: import this file in a worker of the app. An error in it reaches the page as the worker's own.
import type { HearRequest, HearResponse } from './hear';
import { PitchNet } from './net';

const scope = globalThis as unknown as {
  onmessage: ((event: { readonly data: HearRequest }) => void) | null;
  postMessage(message: HearResponse, transfer: readonly ArrayBufferLike[]): void;
};

let net: PitchNet | null = null;

scope.onmessage = ({ data }) => {
  if ('weights' in data) {
    net = new PitchNet(data.weights, data.tone, data.cents);
    return;
  }
  if (net === null) throw new Error('A window came before the weights.');
  const { notes, onsets } = net.run(data.sound);
  scope.postMessage({ index: data.index, notes, onsets }, [notes.buffer, onsets.buffer]);
};
