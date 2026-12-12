import { Component, ChangeDetectionStrategy } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SparkShellComponent } from '@mintplayer/ng-spark/layout/shell';
import { SparkLayoutEndDirective } from '@mintplayer/ng-spark/layout/slots';
import { SparkLanguageSelectorComponent } from '@mintplayer/ng-spark/layout/language-selector';
import { SparkAuthBarComponent } from '@mintplayer/ng-spark/auth/auth-bar';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, SparkShellComponent, SparkLayoutEndDirective, SparkLanguageSelectorComponent, SparkAuthBarComponent],
  templateUrl: './shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShellComponent {}
