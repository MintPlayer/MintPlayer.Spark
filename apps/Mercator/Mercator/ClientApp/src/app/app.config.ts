import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideSpark } from '@mintplayer/ng-spark';
import { withLanguageUrls, withSparkLanguage, withSparkTimezone } from '@mintplayer/ng-spark/services';
import { withAuth, withSparkAuth } from '@mintplayer/ng-spark/auth';
import { withClientOperations } from '@mintplayer/ng-spark/client-operations';
import { withServiceWorker } from '@mintplayer/ng-spark/pwa';

import { routes } from './app.routes';
import { provideAppIcons } from './icons';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    // withSparkLanguage: server-resolved texts (refusals, page titles) follow the language selector, not the browser.
    provideHttpClient(...withSparkLanguage(), ...withSparkAuth(), ...withSparkTimezone()),
    provideAnimations(),
    provideSpark(
      withLanguageUrls(),
      // Every Spark app ships the worker (#464, tools/verify-ngsw-config.test.mjs). It caches the app's own files only:
      // with no data groups, drawings and every /spark call still go to the network, so the app stays online only (D5).
      withServiceWorker(),
      // Own accounts plus the external logins (D15).
      withAuth(),
      withClientOperations(),
    ),
    provideZonelessChangeDetection(),
    provideAppIcons(),
  ]
};
