import { Routes } from '@angular/router';
import {
  githubProvider, googleProvider, microsoftProvider, sparkAuthRoutes, withAccount, withExternalLogin, withLocalLogin, withPasskeys,
  withRegistration,
} from '@mintplayer/ng-spark/auth/routes';
import { SPARK_SHELL_FILL } from '@mintplayer/ng-spark/layout/shell';
import { sparkObjectRoute, sparkRoutes } from '@mintplayer/ng-spark/routes';
import { labRoutes } from './lab/lab.routes';
import { ShellComponent } from './shell/shell.component';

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
      ),
      { path: 'home', loadComponent: () => import('./pages/home/home.component') },
      // The editor, inside the shell (owner, 2026-12-03: the topbar and the menu stay), filling its main area. It is
      // Drawing's own page, the model's route `d/{id}` (PRD §5.26), so a row of My drawings opens it.
      ...sparkObjectRoute({
        type: 'Drawing',
        path: 'd/:id',
        loadComponent: () => import('./editor/editor.component'),
        data: { [SPARK_SHELL_FILL]: true },
      }),
      // Last: sparkRoutes() has parameterised first segments that would shadow anything after them.
      ...sparkRoutes(),
    ],
  },
];
