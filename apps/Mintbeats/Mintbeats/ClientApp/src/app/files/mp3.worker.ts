// The worker that makes an MP3 file, away from the page: it takes seconds (docs/mintbeats_PRD.md D66). An error in it reaches the page as the worker's own.
import { encodeMp3 } from '@mintplayer/music-mp3';
import type { Mp3Request } from './song-files';

const scope = globalThis as unknown as {
  onmessage: ((event: { readonly data: Mp3Request }) => void) | null;
  postMessage(message: Uint8Array, transfer: readonly ArrayBuffer[]): void;
};

scope.onmessage = ({ data }) => {
  const file = encodeMp3(data.channels, data.sampleRate, data.kbits, data.about);
  scope.postMessage(file, [file.buffer]);
};
