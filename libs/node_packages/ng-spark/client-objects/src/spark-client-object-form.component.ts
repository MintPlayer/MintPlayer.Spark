import { ChangeDetectionStrategy, Component, computed, effect, forwardRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import {
  EntityType,
  EntityPermissions,
  PersistentObject,
  RefreshOverlay,
  SparkClientActions,
  ValidationError,
  isSparkClientRefusal,
  nestedPoToDict,
  overlayFromResponse,
  scaffoldPersistentObject,
} from '@mintplayer/ng-spark/models';
import {
  SPARK_CLIENT_ACTIONS_SCOPE,
  SparkClientActionsScope,
  SparkPoFormComponent,
  type SparkPoFormLayout,
  type SparkRefreshHandler,
} from '@mintplayer/ng-spark/po-form';
import { SparkClientActionsRegistry } from './client-actions-registry';
import { SparkClientMetadata, clientActionsRefusal } from './client-metadata';

/**
 * When a client object is saved (#753, D12): each committed field on its own (`commit`, a side pane: one change, one
 * undo step), or everything the user changed when the host calls {@link SparkClientObjectFormComponent.save}
 * (`manual`, a dialog's OK).
 */
export type SparkClientSaveMode = 'commit' | 'manual';

/**
 * Shows and edits an object that lives in the browser (#753): a JSON-only virtual type, rendered by `spark-po-form`
 * like any persistent object, with its lifecycle run by client actions instead of the server.
 *
 * - **The type** is fetched once per session ({@link SparkClientMetadata}), with the caller's rights on it. A type with a
 *   C# class is refused: a stored type's lifecycle stays on the server (D11).
 * - **Load:** `onLoad` builds the object from the {@link context}; a new context loads it again. Without `Read/{Type}`
 *   nothing renders.
 * - **Refresh:** an attribute with `triggersRefresh` asks `onRefresh`, which reshapes the object (what shows, what is
 *   required) and never writes.
 * - **Save:** `onSave` gets the changed attributes. Without `Edit/{Type}` the form is read-only.
 * - **Add new** on a Reference to another virtual type runs that type's `onNew` and `onSave` (G7).
 *
 * The actions come from the {@link actions} input (a component that owns the state hands its own) or from
 * `withClientActions`.
 */
@Component({
  selector: 'spark-client-object-form',
  imports: [SparkPoFormComponent],
  providers: [{ provide: SPARK_CLIENT_ACTIONS_SCOPE, useExisting: forwardRef(() => SparkClientObjectFormComponent) }],
  template: `
    @if (refusal(); as message) {
      <p class="text-danger small spark-client-object-refusal">{{ message }}</p>
    } @else if (entityType(); as et) {
      <spark-po-form
        [entityType]="et"
        [(formData)]="formData"
        [(refreshOverlay)]="overlay"
        [refreshHandler]="refreshHandler()"
        [loadedObject]="object()"
        [validationErrors]="validationErrors()"
        [showReadOnly]="true"
        [layout]="layout()"
        (committed)="onCommitted($event)">
      </spark-po-form>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-spark-client-object]': 'type()' },
})
export class SparkClientObjectFormComponent implements SparkClientActionsScope {
  private readonly metadata = inject(SparkClientMetadata);
  private readonly registry = inject(SparkClientActionsRegistry);
  private readonly form = viewChild(SparkPoFormComponent);

  /** The JSON-only virtual type, by name, alias or id. */
  readonly type = input.required<string>();
  /** What the client actions load the object from; a new value loads it again. */
  readonly context = input<unknown>(undefined);
  /** Client actions by type name, for this form and the Add new popups it opens; ahead of `withClientActions`. */
  readonly actions = input<Readonly<Record<string, SparkClientActions>>>({});
  readonly saveOn = input<SparkClientSaveMode>('commit');
  readonly layout = input<SparkPoFormLayout>('compact');
  /** A save's answer, the object as it is now. */
  readonly saved = output<PersistentObject>();

  protected readonly entityType = signal<EntityType | null>(null);
  protected readonly object = signal<PersistentObject | null>(null);
  protected readonly formData = signal<Record<string, any>>({});
  protected readonly overlay = signal<RefreshOverlay>({});
  protected readonly validationErrors = signal<ValidationError[]>([]);
  protected readonly refusal = signal<string | null>(null);
  private readonly permissions = signal<EntityPermissions | null>(null);
  private readonly current = signal<SparkClientActions | null>(null);

  /** The values as loaded or last committed: a field equal to its baseline is unchanged and is not saved. */
  private readonly baseline = signal<Record<string, any>>({});
  private loadSeq = 0;
  private saving: Promise<unknown> = Promise.resolve();

  /** Whether the caller may change the object: `Edit/{Type}` and an `onSave` to change it with. */
  readonly canEdit = computed(() => !!this.permissions()?.canEdit && !!this.current()?.onSave);

  /**
   * Whether a field differs from what was loaded or last saved: what {@link save} would hand `onSave`. A dialog binds
   * its OK to it (#751, D76).
   */
  readonly dirty = computed(() => {
    const entityType = this.entityType();
    if (!entityType || !this.object() || !this.canEdit()) return false;
    const values = this.formData();
    const baseline = this.baseline();
    return entityType.attributes.some(a => !sameValue(values[a.name], baseline[a.name]));
  });

  protected readonly refreshHandler = computed<SparkRefreshHandler | null>(() => {
    const actions = this.current();
    const entityType = this.entityType();
    if (!actions?.onRefresh || !entityType || !this.canEdit()) return null;
    const onRefresh = actions.onRefresh.bind(actions);
    return (object, triggeredBy) => Promise.resolve(onRefresh({ entityType, context: this.context(), object, triggeredBy }));
  });

  constructor() {
    effect(() => {
      const type = this.type();
      const context = this.context();
      this.actions();
      untracked(() => void this.load(type, context));
    });
  }

  actionsFor(typeName: string): SparkClientActions | null {
    return this.actions()[typeName] ?? this.registry.resolve(typeName);
  }

  // `context` is the input; the scope hands it on to an Add new's actions.

  /**
   * Saves everything the user changed (`manual`): pending refreshes first, then the browser's rule checks, then
   * `onSave`. True when it saved or there was nothing to save; false on a refusal or a rule failure.
   */
  save(): Promise<boolean> {
    return this.enqueue(() => this.saveChanges(null));
  }

  protected onCommitted(attribute: string): void {
    if (this.saveOn() !== 'commit') return;
    void this.enqueue(() => this.saveChanges([attribute]));
  }

  private async load(type: string, context: unknown): Promise<void> {
    const seq = ++this.loadSeq;
    try {
      const { entityType, permissions } = await this.metadata.get(type);
      if (seq !== this.loadSeq) return;

      const refused = clientActionsRefusal(entityType);
      const actions = refused ? null : this.actionsFor(entityType.name);
      if (refused || !actions) {
        const message = refused ?? `No client actions are registered for '${entityType.name}'.`;
        console.error(`[spark] ${message}`);
        this.refusal.set(message);
        return;
      }
      this.refusal.set(null);
      this.permissions.set(permissions);
      this.current.set(actions);
      if (!permissions.canRead) {
        this.entityType.set(null);
        this.object.set(null);
        return;
      }

      const object = await actions.onLoad({ entityType, context });
      if (seq !== this.loadSeq) return;
      this.apply(entityType, object);
    } catch (error) {
      if (seq !== this.loadSeq) return;
      console.error(`[spark] the client object '${type}' could not be loaded.`, error);
      this.entityType.set(null);
    }
  }

  /**
   * Shows a loaded or saved object. A field the user changed and has not committed keeps its text when the answer
   * left that attribute as it was (the merge a refresh uses), so an answer to one field's save never eats typing in
   * the next.
   */
  private apply(entityType: EntityType, object: PersistentObject): void {
    const loaded = nestedPoToDict(object);
    const previous = this.baseline();
    const current = this.formData();
    const merged: Record<string, any> = { ...loaded };
    if (this.object()) {
      for (const name of Object.keys(loaded)) {
        if (sameValue(loaded[name], previous[name]) && name in current) merged[name] = current[name];
      }
    }

    const overlay = overlayFromResponse(object);
    if (!this.canEdit()) {
      for (const name of Object.keys(overlay)) overlay[name] = { ...overlay[name], isReadOnly: true };
    }

    this.baseline.set(loaded);
    this.validationErrors.set([]);
    this.overlay.set(overlay);
    this.formData.set(merged);
    this.object.set(object);
    this.entityType.set(entityType);
  }

  /** Saves `names` (null: every attribute), or what of them changed; one save at a time, in order. */
  private async saveChanges(names: readonly string[] | null): Promise<boolean> {
    const actions = this.current();
    const entityType = this.entityType();
    const loadedObject = this.object();
    if (!actions?.onSave || !entityType || !loadedObject || !this.canEdit()) return false;

    const form = this.form();
    if (form) {
      // A trigger typed and never left must reshape the object before it is saved, as a page's Save does.
      await form.flushPendingRefresh();
      if (form.clientRuleFailures().length > 0) return false;
    }

    const values = this.formData();
    const candidates = names ?? entityType.attributes.map(a => a.name);
    const before = this.baseline();
    const changed = candidates.filter(name => !sameValue(values[name], before[name]));
    if (changed.length === 0) return true;

    const committed = Object.fromEntries(changed.map(name => [name, before[name]]));
    this.baseline.set({ ...before, ...Object.fromEntries(changed.map(name => [name, values[name]])) });

    const object = this.objectOf(entityType, loadedObject, values, changed);
    try {
      const result = await actions.onSave({ entityType, context: this.context(), object, changed, isNew: false });
      if (isSparkClientRefusal(result)) {
        // Nothing was written: the fields stay changed, so the user can correct them and commit again.
        this.baseline.update(baseline => ({ ...baseline, ...committed }));
        this.validationErrors.set(result.validationErrors);
        return false;
      }
      this.validationErrors.set([]);
      if (result) {
        this.apply(entityType, result);
        this.saved.emit(result);
      }
      return true;
    } catch (error) {
      this.baseline.update(baseline => ({ ...baseline, ...committed }));
      console.error(`[spark] saving the client object '${entityType.name}' failed.`, error);
      return false;
    }
  }

  /** The object as the form holds it, with the changed attributes marked, as the server's save receives it. */
  private objectOf(entityType: EntityType, loaded: PersistentObject, values: Record<string, any>, changed: readonly string[]): PersistentObject {
    const object = scaffoldPersistentObject(entityType, values, loaded.id);
    const marked = new Set(changed);
    for (const attribute of object.attributes) {
      const source = loaded.attributes.find(a => a.name === attribute.name);
      attribute.isValueChanged = marked.has(attribute.name);
      attribute.differsInBulkEditMode = !marked.has(attribute.name) && source?.differsInBulkEditMode === true;
    }
    return { ...object, breadcrumb: loaded.breadcrumb, isBulkEdit: loaded.isBulkEdit };
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.saving.then(work, work);
    this.saving = next.catch(() => undefined);
    return next;
  }
}

/** Equal for saving: structurally for arrays, and null, undefined and '' are all "no value". */
function sameValue(a: unknown, b: unknown): boolean {
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  if (empty(a) || empty(b)) return empty(a) && empty(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  return a === b;
}
