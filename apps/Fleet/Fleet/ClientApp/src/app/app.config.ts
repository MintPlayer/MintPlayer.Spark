import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { withLanguageUrls, withSparkLanguage, withSparkTimezone } from '@mintplayer/ng-spark/services';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideSpark } from '@mintplayer/ng-spark';
import { withServiceWorker } from '@mintplayer/ng-spark/pwa';
import { withAuth, withSparkAuth } from '@mintplayer/ng-spark/auth';
import { withAttributeRenderers } from '@mintplayer/ng-spark/renderers';
import { withClientOperations } from '@mintplayer/ng-spark/client-operations';
import { withBoards } from '@mintplayer/ng-spark/boards';
import { withFileAttributes } from '@mintplayer/ng-spark/files';
import { withFragmentScrolling } from '@mintplayer/ng-spark/fragment-scrolling';

import { routes } from './app.routes';
import { ColorDetailRendererComponent } from './renderers/color-detail-renderer.component';
import { ColorColumnRendererComponent } from './renderers/color-column-renderer.component';
import { VideoPlayerDetailRendererComponent } from './renderers/video-player-detail-renderer.component';
import { VideoPlayerColumnRendererComponent } from './renderers/video-player-column-renderer.component';
import { ColorEditRendererComponent } from './renderers/color-edit-renderer.component';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // A link's #fragment scrolls to the section it names. Under <spark-navbar> the window scrolls, and the scroller
    // lands the section below the fixed bar (#728 Dec8).
    provideRouter(routes, withInMemoryScrolling({ anchorScrolling: 'enabled' })),
    provideHttpClient(...withSparkAuth(), ...withSparkLanguage(), ...withSparkTimezone()),
    provideAnimations(),
    provideZonelessChangeDetection(),
    provideSpark(
      withLanguageUrls(),
      withServiceWorker(),
      withAuth(),
      withClientOperations(),
      withBoards(),
      // #700: the upload, detail and column renderers of Image and BinaryFile attributes.
      withFileAttributes(),
      withFragmentScrolling(),
      withAttributeRenderers([
        {
          name: 'color-swatch',
          detailComponent: ColorDetailRendererComponent,
          columnComponent: ColorColumnRendererComponent,
          editComponent: ColorEditRendererComponent,
        },
        {
          name: 'video-player',
          detailComponent: VideoPlayerDetailRendererComponent,
          columnComponent: VideoPlayerColumnRendererComponent,
        },
      ]),
    ),
  ]
};
