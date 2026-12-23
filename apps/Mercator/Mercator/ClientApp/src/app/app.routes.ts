import type { CanDeactivateFn, Routes } from '@angular/router';
import {
  githubProvider, googleProvider, microsoftProvider, sparkAuthRoutes, withAccount, withExternalLogin, withLocalLogin, withPasskeys,
  withRegistration, type SparkAuthRoutesFeature,
} from '@mintplayer/ng-spark/auth/routes';
import { sparkAuthGuard } from '@mintplayer/ng-spark/auth/guards';
import { SPARK_SHELL_FILL } from '@mintplayer/ng-spark/layout/shell';
import { sparkObjectRoute, sparkRoutes } from '@mintplayer/ng-spark/routes';
import type EditorComponent from './editor/editor.component';
import { labRoutes } from './lab/lab.routes';
import { ShellComponent } from './shell/shell.component';

/**
 * The keyboard shortcuts page, in Spark's account area (docs/mercator_shortcuts_PRD.md §4.7, D12): a feature of the same
 * shape as ng-spark's own (`withConnectedAgents`), with a link on the account overview. A visitor is sent to sign in.
 */
const withShortcuts = (): SparkAuthRoutesFeature => ({
  paths: {},
  children: [{ path: 'account/shortcuts', canActivate: [sparkAuthGuard], loadComponent: () => import('./pages/shortcuts/shortcuts.component') }],
  accountLinks: [{ key: 'shortcuts', path: '/account/shortcuts', label: { en: 'Keyboard shortcuts', fr: 'Raccourcis clavier', nl: 'Sneltoetsen' } }],
});

/** The Display page (docs/mercator_styles_symbols_PRD.md D55): how the drawings look on screen, beside the shortcuts. */
const withDisplay = (): SparkAuthRoutesFeature => ({
  paths: {},
  children: [{ path: 'account/display', canActivate: [sparkAuthGuard], loadComponent: () => import('./pages/display/display.component') }],
  accountLinks: [{ key: 'display', path: '/account/display', label: { en: 'Display', fr: 'Affichage', nl: 'Weergave' } }],
});

/** The account's own fonts and pen tables (annotation PRD D2, D15, M2, M13), beside the shortcuts and the display. */
const withFonts = (): SparkAuthRoutesFeature => ({
  paths: {},
  children: [{ path: 'account/fonts', canActivate: [sparkAuthGuard], loadComponent: () => import('./pages/fonts/fonts.component') }],
  accountLinks: [{ key: 'fonts', path: '/account/fonts', label: { en: 'Fonts and pen tables', fr: 'Polices et tables de plumes', nl: 'Lettertypen en pentabellen' } }],
});

/** Leaving a drawing by a link of the app, also for another drawing: its edits are saved first (docs/mercator_command_ui_PRD.md D65). */
const savedFirst: CanDeactivateFn<EditorComponent | null> = (editor) => editor?.mayLeave() ?? true;

export const routes: Routes = [
  // The spike benches, in dev builds only (D31): production replaces them with none.
  ...labRoutes,
  // At the top level, not among the shell's children: the shell's own path is '', so an empty-path child redirect
  // beside it never runs (SeoTester's and CodeCoverage's app.routes.ts have the same note).
  { path: '', redirectTo: 'home', pathMatch: 'full' },
  {
    path: '',
    component: ShellComponent,
    children: [
      // Own accounts plus Microsoft, GitHub and Google (D15); the sign-in page shows only the providers the server
      // registered. Program.cs runs SparkLocalCredentials.Full with passkeys, so the password pages are mounted too:
      // the auth bar's button goes to loginUrl, /login by default (it had no route before).
      ...sparkAuthRoutes(
        withLocalLogin(),
        withRegistration(),
        withPasskeys(),
        withExternalLogin(microsoftProvider(), githubProvider(), googleProvider()),
        withAccount(),
        withShortcuts(),
        withDisplay(),
        withFonts(),
      ),
      { path: 'home', loadComponent: () => import('./pages/home/home.component') },
      // The PCB parts library (docs/mercator_pcb_PRD.md §5.4 L8): a page of Mercator's own, at the address of its type PcbParts,
      // so its menu entry follows Read/PcbParts (docs/access_rules_PRD.md D2). The old address is in people's bookmarks.
      { path: 'pcb/parts', redirectTo: 'po/pcb-parts' },
      { path: 'po/pcb-parts', canActivate: [sparkAuthGuard], loadComponent: () => import('./pcb/pcb-parts-page.component') },
      // A project's page (docs/mercator_pcb_PRD.md D21, §5.8 J3): the model's route `projects/{id}`, so a row of My projects opens it.
      ...sparkObjectRoute({ type: 'Project', path: 'projects/:id', loadComponent: () => import('./projects/project-page.component') }),
      // The editor, inside the shell (owner, 2026-12-03: the topbar and the menu stay), filling its main area. It is
      // Drawing's own page, the model's route `d/{id}` (PRD §5.26), so a row of My drawings opens it.
      ...sparkObjectRoute({
        type: 'Drawing',
        path: 'd/:id',
        loadComponent: () => import('./editor/editor.component'),
        data: { [SPARK_SHELL_FILL]: true },
      }).map((route) => ({ ...route, canDeactivate: [savedFirst] })),
      // Last: sparkRoutes() has parameterised first segments that would shadow anything after them.
      ...sparkRoutes(),
    ],
  },
];
