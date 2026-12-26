/**
 * Angular's application builder bundles `new Worker(new URL('…', import.meta.url))` and nothing else: it has no
 * construct for worklets. It recognises the call by the identifier `Worker`, so a local class of that name
 * gets the URL of the bundled chunk without starting a worker.
 */
class Worker {
  constructor(readonly url: URL) {}
}

export const workerTrickUrl = (): string => new Worker(new URL('./engine/engine.worklet', import.meta.url)).url.href;
