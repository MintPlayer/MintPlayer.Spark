//#if (UseNotifications || UseOrganizations)
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
//#else
import { ChangeDetectionStrategy, Component } from '@angular/core';
//#endif
import { RouterOutlet } from '@angular/router';
//#if (IsNavbar)
import { SparkNavbarComponent } from '@mintplayer/ng-spark/layout/navbar';
//#else
import { SparkShellComponent } from '@mintplayer/ng-spark/layout/shell';
//#endif
//#if (UseNotifications || UseOrganizations)
import { SparkLayoutEndDirective } from '@mintplayer/ng-spark/layout/slots';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
//#endif
//#if (UseNotifications)
import { SparkNotificationBellComponent } from '@mintplayer/ng-spark/notifications';
//#endif
//#if (UseOrganizations)
import { SparkOrganizationSwitcherComponent } from '@mintplayer/ng-spark/organizations';
//#endif

//#if (IsNavbar)
/** The application frame: Spark's navbar builds its dropdowns from App_Data/programUnits.json. */
//#else
/** The application frame: Spark's shell builds the menu from App_Data/programUnits.json. */
//#endif
@Component({
  selector: 'app-shell',
//#if (IsNavbar && UseNotifications && UseOrganizations)
  imports: [RouterOutlet, SparkNavbarComponent, SparkLayoutEndDirective, SparkNotificationBellComponent, SparkOrganizationSwitcherComponent],
//#elseif (IsNavbar && UseNotifications)
  imports: [RouterOutlet, SparkNavbarComponent, SparkLayoutEndDirective, SparkNotificationBellComponent],
//#elseif (IsNavbar && UseOrganizations)
  imports: [RouterOutlet, SparkNavbarComponent, SparkLayoutEndDirective, SparkOrganizationSwitcherComponent],
//#elseif (IsNavbar)
  imports: [RouterOutlet, SparkNavbarComponent],
//#elseif (UseNotifications && UseOrganizations)
  imports: [RouterOutlet, SparkShellComponent, SparkLayoutEndDirective, SparkNotificationBellComponent, SparkOrganizationSwitcherComponent],
//#elseif (UseNotifications)
  imports: [RouterOutlet, SparkShellComponent, SparkLayoutEndDirective, SparkNotificationBellComponent],
//#elseif (UseOrganizations)
  imports: [RouterOutlet, SparkShellComponent, SparkLayoutEndDirective, SparkOrganizationSwitcherComponent],
//#else
  imports: [RouterOutlet, SparkShellComponent],
//#endif
  template: `
//#if (IsNavbar)
    <spark-navbar title="SparkApp">
//#else
    <spark-shell title="SparkApp">
//#endif
//#if (UseNotifications || UseOrganizations)
      <ng-container *sparkLayoutEnd>
        @if (auth.isAuthenticated()) {
//#if (UseOrganizations)
          <!-- Lists of organization-owned rows follow the organization picked here. -->
          <spark-organization-switcher />
//#endif
//#if (UseNotifications)
          <!-- The live unread count, the recent notifications and the push opt-in. -->
          <spark-notification-bell />
//#endif
        }
      </ng-container>
//#endif
      <router-outlet />
//#if (IsNavbar)
    </spark-navbar>
//#else
    </spark-shell>
//#endif
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
//#if (UseNotifications || UseOrganizations)
export class ShellComponent {
  protected readonly auth = inject(SparkAuthService);
}
//#else
export class ShellComponent {}
//#endif
