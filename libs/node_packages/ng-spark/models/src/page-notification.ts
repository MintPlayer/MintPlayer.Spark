import { TranslatedString } from './translated-string';

/**
 * How a notification reads; numeric on the wire, as the server's `NotificationKind`. Shared by the page notifications
 * (#735) and the `Notify` client operation, which re-exports it from `@mintplayer/ng-spark/client-operations`.
 */
export enum NotificationKind {
  Info = 0,
  Success = 1,
  Warning = 2,
  Error = 3,
}

/**
 * What a hook said about a PersistentObject or a query result for the page it is shown on (#735): the server's
 * `AddNotification`, beside `DisableActions`. The default pages draw each as a `<bs-alert>` above their content
 * (`<spark-page-notifications>`). Server-written; never sent back.
 */
export interface PageNotification {
  message: TranslatedString;
  kind: NotificationKind;
}
