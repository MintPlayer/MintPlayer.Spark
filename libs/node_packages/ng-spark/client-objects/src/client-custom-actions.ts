import { Injectable, inject } from '@angular/core';
import { SparkService } from '@mintplayer/ng-spark/services';
import type { CustomActionDefinition, PersistentObject, SparkClientActions } from '@mintplayer/ng-spark/models';
import { SparkClientActionsRegistry } from './client-actions-registry';
import { SparkClientMetadata, clientActionsRefusal } from './client-metadata';

/** What a client custom action runs with: the object it acts on, if any, and the actions to use instead of the registry's. */
export interface SparkClientCustomActionRun {
  object?: PersistentObject | null;
  context?: unknown;
  actions?: SparkClientActions | null;
}

/**
 * Custom actions that run in the browser (#753, G8): declared in `actions.json` with `"runsOn": "client"`, granted in
 * `security.json` as `{Name}/{Type}` like any custom action, and listed by `/spark/actions/list`. The server never runs
 * one (`/actions/execute` refuses it) and lists one only on a JSON-only virtual type.
 *
 * An action runs only when the server lists it for the type and the app implements it (`customActions` of the type's
 * client actions). The list is asked per call, never kept: it depends on the caller, and a kept one would outlive a
 * sign-out (as `SparkQueryActionsService` says).
 */
@Injectable({ providedIn: 'root' })
export class SparkClientCustomActions {
  private readonly sparkService = inject(SparkService);
  private readonly metadata = inject(SparkClientMetadata);
  private readonly registry = inject(SparkClientActionsRegistry);

  /** The client custom actions the caller may run on `type`, in the catalogue's order. */
  async list(type: string, actions?: SparkClientActions | null): Promise<CustomActionDefinition[]> {
    const { entityType } = await this.metadata.get(type);
    if (clientActionsRefusal(entityType)) return [];
    const implemented = (actions ?? this.registry.resolve(entityType.name))?.customActions ?? {};
    const listed = await this.sparkService.getCustomActions(entityType.id);
    return listed.filter(action => action.runsOn === 'client' && typeof implemented[action.name] === 'function');
  }

  /**
   * Runs the client custom action `name` on `type`, when the server lists it for this caller and the app implements it.
   * Resolves with what the action answered; false when it may not run here (not listed, not implemented, or a stored type).
   */
  async run(type: string, name: string, run: SparkClientCustomActionRun = {}): Promise<PersistentObject | void | false> {
    const { entityType } = await this.metadata.get(type);
    const actions = run.actions ?? this.registry.resolve(entityType.name);
    const available = await this.list(type, actions);
    const implementation = actions?.customActions?.[name];
    if (!implementation || !available.some(action => action.name === name)) {
      console.warn(`[spark] the client custom action '${name}' may not run on '${entityType.name}' here: not listed for this caller, or not implemented.`);
      return false;
    }
    return await implementation({ entityType, context: run.context, object: run.object ?? null });
  }
}
