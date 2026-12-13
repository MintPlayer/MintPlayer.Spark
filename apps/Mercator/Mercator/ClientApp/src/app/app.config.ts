import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideSpark } from '@mintplayer/ng-spark';
import { withLanguageUrls, withSparkLanguage, withSparkTimezone } from '@mintplayer/ng-spark/services';
import { withAuth, withSparkAuth } from '@mintplayer/ng-spark/auth';
import { withClientMethods, withClientOperations } from '@mintplayer/ng-spark/client-operations';
import { withServiceWorker } from '@mintplayer/ng-spark/pwa';
import { withQueryViews } from '@mintplayer/ng-spark/panels';
import { withAttributeRenderers } from '@mintplayer/ng-spark/renderers';

import { routes } from './app.routes';
import { provideAppIcons } from './icons';
import { codeRenderers } from './codes/code-renderers';
import { importCodeLibraryMethod } from './codes/import-code-library';
import { reportFileMethod } from './import/report-file';
import { provideDrawingCacheScope } from './drawing-cache-scope';
import { mercatorLibraryView } from './library/library-view';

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
      // Report a file (PRD §5.28): the browser asks for consent, a note and the file, and sends it.
      // Import on Code libraries (docs/mercator_surveying_PRD.md D14): the browser reads the file.
      withClientMethods({ ...reportFileMethod(), ...importCodeLibraryMethod() }),
      // A code's colour, line style and symbol, in its library's list and dialog (D13).
      withAttributeRenderers(codeRenderers),
      // My drawings as a file manager, with folders and its Upload (docs/mercator_drawing_folders_PRD.md M4, D16).
      withQueryViews(mercatorLibraryView),
    ),
    provideZonelessChangeDetection(),
    provideAppIcons(),
    // The drawing caches belong to the signed-in account (PRD §5.26).
    provideDrawingCacheScope(),
  ]
};
