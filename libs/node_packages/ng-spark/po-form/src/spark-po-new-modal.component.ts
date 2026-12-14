import { ChangeDetectionStrategy, Component, OnInit, computed, forwardRef, inject, input, output, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsModalComponent, BsModalHeaderDirective, BsModalFooterDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsSpinnerComponent } from '@mintplayer/ng-bootstrap/spinner';
import { SparkService } from '@mintplayer/ng-spark/services';
import { ResolveTranslationPipe, TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import {
  EntityType,
  EntityTypeResolver,
  PersistentObject,
  RefreshOverlay,
  SparkClientActions,
  ValidationError,
  applyOverlay,
  dictToNestedPo,
  isSparkClientRefusal,
  nestedPoToDict,
  overlayFromResponse,
  scaffoldPersistentObject,
} from '@mintplayer/ng-spark/models';
import { SparkPoFormComponent, type SparkRefreshHandler } from './spark-po-form.component';

/** What an **Add new** from a Reference picker opens the popup with (reference add-new PRD D16). */
export interface AddNewReferenceRequest {
  /** The referenced type: the type of the object being created. */
  target: EntityType;
  /** The owner's entity type id: the type that declares the Reference attribute. */
  ownerType: string;
  /** The owner's Reference attribute the picker edits. */
  referenceAttribute: string;
  /** The owner as it is now, with its `parent` chain (D12). */
  parent: PersistentObject;
  /** The picker's search term when [+] was clicked (D17); the server prefills the attribute's `defaultAttribute`. */
  searchTerm?: string;
  /**
   * The target is a JSON-only virtual type with client actions (#753, G7): the blank object comes from its `onNew`,
   * its refreshes from `onRefresh`, and Save is its `onSave`. Nothing goes to `/po/new` or `/po/create`.
   */
  clientActions?: SparkClientActions | null;
  /** The client object form's context, handed to the client actions. */
  context?: unknown;
}

/**
 * The **Add new** popup: the referenced type's blank object from `/po/new` (its `OnNewAsync`, with the
 * picker context), edited in the shared form and created with `/po/create`. It closes with the created
 * object, or `null` when cancelled (R9). Opened through {@link SparkPoNewModalService}, one instance per
 * call, so a popup's own form can open another on top (D16).
 */
@Component({
  selector: 'spark-po-new-modal',
  imports: [
    BsModalComponent, BsModalHeaderDirective, BsModalFooterDirective, BsButtonTypeDirective, BsSpinnerComponent,
    // The form opens this popup through the service, which renders this component: a cycle between
    // the two files, broken here.
    forwardRef(() => SparkPoFormComponent),
    TranslateKeyPipe, ResolveTranslationPipe,
  ],
  template: `
    <bs-modal [open]="isOpen()" (openChange)="!$event && cancel()">
      <ng-container *bsModalHeader>{{ 'common.new' | t }} {{ request().target.label | resolveTranslation:request().target.name }}</ng-container>
      @if (isOpen()) {
        @for (error of generalErrors(); track $index) {
          <div class="text-danger mb-2 spark-po-new-error">{{ error.errorMessage | resolveTranslation }}</div>
        }
        @if (cancelledByServer()) {
          <div class="text-warning mb-2">{{ 'common.createCancelled' | t }}</div>
        }
        @if (entityType(); as et) {
          <spark-po-form
            [entityType]="et"
            [objectTypeId]="request().clientActions ? undefined : et.id"
            [refreshHandler]="clientRefresh"
            [(formData)]="formData"
            [(refreshOverlay)]="refreshOverlay"
            [validationErrors]="validationErrors()"
            [ownerParent]="request().parent"
            [showButtons]="false">
          </spark-po-form>
        } @else if (!loadFailed()) {
          <div class="text-center p-3"><bs-spinner /></div>
        }
      }
      <ng-container *bsModalFooter>
        <button type="button" class="spark-po-new-save" [color]="colors.primary" [disabled]="!entityType() || isSaving()" (click)="save()">
          {{ 'common.save' | t }}
        </button>
        <button type="button" class="spark-po-new-cancel" [color]="colors.secondary" (click)="cancel()">{{ 'common.cancel' | t }}</button>
      </ng-container>
    </bs-modal>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SparkPoNewModalComponent implements OnInit {
  private readonly sparkService = inject(SparkService);

  request = input.required<AddNewReferenceRequest>();
  /** The created object, or `null` when the popup was cancelled. Emitted once. */
  closed = output<PersistentObject | null>();

  colors = Color;
  isOpen = signal(true);
  entityType = signal<EntityType | null>(null);
  formData = signal<Record<string, any>>({});
  refreshOverlay = signal<RefreshOverlay>({});
  validationErrors = signal<ValidationError[]>([]);
  isSaving = signal(false);
  loadFailed = signal(false);
  /** A server interceptor answered the create with "nothing created" (204, R5): the popup stays open. */
  cancelledByServer = signal(false);
  private allEntityTypes: EntityType[] = [];

  /** Errors the form cannot show beside a field: none named, or on an attribute it does not draw. */
  generalErrors = computed(() => {
    const drawn = new Set((this.entityType()?.attributes ?? []).map(a => a.name));
    return this.validationErrors().filter(e => !e.attributeName || !drawn.has(e.attributeName.split(/[.[]/)[0]));
  });

  ngOnInit(): void {
    void this.load();
  }

  /** The client actions' refresh, for a virtual target (#753, G7); null for the server's own. */
  protected clientRefresh: SparkRefreshHandler | null = null;

  private async load(): Promise<void> {
    const request = this.request();
    if (request.clientActions) {
      await this.loadFromClient(request, request.clientActions);
      return;
    }
    try {
      const [types, definition, po] = await Promise.all([
        this.sparkService.getEntityTypes(),
        // The create form's shape (#264): what the caller may not create is absent.
        this.sparkService.getEntityType(request.target.id, 'new'),
        this.sparkService.newObject(request.target.id, {
          parentType: request.ownerType,
          referenceAttribute: request.referenceAttribute,
          parent: request.parent,
          parameters: request.searchTerm ? { searchTerm: request.searchTerm } : undefined,
        }),
      ]);
      this.allEntityTypes = types;
      // New is not possible now (#734): the object says so, with the rule's notifications. As the create page does,
      // the popup shows why and no form (loadFailed leaves the form out and Save disabled).
      if (po?.disabledActions?.some(name => ['new', 'save'].includes(name.toLowerCase()))) {
        this.loadFailed.set(true);
        this.validationErrors.set(po.notifications?.length
          ? po.notifications.map(n => ({ attributeName: '', errorMessage: n.message, ruleType: 'error' }) as ValidationError)
          : [{ attributeName: '', errorMessage: { en: 'The new item could not be prepared.' }, ruleType: 'error' } as ValidationError]);
        return;
      }
      // What OnNewAsync decided (hidden, read-only, required) applies from the first render.
      this.refreshOverlay.set(overlayFromResponse(po));
      this.formData.set(nestedPoToDict(po));
      this.entityType.set(definition);
    } catch (e) {
      this.loadFailed.set(true);
      this.validationErrors.set(errorsOf(e, 'The new item could not be prepared.'));
    }
  }

  /**
   * A virtual target's blank object, from its client actions (#753, G7). The type and the `New` right still come from
   * the server: `security.json` decides who may add one, as for a stored type.
   */
  private async loadFromClient(request: AddNewReferenceRequest, actions: SparkClientActions): Promise<void> {
    try {
      const [definition, permissions] = await Promise.all([
        this.sparkService.getEntityType(request.target.id, 'new'),
        this.sparkService.getPermissions(request.target.id),
      ]);
      if (!permissions.canCreate || !actions.onSave) {
        this.loadFailed.set(true);
        this.validationErrors.set([{
          attributeName: '',
          errorMessage: { en: 'You may not add one.', fr: 'Vous ne pouvez pas en ajouter.', nl: 'U mag er geen toevoegen.' },
          ruleType: 'error',
        } as ValidationError]);
        return;
      }
      const po = actions.onNew
        ? await actions.onNew({ entityType: definition, context: request.context, parent: request.parent, searchTerm: request.searchTerm })
        : scaffoldPersistentObject(definition);
      const onRefresh = actions.onRefresh;
      this.clientRefresh = onRefresh
        ? (object, triggeredBy) => Promise.resolve(onRefresh({ entityType: definition, context: request.context, object, triggeredBy }))
        : null;
      this.refreshOverlay.set(overlayFromResponse(po));
      this.formData.set(nestedPoToDict(po));
      this.entityType.set(definition);
    } catch (e) {
      this.loadFailed.set(true);
      this.validationErrors.set(errorsOf(e, 'The new item could not be prepared.'));
    }
  }

  /** Saves a virtual target through its client actions' `onSave`: the created object closes the popup, a refusal shows. */
  private async saveToClient(entityType: EntityType, actions: SparkClientActions): Promise<void> {
    const values = this.formData();
    const object = scaffoldPersistentObject(entityType, values);
    for (const attribute of object.attributes) attribute.isValueChanged = true;
    try {
      const result = await actions.onSave!({
        entityType,
        context: this.request().context,
        object,
        changed: object.attributes.map(a => a.name),
        isNew: true,
      });
      this.isSaving.set(false);
      if (isSparkClientRefusal(result)) {
        this.validationErrors.set(result.validationErrors);
        return;
      }
      // The created object labels the picked row; an action that answers nothing created nothing the picker can name.
      if (!result) {
        this.cancelledByServer.set(true);
        return;
      }
      this.finish(result);
    } catch (e) {
      this.isSaving.set(false);
      this.validationErrors.set(errorsOf(e, 'An unexpected error occurred'));
    }
  }

  async save(): Promise<void> {
    const entityType = this.entityType();
    if (!entityType || this.isSaving()) return;

    this.isSaving.set(true);
    this.validationErrors.set([]);
    this.cancelledByServer.set(false);

    const clientActions = this.request().clientActions;
    if (clientActions) {
      await this.saveToClient(entityType, clientActions);
      return;
    }

    const resolver: EntityTypeResolver = clrName =>
      this.allEntityTypes.find(t => t.clrType === clrName) ?? entityType.detailTypes?.find(t => t.clrType === clrName);
    const overlay = this.refreshOverlay();
    const writable = new Set(entityType.attributes
      .map(a => applyOverlay(a, overlay[a.name]))
      .filter(a => !a.isReadOnly)
      .map(a => a.name));
    const built = dictToNestedPo(this.formData(), entityType, resolver);
    const po: Partial<PersistentObject> = {
      name: entityType.name,
      objectTypeId: entityType.id,
      attributes: built.attributes.filter(a => writable.has(a.name)),
    };

    try {
      const created = await this.sparkService.create(entityType.id, po);
      this.isSaving.set(false);
      if (!created) {
        this.cancelledByServer.set(true);
        return;
      }
      this.finish(created);
    } catch (e) {
      this.isSaving.set(false);
      this.validationErrors.set(errorsOf(e, 'An unexpected error occurred'));
    }
  }

  cancel(): void {
    this.finish(null);
  }

  private finish(result: PersistentObject | null): void {
    if (!this.isOpen()) return;
    this.isOpen.set(false);
    this.closed.emit(result);
  }
}

/** The errors of a refused request, read from the envelope as po-create reads them. */
function errorsOf(e: unknown, fallback: string): ValidationError[] {
  const error = e as HttpErrorResponse;
  const errors = error?.error?.result?.errors ?? error?.error?.errors;
  if (error?.status === 400 && errors) return errors;
  // A refusal of any status says why in its own text when it has one (#734); Angular's generic message is the last resort.
  const text = error?.error?.result?.error ?? error?.error?.error;
  return [{ attributeName: '', errorMessage: { en: (typeof text === 'string' && text) || error?.message || fallback }, ruleType: 'error' } as ValidationError];
}
