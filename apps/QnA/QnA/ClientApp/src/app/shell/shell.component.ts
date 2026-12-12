import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SparkShellComponent } from '@mintplayer/ng-spark/layout/shell';
import { SparkLayoutEndDirective } from '@mintplayer/ng-spark/layout/slots';
import { SparkLanguageSelectorComponent } from '@mintplayer/ng-spark/layout/language-selector';
import { SparkAuthBarComponent } from '@mintplayer/ng-spark/auth/auth-bar';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
import { SparkReputationBadgeComponent, SparkReviewQueueLinkComponent } from '@mintplayer/ng-spark/moderation';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkNotificationBellComponent } from '@mintplayer/ng-spark/notifications';

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet, SparkShellComponent, SparkLayoutEndDirective, SparkLanguageSelectorComponent,
    SparkAuthBarComponent, SparkReputationBadgeComponent, SparkReviewQueueLinkComponent, TranslateKeyPipe,
    SparkNotificationBellComponent,
  ],
  templateUrl: './shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShellComponent {
  protected readonly auth = inject(SparkAuthService);
}
