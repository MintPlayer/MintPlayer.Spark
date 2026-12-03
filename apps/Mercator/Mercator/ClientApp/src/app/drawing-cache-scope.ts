import { EnvironmentProviders } from '@angular/core';
import { provideSparkAccountScope } from '@mintplayer/ng-spark/auth/core';
import { sweepImports } from './import/drawing-import.service';
import { VIEW_CACHE_DIRECTORY } from './viewer/view.protocol';

/** Where the browser records whose the drawing caches are (a hash, never the name). */
const OWNER_KEY = 'mercator-cache-owner';

/**
 * The viewer's cache and the imports' directories hold an account's drawings, so they belong to that account (PRD
 * §5.26): when another account signs in, or the user signs out, they are emptied. An import running in another tab keeps
 * its directory (its Web Lock); a cache directory in use elsewhere that cannot be removed fails the clear, which then
 * runs again at the next change or visit.
 */
export function provideDrawingCacheScope(): EnvironmentProviders {
  return provideSparkAccountScope(OWNER_KEY, clearDrawingCaches);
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
