import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SparkShellComponent } from '@mintplayer/ng-spark/layout/shell';
import { SparkLayoutEndDirective } from '@mintplayer/ng-spark/layout/slots';
import { SparkLanguageSelectorComponent } from '@mintplayer/ng-spark/layout/language-selector';
import { SparkAuthBarComponent } from '@mintplayer/ng-spark/auth/auth-bar';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, SparkShellComponent, SparkLayoutEndDirective, SparkLanguageSelectorComponent, SparkAuthBarComponent],
  // The menu is server-driven (App_Data/programUnits.json): "My drawings" is the Drawing query page.
  template: `
    <spark-shell title="Mercator">
      <ng-container *sparkLayoutEnd>
        <spark-language-selector />
        <spark-auth-bar />
      </ng-container>
      <router-outlet />
    </spark-shell>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShellComponent {}
