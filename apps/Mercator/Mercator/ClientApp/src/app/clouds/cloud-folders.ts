// The folders with the tiles of point clouds in the browser's private storage (docs/mercator_point_clouds_PRD.md D2): one for each cloud, named by its
// fingerprint. So nothing has to be kept of which folder is whose, and two clouds of the same files share one. The app's first page has this in it, so
// it needs nothing of the library that reads clouds.

const CLOUDS = 'mercator-clouds';
/** The Web Lock on a cloud's folder while its tiles are made, until the server knows the cloud. */
const LOCK_PREFIX = 'mercator-cloud:';

const missing = (error: unknown): boolean => error instanceof DOMException && error.name === 'NotFoundError';

/** Not in every browser: a private window of an old one has none. */
export const canKeepClouds = (): boolean => typeof navigator.storage?.getDirectory === 'function' && typeof navigator.locks !== 'undefined';

async function cloudsFolder(create: boolean): Promise<FileSystemDirectoryHandle> {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(CLOUDS, { create });
}

/** Null when it isn't there and may not be made. */
export async function cloudFolder(name: string, create = false): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await (await cloudsFolder(create)).getDirectoryHandle(name, { create });
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

/** Nobody else makes the tiles of this cloud, or throws them away, while `use` is at it. */
export const alone = <T>(name: string, use: () => Promise<T>): Promise<T> => navigator.locks.request(LOCK_PREFIX + name, use) as Promise<T>;

/** A worker that was stopped can hold its files for a moment longer. */
export async function dropCloud(name: string): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      return await (await cloudsFolder(false)).removeEntry(name, { recursive: true });
    } catch (error) {
      if (missing(error)) return;
      if (tries === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** tries));
    }
  }
}

/** Throws away what no cloud of the user is named after, and nobody is making now. */
export async function sweepClouds(named: ReadonlySet<string>): Promise<void> {
  const held = new Set(((await navigator.locks.query()).held ?? []).map((lock) => lock.name));
  const folder = await cloudsFolder(false).catch((error: unknown) => {
    if (missing(error)) return null;
    throw error;
  });
  if (folder === null) return;
  const stale: string[] = [];
  // Typed here: the app's libs may leave out lib.dom.asynciterable.
  for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) if (!named.has(name) && !held.has(LOCK_PREFIX + name)) stale.push(name);
  for (const name of stale) await folder.removeEntry(name, { recursive: true }).catch(() => undefined);
}

/** All of them: they are of another account. */
export async function clearClouds(root: FileSystemDirectoryHandle): Promise<void> {
  try {
    await root.removeEntry(CLOUDS, { recursive: true });
  } catch (error) {
    if (!missing(error)) throw error;
  }
}
