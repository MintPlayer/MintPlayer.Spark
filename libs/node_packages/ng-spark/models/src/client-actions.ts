import type { EntityType } from './entity-type';
import type { PersistentObject } from './persistent-object';
import type { PersistentObjectAttribute } from './persistent-object-attribute';
import type { ValidationError } from './validation-error';

/**
 * What every client action is handed: the type, as the server describes it to this caller, and the app's context
 * (whatever the host gave `spark-client-object-form`, e.g. the selection a sidebar shows).
 */
export interface SparkClientActionArgs<TContext = unknown> {
  entityType: EntityType;
  context: TContext;
}

/** A refresh asked by the attribute named `triggeredBy` (#753, D12): reshape the object, never write it. */
export interface SparkClientRefreshArgs<TContext = unknown> extends SparkClientActionArgs<TContext> {
  object: PersistentObject;
  triggeredBy: string;
}

/**
 * A save (#753, D12): `object` carries every value, and `changed` names the attributes the user changed (each with
 * `isValueChanged`). A new object, from `onNew`, is saved with `isNew`.
 */
export interface SparkClientSaveArgs<TContext = unknown> extends SparkClientActionArgs<TContext> {
  object: PersistentObject;
  changed: readonly string[];
  isNew: boolean;
}

/** A new object, for Add new on a Reference to this type (#753, G7): the owner it is added from, and the typed term. */
export interface SparkClientNewArgs<TContext = unknown> extends SparkClientActionArgs<TContext> {
  parent: PersistentObject | null;
  searchTerm?: string;
}

/** A custom action run in the browser (#753, G8): the object it runs on, when it runs on one. */
export interface SparkClientCustomActionArgs<TContext = unknown> extends SparkClientActionArgs<TContext> {
  object: PersistentObject | null;
}

/**
 * A save the client action refused, for a reason the user reads under the field, as a server's 400 is shown. Nothing
 * was written.
 */
export interface SparkClientRefusal {
  validationErrors: ValidationError[];
}

/**
 * The answer of a save: the object as it is now (the form shows it), a refusal, or nothing when the app will hand the
 * form a new context itself (a worker that answers later, for one).
 */
export type SparkClientSaveResult = PersistentObject | SparkClientRefusal | void;

type Answer<T> = T | Promise<T>;

/**
 * The browser's counterpart of a server `{Name}Actions` class (#753, D11), for a JSON-only virtual type: an object that
 * lives in the browser and is shown with `spark-po-form`. Each hook takes and gives a `PersistentObject`, as the
 * server's do.
 *
 * - **`onLoad`** builds the object from the context. It needs `Read/{Type}`.
 * - **`onRefresh`** reshapes it when an attribute with `triggersRefresh` changes: what shows, what is required, the
 *   values a hook computes. It needs `Edit/{Type}` and never writes.
 * - **`onSave`** writes the changed attributes. It needs `Edit/{Type}` (`New/{Type}` for a new object).
 * - **`onNew`** builds a blank object for Add new. It needs `New/{Type}`.
 * - **`customActions`**: custom actions declared in `actions.json` with `"runsOn": "client"`, run only when the server
 *   lists them for the type (the `{Name}/{Type}` right). One may run outside the form (a menu, a gesture), so it takes
 *   its own context type, `TActionContext`, the form's unless given.
 *
 * These checks gate what the browser shows and does, with `security.json`'s vocabulary. They are not a security
 * boundary: nothing a client action does reaches stored data, which is why they exist only for virtual types.
 */
export interface SparkClientActions<TContext = any, TActionContext = TContext> {
  onLoad(args: SparkClientActionArgs<TContext>): Answer<PersistentObject>;
  onRefresh?(args: SparkClientRefreshArgs<TContext>): Answer<PersistentObject>;
  onSave?(args: SparkClientSaveArgs<TContext>): Answer<SparkClientSaveResult>;
  onNew?(args: SparkClientNewArgs<TContext>): Answer<PersistentObject>;
  customActions?: Readonly<Record<string, (args: SparkClientCustomActionArgs<TActionContext>) => Answer<PersistentObject | void>>>;
}

/** Whether a save's answer is a refusal. */
export function isSparkClientRefusal(result: SparkClientSaveResult): result is SparkClientRefusal {
  return !!result && Array.isArray((result as SparkClientRefusal).validationErrors);
}

/**
 * A `PersistentObject` of `entityType` with every attribute as the model declares it (required, read-only, where it
 * shows, its rules, Add new) and the given values: the browser's counterpart of the server scaffolding a JSON-only
 * virtual type (`manager.GetPersistentObjectAsync`). A client action starts its answer from it and changes what it
 * decides per object (`showedOn`, `isReadOnly`, `options`, `differsInBulkEditMode`).
 */
export function scaffoldPersistentObject(
  entityType: EntityType,
  values: Readonly<Record<string, unknown>> = {},
  id = '',
): PersistentObject {
  return {
    id,
    name: entityType.name,
    objectTypeId: entityType.id,
    attributes: entityType.attributes.map(a => ({
      id: a.id,
      name: a.name,
      label: a.label,
      description: a.description,
      dataType: a.dataType,
      isArray: a.isArray,
      isRequired: a.isRequired,
      isReadOnly: a.isReadOnly,
      order: a.order,
      query: a.query,
      canAddNewReference: a.canAddNewReference,
      lookupReferenceType: a.lookupReferenceType,
      showedOn: a.showedOn,
      rules: a.rules ?? [],
      group: a.group,
      renderer: a.renderer,
      rendererOptions: a.rendererOptions,
      value: values[a.name] ?? null,
    })),
  };
}

/** The attribute named `name` of `object`; throws when the type has none, which is a model mistake. */
export function attributeOf(object: PersistentObject, name: string): PersistentObjectAttribute {
  const attribute = object.attributes.find(a => a.name === name);
  if (!attribute) throw new Error(`'${object.name}' has no attribute '${name}'.`);
  return attribute;
}

/** The value of the attribute named `name`, or null when it has none (or the object lacks it). */
export function attributeValue<T = unknown>(object: PersistentObject, name: string): T | null {
  return (object.attributes.find(a => a.name === name)?.value ?? null) as T | null;
}
