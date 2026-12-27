import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { SparkShellComponent } from '@mintplayer/ng-spark/layout/shell';
import { SparkLayoutEndDirective } from '@mintplayer/ng-spark/layout/slots';
import { SparkLanguageSelectorComponent } from '@mintplayer/ng-spark/layout/language-selector';
import { SparkReviewQueueLinkComponent } from '@mintplayer/ng-spark/moderation';
import { SparkNotificationBellComponent } from '@mintplayer/ng-spark/notifications';
import { SparkAuthBarComponent } from '@mintplayer/ng-spark/auth/auth-bar';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

@Component({
  selector: 'app-shell',
  imports: [RouterLink, RouterOutlet, TranslateKeyPipe, SparkShellComponent, SparkLayoutEndDirective, SparkLanguageSelectorComponent, SparkReviewQueueLinkComponent, SparkNotificationBellComponent, SparkAuthBarComponent],
  // The menu is server-driven (App_Data/programUnits.json).
  // The footer's first three links are the server's pages (Legal/, D54), not routes: the service worker leaves them to the
  // server (ngsw-config.json), and they read the language from the spark-lang cookie. The editor has no footer (styles.scss).
  template: `
    <spark-shell title="Mintbeats">
      <ng-container *sparkLayoutEnd>
        <spark-review-queue-link />
        <spark-language-selector />
        <spark-notification-bell />
        <spark-auth-bar />
      </ng-container>
      <router-outlet />
      <footer data-legal-links>
        <a href="/privacy">{{ 'app.privacy' | t }}</a> · <a href="/terms">{{ 'app.terms' | t }}</a> · <a href="/about">{{ 'app.about' | t }}</a> · <a routerLink="/credits">{{ 'app.credits.title' | t }}</a>
      </footer>
    </spark-shell>
  `,
  styleUrl: './shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {}
