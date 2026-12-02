import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { NotificationKind, PageNotification } from '@mintplayer/ng-spark/models';
import { ResolveTranslationPipe } from '@mintplayer/ng-spark/pipes';

type AlertColor = 'info' | 'success' | 'warning' | 'danger';

const COLORS: Record<NotificationKind, AlertColor> = {
  [NotificationKind.Info]: 'info',
  [NotificationKind.Success]: 'success',
  [NotificationKind.Warning]: 'warning',
  [NotificationKind.Error]: 'danger',
};

/**
 * The notifications a hook added to a PersistentObject or a query result (#735: `AddNotification`, beside
 * `DisableActions`), one `<bs-alert>` each, coloured by kind. The create, detail and edit pages and the query grid
 * draw it above their content; an app's own page can too.
 */
@Component({
  selector: 'spark-page-notifications',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BsAlertComponent, ResolveTranslationPipe],
  templateUrl: './spark-page-notifications.component.html',
})
export class SparkPageNotificationsComponent {
  readonly notifications = input<readonly PageNotification[] | null | undefined>([]);

  colorOf(kind: NotificationKind): AlertColor {
    return COLORS[kind] ?? 'info';
  }
}
