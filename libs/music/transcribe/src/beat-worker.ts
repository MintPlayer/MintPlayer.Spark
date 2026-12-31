// The worker of `hearBeats`: import this file in a worker of the app. An error in it reaches the page as the worker's own.
import type { BeatRequest, BeatResponse } from './beat-net';
import { beatsIn } from './beat-net';

const scope = globalThis as unknown as {
  onmessage: ((event: { readonly data: BeatRequest }) => void) | null;
  postMessage(message: BeatResponse): void;
};

scope.onmessage = ({ data }) => {
  // The page hears of an error, not of a promise that is refused.
  beatsIn(data, (part) => scope.postMessage(part)).then((beats) => scope.postMessage(beats)).catch((error: unknown) => setTimeout(() => {
    throw error;
  }));
};
