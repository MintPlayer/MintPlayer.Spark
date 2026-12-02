import { Routes } from '@angular/router';
import {
  githubProvider, googleProvider, microsoftProvider, sparkAuthRoutes, withAccount, withExternalLogin, withLocalLogin, withPasskeys,
  withRegistration,
} from '@mintplayer/ng-spark/auth/routes';
import { sparkRoutes } from '@mintplayer/ng-spark/routes';
import { ShellComponent } from './shell/shell.component';

export const routes: Routes = [
  // The editor fills the whole window, so it sits outside the shell. Stage 1 draws the drawing there by tiles (S17).
  { path: 'd/:key', loadComponent: () => import('./editor/editor.component') },
  // The spike benches (PRD §5): the renderer (S1, S7) and snapping (S2) at 1M entities, generated in the browser.
  { path: 'lab/render', loadComponent: () => import('./lab/render-bench.component') },
  { path: 'lab/snap', loadComponent: () => import('./lab/snap-bench.component') },
  // S13: our DWG reader in a Web Worker, on a picked file or ?src=.
  { path: 'lab/dwg', loadComponent: () => import('./lab/dwg-bench.component') },
  // The import's speed and memory gate: a file into a new drawing through the streaming worker and an upload session.
  { path: 'lab/import', loadComponent: () => import('./lab/import-bench.component') },
  // S16: a raster beside the vectors it stands for, at the zoom where the view switches (PRD §5.16).
  { path: 'lab/rasters', loadComponent: () => import('./lab/raster-bench.component') },
  // S17: a stored drawing opened by tiles, cold or from the viewer's cache, then a scripted zoom and pan (PRD §5.17).
  { path: 'lab/view', loadComponent: () => import('./lab/view-bench.component') },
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
      // Last: sparkRoutes() has parameterised first segments that would shadow anything after them.
      ...sparkRoutes(),
    ],
  },
];
