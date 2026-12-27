import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SparkShellComponent } from '@mintplayer/ng-spark/layout/shell';
import { SparkLayoutEndDirective } from '@mintplayer/ng-spark/layout/slots';
import { SparkLanguageSelectorComponent } from '@mintplayer/ng-spark/layout/language-selector';
import { SparkReviewQueueLinkComponent } from '@mintplayer/ng-spark/moderation';
import { SparkNotificationBellComponent } from '@mintplayer/ng-spark/notifications';
import { SparkAuthBarComponent } from '@mintplayer/ng-spark/auth/auth-bar';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, SparkShellComponent, SparkLayoutEndDirective, SparkLanguageSelectorComponent, SparkReviewQueueLinkComponent, SparkNotificationBellComponent, SparkAuthBarComponent],
  // The menu is server-driven (App_Data/programUnits.json).
  template: `
    <spark-shell title="Mintbeats">
      <ng-container *sparkLayoutEnd>
        <spark-review-queue-link />
        <spark-language-selector />
        <spark-notification-bell />
        <spark-auth-bar />
      </ng-container>
      <router-outlet />
    </spark-shell>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {}
