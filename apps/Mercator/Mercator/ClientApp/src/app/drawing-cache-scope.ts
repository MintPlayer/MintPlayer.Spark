import { EnvironmentProviders } from '@angular/core';
import { provideSparkAccountScope } from '@mintplayer/ng-spark/auth/core';
import { clearClouds } from './clouds/cloud-folders';
import { sweepImports } from './import/drawing-import.service';
import { clearClipboard, CLIPBOARD_CHANNEL } from './viewer/clipboard-store';
import { VIEW_CACHE_DIRECTORY } from './viewer/view.protocol';

/** Where the browser records whose the drawing caches are (a hash, never the name). */
const OWNER_KEY = 'mercator-cache-owner';

/**
 * The viewer's cache, the imports' directories, the tiles of point clouds and the shape clipboard hold what is an account's, so they belong to that
 * account (PRD §5.26): when another account signs in, or the user signs out, they are emptied. An import running in another
 * tab keeps its directory (its Web Lock); a cache directory in use elsewhere that cannot be removed fails the clear, which
 * then runs again at the next change or visit.
 */
export function provideDrawingCacheScope(): EnvironmentProviders {
  // Side by side, so one that fails does not keep the other from being emptied.
  return provideSparkAccountScope(OWNER_KEY, async () => void (await Promise.all([clearShapeClipboard(), clearDrawingCaches(), clearPointClouds()])));
}

/** The copied shapes, with their texts: without this the next user of the browser could paste them. */
async function clearShapeClipboard(): Promise<void> {
  await clearClipboard();
  if (typeof BroadcastChannel === 'undefined') return;
  // Reaches this tab's own clipboard too: a channel hears every other channel object of its name.
  const channel = new BroadcastChannel(CLIPBOARD_CHANNEL);
  channel.postMessage(null);
  channel.close();
}

async function clearPointClouds(): Promise<void> {
  if (navigator.storage?.getDirectory) await clearClouds(await navigator.storage.getDirectory());
}

async function clearDrawingCaches(): Promise<void> {
  if (!navigator.storage?.getDirectory) return;
  const root = await navigator.storage.getDirectory();
  try {
    await root.removeEntry(VIEW_CACHE_DIRECTORY, { recursive: true });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
  }
  if (typeof navigator.locks !== 'undefined') await sweepImports(root);
}
