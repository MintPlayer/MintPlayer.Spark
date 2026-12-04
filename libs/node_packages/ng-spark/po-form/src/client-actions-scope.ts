import { InjectionToken } from '@angular/core';
import type { SparkClientActions } from '@mintplayer/ng-spark/models';

/**
 * The client actions a form inside `spark-client-object-form` reaches (#753, G7): an **Add new** on a Reference to a
 * JSON-only virtual type runs that type's `onNew` and `onSave` here, never `/po/new` and `/po/create`. Provided by the
 * client object form; absent elsewhere, where every type is the server's.
 */
export interface SparkClientActionsScope {
  /** The client actions of the type named `typeName`, or null when the app registered none. */
  actionsFor(typeName: string): SparkClientActions | null;
  /** The context the host gave the client object form, handed on to the actions. */
  context(): unknown;
}

export const SPARK_CLIENT_ACTIONS_SCOPE = new InjectionToken<SparkClientActionsScope>('SPARK_CLIENT_ACTIONS_SCOPE');
