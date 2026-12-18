import { effect, EnvironmentProviders, inject, PLATFORM_ID, provideAppInitializer, untracked } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { SparkAuthService } from './spark-auth.service';

/** What the scope records for a browser that is signed out. */
const ANONYMOUS = 'anonymous';

/**
 * Binds data the browser keeps for one account (a cache of its documents, say) to that account, so it does not outlive
 * it on a shared computer (docs/mercator_PRD.md §5.26).
 *
 * The scope records in `localStorage[storageKey]` whose the data is: a SHA-256 of the user name, never the name, or
 * `anonymous`. When the signed-in account is another one (a sign-out, a different account, or the first time), it runs
 * `clear` before it records the new one. A `clear` that fails records nothing, so the next change tries again.
 *
 * It acts only on what the server said (`SparkAuthService.confirmed`): neither the moments before `/me` answers nor a check
 * that reached nobody (no connection, a server being restarted) read as a sign-out. It does nothing outside the browser.
 */
export function provideSparkAccountScope(storageKey: string, clear: () => Promise<void> | void): EnvironmentProviders {
  return provideAppInitializer(() => {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    const auth = inject(SparkAuthService);
    // One change at a time, in their order.
    let queue = Promise.resolve();
    effect(() => {
      if (!auth.confirmed()) return;
      const user = auth.user();
      const userName = user?.isAuthenticated ? user.userName : null;
      untracked(() => {
        queue = queue.then(() => rescope(storageKey, userName, clear)).catch(() => undefined);
      });
    });
  });
}

async function rescope(storageKey: string, userName: string | null, clear: () => Promise<void> | void): Promise<void> {
  const owner = userName === null ? ANONYMOUS : await sha256(userName);
  if (localStorage.getItem(storageKey) === owner) return;
  await clear();
  localStorage.setItem(storageKey, owner);
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
