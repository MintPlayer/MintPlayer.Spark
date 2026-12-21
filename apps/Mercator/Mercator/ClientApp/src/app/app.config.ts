import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideSpark } from '@mintplayer/ng-spark';
import { withLanguageUrls, withSparkLanguage, withSparkTimezone } from '@mintplayer/ng-spark/services';
import { withAuth, withSparkAuth } from '@mintplayer/ng-spark/auth';
import { withClientMethods, withClientOperations } from '@mintplayer/ng-spark/client-operations';
import { withServiceWorker } from '@mintplayer/ng-spark/pwa';
import { withDetailPanels, withQueryListActions, withQueryViews } from '@mintplayer/ng-spark/panels';
import { withAttributeRenderers } from '@mintplayer/ng-spark/renderers';
import { withNotifications } from '@mintplayer/ng-spark/notifications';

import { routes } from './app.routes';
import { provideAppIcons } from './icons';
import { codeRenderers } from './codes/code-renderers';
import { importCodeLibraryMethod } from './codes/import-code-library';
import { reportFileMethod } from './import/report-file';
import { provideDrawingCacheScope } from './drawing-cache-scope';
import { mercatorLibraryView } from './library/library-view';
import { LegalNoticeService } from './shell/legal-notice.service';
import { ImportPcbDesignActionComponent } from './pcb/import-pcb-design-action.component';
import { NewPcbComponentActionComponent } from './pcb/new-pcb-component-action.component';
import { PcbPinsPanelComponent } from './pcb/pcb-pins-panel.component';
import { NewProjectActionComponent } from './projects/new-project-action.component';
import { NewSurveyProjectActionComponent } from './projects/new-survey-project-action.component';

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
      // The bell shows the notifications the server stores as well as an action's message: a new version of the legal texts
      // (docs/mercator_leftovers_PRD.md D31). Its "see all" list is Spark's `notifications` query.
      withNotifications({ push: false }),
      // Report a file (PRD §5.28): the browser asks for consent, a note and the file, and sends it.
      // Import on Code libraries (docs/mercator_surveying_PRD.md D14): the browser reads the file.
      withClientMethods({ ...reportFileMethod(), ...importCodeLibraryMethod() }),
      // A code's colour, line style and symbol, in its library's list and dialog (D13).
      withAttributeRenderers(codeRenderers),
      // My drawings as a file manager, with folders and its Upload (docs/mercator_drawing_folders_PRD.md M4, D16).
      withQueryViews(mercatorLibraryView),
      // A PCB component's pin-to-pad map beside its symbols and footprint, and "New component…" on its list
      // (docs/mercator_pcb_PRD.md §5.4 L7). Both draw only for a component, and defer the PCB library until then.
      withDetailPanels({ id: 'mercator-pcb-pins', component: PcbPinsPanelComponent, order: 10 }),
      withQueryListActions({ id: 'mercator-pcb-new-component', component: NewPcbComponentActionComponent, priority: 10 }),
      // §5.11 I6: an EAGLE or EasyEDA design, imported as a new design.
      withQueryListActions({ id: 'mercator-pcb-import-design', component: ImportPcbDesignActionComponent, priority: 10 }),
      // Multi-board PRD D29: a project with a design, its boards and an enclosure in it.
      withQueryListActions({ id: 'mercator-new-project', component: NewProjectActionComponent, priority: 10 }),
      // Field data PRD, phase 1: a project of a survey, with its drawing and its code library in it.
      withQueryListActions({ id: 'mercator-new-survey-project', component: NewSurveyProjectActionComponent, priority: 11 }),
    ),
    provideZonelessChangeDetection(),
    // A new version of the terms and privacy policy reaches the bell once per account (D31).
    provideAppInitializer(() => inject(LegalNoticeService).start()),
    provideAppIcons(),
    // The drawing caches belong to the signed-in account (PRD §5.26).
    provideDrawingCacheScope(),
  ]
};
