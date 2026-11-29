import { Component, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { SparkNavbarComponent, SparkNavbarMenuEndDirective } from '@mintplayer/ng-spark/layout/navbar';
import { SparkLayoutEndDirective } from '@mintplayer/ng-spark/layout/slots';
import { SparkLanguageSelectorComponent } from '@mintplayer/ng-spark/layout/language-selector';
import { SparkAuthBarComponent } from '@mintplayer/ng-spark/auth/auth-bar';
import { SparkNotificationBellComponent } from '@mintplayer/ng-spark/notifications';

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    BsDropdownMenuComponent,
    BsDropdownItemComponent,
    SparkIconComponent,
    SparkNavbarComponent,
    SparkNavbarMenuEndDirective,
    SparkLayoutEndDirective,
    SparkLanguageSelectorComponent,
    SparkAuthBarComponent,
    SparkNotificationBellComponent,
  ],
  templateUrl: './shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShellComponent {}
