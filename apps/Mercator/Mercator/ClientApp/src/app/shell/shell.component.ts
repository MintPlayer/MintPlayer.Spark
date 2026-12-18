import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SparkShellComponent } from '@mintplayer/ng-spark/layout/shell';
import { SparkLayoutActionsDirective, SparkLayoutEndDirective } from '@mintplayer/ng-spark/layout/slots';
import { SparkLanguageSelectorComponent } from '@mintplayer/ng-spark/layout/language-selector';
import { SparkAuthBarComponent } from '@mintplayer/ng-spark/auth/auth-bar';
import { SparkNotificationBellComponent } from '@mintplayer/ng-spark/notifications';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { ToolSearchBoxComponent } from './tool-search-box.component';

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    SparkShellComponent,
    SparkLayoutActionsDirective,
    SparkLayoutEndDirective,
    SparkLanguageSelectorComponent,
    SparkNotificationBellComponent,
    SparkAuthBarComponent,
    ToolSearchBoxComponent,
    TranslateKeyPipe,
  ],
  // The menu is server-driven (App_Data/programUnits.json): "My drawings" is the Drawing query page.
  // The footer's links are the server's pages (Legal/, PRD §5.27), not routes: the service worker leaves them to the
  // server (ngsw-config.json), and they read the language from the spark-lang cookie. The editor's page has none (styles.scss).
  // The bell is where a server action's message shows (Notify), such as a report's thanks or an upload's refusal.
  template: `
    <spark-shell title="Mercator">
      <app-tool-search-box *sparkLayoutActions />
      <ng-container *sparkLayoutEnd>
        <spark-language-selector />
        <spark-notification-bell />
        <spark-auth-bar />
      </ng-container>
      <router-outlet />
      <footer data-legal-links>
        <a href="/privacy" [title]="'app.shellPrivacyTitle' | t">{{ 'app.privacy' | t }}</a> · <a href="/terms" [title]="'app.shellTermsTitle' | t">{{ 'app.terms' | t }}</a> · <a href="/about" [title]="'app.shellAboutTitle' | t">{{ 'app.about' | t }}</a> · <a href="/licenses" [title]="'app.shellLicensesTitle' | t">{{ 'app.licenses' | t }}</a>
      </footer>
    </spark-shell>
  `,
  styleUrl: './shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShellComponent {}
