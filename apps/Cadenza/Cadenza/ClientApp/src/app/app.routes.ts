import type { Routes } from '@angular/router';
import {
  githubProvider, googleProvider, microsoftProvider, sparkAuthRoutes, withAccount, withExternalLogin, withLocalLogin, withPasskeys,
  withRegistration,
} from '@mintplayer/ng-spark/auth/routes';
import { sparkAuthGuard } from '@mintplayer/ng-spark/auth/guards';
import { sparkModerationRoutes } from '@mintplayer/ng-spark/moderation';
import { sparkObjectRoute, sparkRoutes } from '@mintplayer/ng-spark/routes';
import { SPARK_SHELL_FILL } from '@mintplayer/ng-spark/layout/shell';
import { ShellComponent } from './shell/shell.component';

export const routes: Routes = [
  // At the top level, not among the shell's children: the shell's own path is '', so an empty-path child redirect
  // beside it never runs.
  { path: '', redirectTo: 'home', pathMatch: 'full' },
  {
    path: '',
    component: ShellComponent,
    children: [
      // Own accounts plus Microsoft, GitHub and Google; the sign-in page shows only the providers the server registered.
      ...sparkAuthRoutes(
        withLocalLogin(),
        withRegistration(),
        withPasskeys(),
        withExternalLogin(microsoftProvider(), githubProvider(), googleProvider()),
        withAccount(),
      ),
      { path: 'home', loadComponent: () => import('./pages/home/home.component') },
      // The link to play a song (D31): no sign-in, the token is the credential. {LinkPath}/{type}/{token}?id=…
      { path: 'play/:type/:token', loadComponent: () => import('./pages/play/play.component') },
      // Every sample set and library, for everybody (D24).
      { path: 'credits', loadComponent: () => import('./pages/credits/credits.component') },
      // The gallery (D32): for everybody, while the server's settings open it.
      // The menu's entry is Spark's query, which only shows to who may use it; the page is ours.
      { path: 'query/gallery', redirectTo: 'gallery' },
      { path: 'gallery', loadComponent: () => import('./pages/gallery/gallery.component') },
      { path: 'gallery/artists/:key', loadComponent: () => import('./pages/artist/artist.component') },
      ...sparkObjectRoute({ type: 'Publication', path: 'gallery/:id', loadComponent: () => import('./pages/publication/publication.component') }),
      // Reports and objections, for the moderators (D33).
      ...sparkModerationRoutes(),
      // The link of an invitation mail: joining needs an account.
      { path: 'invitations/:token', canActivate: [sparkAuthGuard], loadComponent: () => import('./pages/invitation/invitation.component') },
      // The editor's place: the Song type's own page, the model's route `songs/{id}`, so a row of Songs opens it.
      // Spark's standard detail actions (members, invitations, link to play) stay on po/song/{id}.
      ...sparkObjectRoute({
        type: 'Song',
        path: 'songs/:id',
        loadComponent: () => import('./pages/song/song.component'),
        data: { [SPARK_SHELL_FILL]: true },
      }),
      // Last: sparkRoutes() has parameterised first segments that would shadow anything after them.
      ...sparkRoutes(),
    ],
  },
];
