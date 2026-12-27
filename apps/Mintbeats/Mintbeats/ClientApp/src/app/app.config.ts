import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideSpark } from '@mintplayer/ng-spark';
import { withServiceWorker } from '@mintplayer/ng-spark/pwa';
import { withLanguageUrls, withSparkLanguage, withSparkTimezone } from '@mintplayer/ng-spark/services';
import { withAuth, withSparkAuth } from '@mintplayer/ng-spark/auth';
import { sparkModerationRenderers, withModeration } from '@mintplayer/ng-spark/moderation';
import { withAttributeRenderers } from '@mintplayer/ng-spark/renderers';
import { withClientOperations } from '@mintplayer/ng-spark/client-operations';

import { routes } from './app.routes';
import { provideAppIcons } from './icons';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpClient(...withSparkLanguage(), ...withSparkAuth(), ...withSparkTimezone()),
    provideAnimations(),
    provideZonelessChangeDetection(),
    provideSpark(
      withLanguageUrls(),
      // With no data groups, every /spark and /api call still goes to the network.
      withServiceWorker(),
      withAuth(),
      // The share link's dialog, and the actions' messages and navigation.
      withClientOperations(),
      withModeration(),
      // The votes on a request for an instrument (D62).
      withAttributeRenderers(sparkModerationRenderers),
    ),
    provideAppIcons(),
  ],
};
