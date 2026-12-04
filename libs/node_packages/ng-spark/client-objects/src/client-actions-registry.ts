import { EnvironmentInjector, Injectable, InjectionToken, inject, runInInjectionContext } from '@angular/core';
import { sparkFeature, type SparkFeature, SparkFeatureOrder } from '@mintplayer/ng-spark';
import type { SparkClientActions } from '@mintplayer/ng-spark/models';

/** Builds a type's client actions; called once, in an injection context, so it may `inject()`. */
export type SparkClientActionsFactory = () => SparkClientActions;

/** Client actions by the name of the JSON-only virtual type they serve, e.g. `{ MercatorLayer: () => new LayerActions() }`. */
export type SparkClientActionsMap = Readonly<Record<string, SparkClientActionsFactory>>;

/** Multi-provider token; use {@link withClientActions}. A later registration of a type wins. */
export const SPARK_CLIENT_ACTIONS = new InjectionToken<readonly SparkClientActionsMap[]>('SPARK_CLIENT_ACTIONS');

/**
 * Registers the browser's actions of JSON-only virtual types (#753, D11): the counterpart of a server `{Name}Actions`
 * class, for an object that lives in the browser.
 *
 * The set is closed, as `withClientMethods`'s is: a type gets the actions the app registered for it here (or that its
 * `spark-client-object-form` was handed), and nothing the server sends is evaluated. A component that owns the state
 * the actions work on (a drawing's worker, say) hands its own to the form's `actions` input instead.
 *
 * @example
 * withClientActions({ CalculatorInput: () => new CalculatorInputActions() })
 */
export function withClientActions(actions: SparkClientActionsMap): SparkFeature {
  return sparkFeature('clientActions', SparkFeatureOrder.registrations,
    [{ provide: SPARK_CLIENT_ACTIONS, useValue: actions, multi: true }], { multi: true });
}

/** The client actions registered with {@link withClientActions}, built on first use. */
@Injectable({ providedIn: 'root' })
export class SparkClientActionsRegistry {
  private readonly injector = inject(EnvironmentInjector);
  private readonly factories: ReadonlyMap<string, SparkClientActionsFactory>;
  private readonly built = new Map<string, SparkClientActions>();

  constructor() {
    const factories = new Map<string, SparkClientActionsFactory>();
    for (const registration of inject(SPARK_CLIENT_ACTIONS, { optional: true }) ?? []) {
      for (const [type, factory] of Object.entries(registration))
        factories.set(type, factory);
    }
    this.factories = factories;
  }

  /** The client actions of the type named `typeName`, or null when none were registered. */
  resolve(typeName: string): SparkClientActions | null {
    const built = this.built.get(typeName);
    if (built) return built;
    const factory = this.factories.get(typeName);
    if (!factory) return null;
    const actions = runInInjectionContext(this.injector, factory);
    this.built.set(typeName, actions);
    return actions;
  }
}
