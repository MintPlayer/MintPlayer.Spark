import type { ImportRequest } from './handle';
import { handle } from './handle';

// The import worker. The app has a file of its own that imports this one, and starts it with
// `new Worker(new URL('./import.worker', import.meta.url), { type: 'module' })`.

const scope = globalThis as unknown as {
  onmessage: ((event: { readonly data: ImportRequest }) => void) | null;
  postMessage(message: unknown): void;
};

scope.onmessage = (event) => scope.postMessage(handle(event.data));
