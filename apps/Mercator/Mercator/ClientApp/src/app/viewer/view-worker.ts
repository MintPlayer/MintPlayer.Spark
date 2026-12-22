/** Starts the worker that reads a drawing. The editor and a project's 3D both have it from here, so that it is built once. */
export const startViewWorker = (): Worker => new Worker(new URL('./view.worker', import.meta.url), { type: 'module' });
