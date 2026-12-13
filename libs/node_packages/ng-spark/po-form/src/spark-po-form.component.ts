import { ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, input, model, output, signal, effect, Type, untracked, viewChild } from '@angular/core';
import { CommonModule, NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { CdkDropList, CdkDrag, CdkDragHandle, CdkDragPreview, CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsCardComponent, BsCardHeaderComponent } from '@mintplayer/ng-bootstrap/card';
import { BsColFormLabelDirective, BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridComponent, BsGridRowDirective, BsGridColumnDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsInputGroupComponent } from '@mintplayer/ng-bootstrap/input-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTreeSelectComponent, BsTreeSelectFooterDirective, InMemoryTreeSelectProvider, TreeNode, type TreeSelectProvider } from '@mintplayer/ng-bootstrap/tree-select';
import { BsModalComponent, BsModalHeaderDirective, BsModalFooterDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsSpinnerComponent } from '@mintplayer/ng-bootstrap/spinner';
import { BsTabControlComponent, BsTabPageComponent, BsTabPageHeaderDirective } from '@mintplayer/ng-bootstrap/tab-control';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkService, SparkLanguageService } from '@mintplayer/ng-spark/services';
import {
  TranslateKeyPipe,
  ResolveTranslationPipe,
  InputTypePipe,
  LookupDisplayTypePipe,
  LookupOptionsPipe,
  AsDetailDisplayValuePipe,
  AsDetailTypePipe,
  AsDetailColumnsPipe,
  AsDetailRowRendererPipe,
  AsDetailCellValuePipe,
  CanCreateDetailRowPipe,
  CanEditDetailRowPipe,
  CanDeleteDetailRowPipe,
  InlineRefOptionsPipe,
  ErrorForAttributePipe,
  LoadedReference,
  LoadedReferences,
  LoadedRowReferences,
  loadedReferenceLabel,
  loadedReferencesOf,
  loadedRowReference,
  loadedRowReferencesOf,
} from '@mintplayer/ng-spark/pipes';
import {
  AttributeGroup,
  AttributeTab,
  ELookupDisplayType,
  EReferenceDisplayType,
  EntityAttributeDefinition,
  EntityPermissions,
  EntityType,
  LookupReference,
  LookupReferenceValue,
  PersistentObject,
  QueryResultItem,
  RefreshOverlay,
  RefreshedOption,
  RuleFailure,
  ShowedOn,
  ValidationError,
  AS_DETAIL_ROW_KEY,
  applyOverlay,
  nestedPoToDict,
  evaluateRules,
  hasShowedOnFlag,
  isFileDataType,
  isPrimitiveArrayAttribute,
  mergeRefreshValues,
  overlayFromResponse,
  resolveTranslation,
  sparkRevealedTab,
  takesWholeRow,
} from '@mintplayer/ng-spark/models';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { SparkAttributeDescriptionComponent } from '@mintplayer/ng-spark/attribute-description';
import { SPARK_ATTRIBUTE_RENDERERS, SparkFileOwner, SparkResolvedRowRenderer, resolveAttributeRenderer, rowRendererInputs, withDeclaredInputs } from '@mintplayer/ng-spark/renderers';
import { SparkReferencePickerComponent } from './spark-reference-picker.component';
import { SparkLookupPickerComponent } from './spark-lookup-picker.component';
import { SparkPrimitiveListEditorComponent } from './spark-primitive-list-editor.component';
import { ReferenceQueryTreeSelectProvider, referenceTreeNode } from './reference-query-tree-select-provider';
import { resolveReferenceTarget } from './reference-target';
import { SparkPoNewModalService } from './spark-po-new-modal.service';
import { RefreshCoordinator, RefreshDispatch, effectiveTrigger, refreshDispatch } from './refresh-coordinator';
import { SPARK_CLIENT_ACTIONS_SCOPE } from './client-actions-scope';

/**
 * A refresh a form embedded in another form is asking its host to issue on its behalf.
 *
 * `dispatch` carries the decision the child's own editor made from its declared `triggersRefresh`
 * — send now, send once typing pauses, or wait for blur — so the host applies exactly the semantics
 * it would have applied to an editor of its own.
 */
export interface NestedTriggerRequest {
  /** The full path the server addresses, e.g. `Gate.ProjectMode`. */
  path: string;
  dispatch: RefreshDispatch;
}

/**
 * Answers a form's refresh in the browser (#753, G2): the object as the user has it on screen, and the attribute whose
 * change asked. The answer is the reshaped object, applied as a server's refresh answer is.
 */
export type SparkRefreshHandler = (object: PersistentObject, triggeredBy: string) => Promise<PersistentObject>;

/** How `spark-po-form` lays its attributes out: `default` for a page, `compact` for a pane or a dialog (#753, G6). */
export type SparkPoFormLayout = 'default' | 'compact';

@Component({
  selector: 'spark-po-form',
  imports: [CommonModule, NgTemplateOutlet, NgComponentOutlet, FormsModule, CdkDropList, CdkDrag, CdkDragHandle, CdkDragPreview, BsCardComponent, BsCardHeaderComponent, BsFormComponent, BsFormControlDirective, BsGridComponent, BsGridRowDirective, BsGridColumnDirective, BsColFormLabelDirective, BsButtonTypeDirective, BsInputGroupComponent, BsSelectComponent, BsSelectOption, BsTreeSelectComponent, BsTreeSelectFooterDirective, BsModalComponent, BsModalHeaderDirective, BsModalFooterDirective, BsTableComponent, BsCheckboxComponent, BsSpinnerComponent, BsTabControlComponent, BsTabPageComponent, BsTabPageHeaderDirective, SparkIconComponent, SparkPoFormComponent, SparkReferencePickerComponent, SparkLookupPickerComponent, SparkPrimitiveListEditorComponent, TranslateKeyPipe, ResolveTranslationPipe, InputTypePipe, LookupDisplayTypePipe, LookupOptionsPipe, AsDetailDisplayValuePipe, AsDetailTypePipe, AsDetailColumnsPipe, AsDetailRowRendererPipe, AsDetailCellValuePipe, CanCreateDetailRowPipe, CanDeleteDetailRowPipe, CanEditDetailRowPipe, InlineRefOptionsPipe, ErrorForAttributePipe, SparkAttributeDescriptionComponent],
  templateUrl: './spark-po-form.component.html',
  styleUrl: './spark-po-form.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    // A #fragment link's scroller asks for a section before it scrolls to it (#721): open the tab that holds it.
    '(spark-reveal)': 'reveal($event)',
  },
})
export class SparkPoFormComponent {
  private readonly sparkService = inject(SparkService);
  private readonly translations = inject(SparkLanguageService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly rendererRegistry = inject(SPARK_ATTRIBUTE_RENDERERS);
  private readonly tabControl = viewChild(BsTabControlComponent);

  entityType = input<EntityType | null>(null);
  formData = model<Record<string, any>>({});
  validationErrors = input<ValidationError[]>([]);
  showButtons = input(false);
  isSaving = input(false);
  parentId = input<string | undefined>(undefined);
  parentType = input<string | undefined>(undefined);
  /**
   * The parent a Reference attribute's option query runs under, when it differs from
   * `parentId`/`parentType`. Those two also name the object that owns an AsDetail row for the row
   * round-trips (`parentTypeForWire`), so they cannot carry a create page's sub-query parent: a New
   * opened from an Account's card must offer that account's repositories, while its detail rows still
   * belong to the type being created. Unset, the option queries use `parentId`/`parentType` as before.
   */
  referenceParentId = input<string | undefined>(undefined);
  referenceParentType = input<string | undefined>(undefined);

  protected readonly optionQueryParent = computed(() => this.referenceParentId() && this.referenceParentType()
    ? { parentId: this.referenceParentId(), parentType: this.referenceParentType() }
    : { parentId: this.parentId(), parentType: this.parentType() });

  save = output<void>();
  cancel = output<void>();

  /**
   * The type id to refresh against. Absent means refresh is unavailable — the form still renders and
   * edits normally, so a host that has not opted in loses nothing.
   */
  objectTypeId = input<string | undefined>(undefined);
  /** The id of the object being edited; absent for a create. */
  objectId = input<string | undefined>(undefined);
  /**
   * Answers the form's refreshes in place of `POST /spark/po/refresh` (#753, G2): an object that lives in the browser
   * (a JSON-only virtual type) is reshaped by its client actions, never by the server. Handed the object as it is on
   * screen and the attribute that asked; its answer is applied exactly as the server's would be. Set, it enables
   * refresh without an `objectTypeId`.
   */
  refreshHandler = input<SparkRefreshHandler | null>(null);
  /**
   * Draws a read-only attribute disabled instead of leaving it out (#753, G4). Off by default: the edit and create
   * pages build their save from the editable attributes alone, and showing a field they never send would mislead.
   */
  showReadOnly = input(false);
  /**
   * `compact`: groups as headed sections instead of cards, no tab strip for a single tab, and tighter rows (#753, G6),
   * for a form in a side pane or a dialog. The default is the page layout.
   */
  layout = input<SparkPoFormLayout>('default');
  protected readonly compact = computed(() => this.layout() === 'compact');
  /**
   * An attribute's value was committed (#753, D12): a discrete editor (checkbox, select, picker, renderer) changed it,
   * or a text field's change ended (Enter, or leaving it). A host that saves per field listens to this; it says nothing
   * about whether the value differs from the one loaded.
   */
  committed = output<string>();
  /**
   * Set on the form inside an AsDetail modal (#700 M10): the document the row lives in and the AsDetail attribute. A file
   * attribute of the row uploads against that document as `prefix.field`, since the row has no id of its own.
   */
  fileOwner = input<SparkFileOwner | null>(null);
  /**
   * The object as read from the server; absent for a create. `formData` keeps only a reference's id,
   * so this is where the form finds the server-resolved label of the value each Reference was loaded
   * with. The pickers show that label until the user picks another value (D10): the option rows are
   * only the query's first page and cannot label a stored value outside it.
   */
  loadedObject = input<PersistentObject | null | undefined>(undefined);

  /** Per Reference attribute, the id(s) it was loaded with and their server labels. */
  protected readonly loadedReferences = computed<LoadedReferences>(() => loadedReferencesOf(this.loadedObject()));

  /**
   * The object this form's object is edited inside, for a form that is not nested in another
   * `spark-po-form` (an **Add new** popup's form: the owner the popup was opened from, with its chain).
   * A form inside another form's row modal finds its owner itself (reference add-new PRD D12).
   */
  ownerParent = input<PersistentObject | null | undefined>(undefined);
  /** The form whose row modal this form is in, if any. */
  private readonly outerForm = inject(SparkPoFormComponent, { optional: true, skipSelf: true });
  private readonly newModal = inject(SparkPoNewModalService);
  /** Set inside `spark-client-object-form`: the client actions an Add new on a virtual type runs (#753, G7). */
  private readonly clientScope = inject(SPARK_CLIENT_ACTIONS_SCOPE, { optional: true });

  /**
   * Whether the tabs and group cards carry their section ids (#721, Dec4): on a page, not inside a `<bs-modal>` (an
   * AsDetail row's form, an **Add new** popup). Ids are document-wide, so a modal's copy of a section would make a
   * `#fragment` link reach either one.
   */
  protected readonly sectionIds = !inject(BsModalComponent, { optional: true }) && !this.outerForm;

  /**
   * This form's object as it is now, with its `parent` chain: the owner an **Add new** sends (D12).
   * A stored object goes with its id, so the server re-reads it; a row or an unsaved object goes with
   * its values and no id. AsDetail values are left out: they are the form's own nested shape, not the
   * wire's, and a picker's hook has no use for them.
   */
  ownerChain(): PersistentObject {
    const et = this.entityType();
    const values = this.formData();
    return {
      id: this.triggerPathPrefix() ? '' : (this.objectId() ?? ''),
      name: et?.name ?? '',
      objectTypeId: et?.id ?? this.objectTypeId() ?? '',
      attributes: (et?.attributes ?? [])
        .filter(a => a.dataType !== 'AsDetail')
        .map(a => ({ name: a.name, value: values[a.name] ?? null, isValueChanged: true }) as PersistentObject['attributes'][number]),
      parent: this.outerForm?.ownerChain() ?? this.ownerParent() ?? null,
    };
  }

  /**
   * Opens the Add new popup for a Reference attribute and resolves with the created row, labelled by
   * its breadcrumb, or null when cancelled (D16). The term is what the picker's box held at the click (D17).
   */
  async addNewReference(attr: EntityAttributeDefinition, searchTerm: string): Promise<QueryResultItem | null> {
    const owner = this.entityType();
    if (!owner) return null;
    const target = await resolveReferenceTarget(this.sparkService, attr.query, attr.referenceType);
    if (!target) return null;

    // A JSON-only virtual type is created by its client actions (#753, G7), never by /po/new and /po/create.
    const clientActions = !target.clrType ? this.clientScope?.actionsFor(target.name) ?? null : null;
    const created = await this.newModal.open({
      target,
      ownerType: owner.id,
      referenceAttribute: attr.name,
      parent: this.ownerChain(),
      searchTerm: searchTerm || undefined,
      clientActions,
      context: clientActions ? this.clientScope?.context() : undefined,
    });
    return created ? { id: created.id, breadcrumb: created.breadcrumb || created.id, values: [] } : null;
  }

  /** The single picker's [+] callback per attribute, stable so the picker's input does not churn. */
  private readonly addNewCallbacks = new Map<string, (term: string) => Promise<QueryResultItem | null>>();
  addNewFor(attr: EntityAttributeDefinition): ((term: string) => Promise<QueryResultItem | null>) | null {
    if (!attr.canAddNewReference) return null;
    let callback = this.addNewCallbacks.get(attr.name);
    if (!callback) {
      callback = term => this.addNewReference(this.currentAttribute(attr.name) ?? attr, term);
      this.addNewCallbacks.set(attr.name, callback);
    }
    return callback;
  }

  /**
   * An array Reference's [+] in the tree-select footer: the panel closes, the popup opens with the
   * typed term, and the created row is appended (R6) with its breadcrumb as the chip's label.
   */
  async addNewTreeReference(attr: EntityAttributeDefinition, treeSelect: BsTreeSelectComponent): Promise<void> {
    const term = (this.treeSearchTerms.get(attr.name) ?? '').trim();
    treeSelect.close();
    const item = await this.addNewReference(attr, term);
    const node = item ? referenceTreeNode(item) : null;
    if (!node) return;
    const current = this.referenceTreeValues()[attr.name] ?? [];
    if (current.some(n => n.id === node.id)) return;
    this.onReferenceTreeChange(attr, [...current, node]);
  }

  /**
   * What each array Reference's textbox holds now. The tree-select keeps its query to itself and
   * `searchStart` runs behind its debounce, so the textbox's own `input` events (they bubble to the
   * host) are recorded, and `searchStart` catches a query the component reset itself (D17).
   */
  private readonly treeSearchTerms = new Map<string, string>();
  noteTreeSearch(attr: EntityAttributeDefinition, event: Event | string): void {
    const value = typeof event === 'string' ? event : (event.target as HTMLInputElement | null)?.value;
    if (typeof value === 'string') this.treeSearchTerms.set(attr.name, value);
  }

  /** The attribute as drawn now (with the overlay), by name. */
  private currentAttribute(name: string): EntityAttributeDefinition | undefined {
    return this.editableAttributes().find(a => a.name === name);
  }

  /**
   * Per AsDetail collection, its rows' loaded references by row key, kept beside the rows so the save
   * payload stays as it is (see `LoadedRowReferences`). Feeds the inline cells and in-row pickers.
   */
  protected readonly loadedRowReferences = computed<Record<string, LoadedRowReferences>>(() => {
    const po = this.loadedObject();
    const result: Record<string, LoadedRowReferences> = {};
    for (const attr of po?.attributes ?? []) {
      if (attr.dataType === 'AsDetail' && attr.isArray) result[attr.name] = loadedRowReferencesOf(po, attr.name);
    }
    return result;
  });

  /** The loaded reference of an inline row's picker, matched by row key; undefined for a new or keyless row. */
  loadedRowReferenceOf(attr: EntityAttributeDefinition, row: Record<string, any>, col: EntityAttributeDefinition): LoadedReference | undefined {
    return loadedRowReference(row, col.name, this.loadedRowReferences()[attr.name]);
  }

  /**
   * The options of an inline row's reference `<select>`. A select can only show a value it has an
   * option for, so a loaded value outside the options page (one page of the query) would render as
   * "nothing selected". The row's loaded value is offered first, labelled by the server (D10), and
   * stays offered after an edit so the user can pick it back. A new or keyless row has no loaded
   * value, so its select lists the options alone, as before.
   */
  inlineRefSelectOptions(attr: EntityAttributeDefinition, row: Record<string, any>, col: EntityAttributeDefinition): QueryResultItem[] {
    const options = this.asDetailReferenceOptions()[attr.name]?.[col.name] ?? [];
    const loaded = this.loadedRowReferenceOf(attr, row, col);
    const id = loaded?.value;
    if (typeof id !== 'string' || id === '' || options.some(o => o.id === id)) return options;
    const label = loadedReferenceLabel(id, loaded);
    return label ? [{ id, breadcrumb: label, values: [] }, ...options] : options;
  }

  /**
   * Set when this form renders a single embedded AsDetail object inside a host form: the name of
   * the attribute holding it, e.g. `"Gate"`. Presence of a prefix switches the form from issuing
   * its own refreshes to reporting them upward, because an embedded object is not something the
   * server can be asked about on its own — the request must describe, and be authorized against,
   * the object that owns it.
   */
  triggerPathPrefix = input<string | null>(null);

  /** Raised instead of self-issuing when {@link triggerPathPrefix} is set. */
  nestedTriggerRequested = output<NestedTriggerRequest>();
  /** Blur counterpart, flushing a trigger the host only marked pending. */
  nestedTriggerBlurred = output<string>();

  /**
   * A Reference picker of this form picked a row: the attribute and the row. An embedded form's host
   * keeps the row beside its own AsDetail options, so the host's table labels the picked value too.
   */
  referencePicked = output<{ attribute: string; item: QueryResultItem }>();

  /**
   * What the last refresh changed about each attribute's presentation, keyed by attribute name.
   *
   * Deliberately NOT folded back into `entityType`. All option loading hangs off one effect keyed on
   * `entityType` identity and `SparkService` caches nothing, so re-setting it would re-issue every
   * reference query and lookup fetch on every refresh; mutating it in place would not re-render at
   * all.
   *
   * ⚠️ A `model`, not a plain signal, because the page that owns the save has to see it. This form
   * renders from the overlaid attribute list; `spark-po-edit` and `spark-po-create` build the
   * payload from their own copy of the same filter. While the overlay stopped here, those two
   * filtered on the attribute's state *as loaded* — so an attribute a refresh hook revealed was
   * rendered, filled in by the user, and then silently left out of the save. When the same hook also
   * made it required (the ordinary case — a field appears *because* it is now needed) the server
   * refused the save for the very field the user had just filled, and the form became a dead end
   * with no way forward from inside it.
   */
  refreshOverlay = model<RefreshOverlay>({});
  isRefreshing = signal(false);

  colors = Color;
  referenceOptions = signal<Record<string, QueryResultItem[]>>({});

  // Multi-reference (Reference && isArray) editor state. The <bs-tree-select> data port per
  // attribute pages and searches the reference query on the server (a refresh hook's replacement
  // list stays in memory), and a node lookup resolves selected ids back to chip labels.
  referenceProviders = signal<Record<string, TreeSelectProvider>>({});
  /**
   * Reference attributes whose option list a refresh hook replaced. Their list is the whole candidate
   * set the hook allows, so their pickers search and page it in memory instead of the query.
   */
  private readonly hookReplacedReferences = signal<ReadonlySet<string>>(new Set());
  referenceNodes = signal<Record<string, Record<string, TreeNode>>>({});
  asDetailTypes = signal<Record<string, EntityType>>({});
  lookupReferenceOptions = signal<Record<string, LookupReference>>({});

  // Modal state for AsDetail object editing
  editingAsDetailAttr = signal<EntityAttributeDefinition | null>(null);
  asDetailFormData = signal<Record<string, any>>({});
  /**
   * The embedded object the modal edits, as loaded, so its own Reference pickers show their server
   * labels too (D10). A collection row is matched by its row key, never by position (rows are added,
   * removed and reordered while the form is open). A new row's key is not among the loaded ones, and a
   * row type without a value key has no key at all; both get null, so their pickers use the options.
   */
  protected readonly editingAsDetailLoadedObject = computed<PersistentObject | null>(() => {
    const attr = this.editingAsDetailAttr();
    if (!attr) return null;
    const loaded = this.loadedObject()?.attributes.find(a => a.name === attr.name);
    if (!attr.isArray) return loaded?.object ?? null;
    const key = this.asDetailFormData()[AS_DETAIL_ROW_KEY];
    if (typeof key !== 'string' || key === '') return null;
    return loaded?.objects?.find(row => row.id === key) ?? null;
  });
  showAsDetailModal = signal(false);
  editingArrayIndex = signal<number | null>(null);

  // Permissions for array AsDetail entity types
  asDetailPermissions = signal<Record<string, EntityPermissions>>({});

  /**
   * What the server said when it refused to construct or release a row.
   *
   * A local signal rather than the `validationErrors` input, because this is the one class of error
   * the form raises on its own behalf: `validationErrors` is owned by the host (po-edit / po-create)
   * and arrives from a save. Cleared at the start of each lifecycle call, so a stale refusal never
   * outlives the click that caused it.
   *
   * Keyed by attribute name so a message renders against the grid it came from. A single global
   * alert would have been less code and worse: a form with two detail grids would show one grid's
   * refusal above the other, and the user's next click is on the grid, not the top of the page.
   */
  rowLifecycleErrors = signal<Record<string, ValidationError[]>>({});

  /** The refusal to render under `attrName`'s grid, if any. */
  rowLifecycleErrorsFor(attrName: string): ValidationError[] {
    return this.rowLifecycleErrors()[attrName] ?? [];
  }

  // Reference options for columns within array AsDetail types (keyed by parent attr name, then column name)
  asDetailReferenceOptions = signal<Record<string, Record<string, QueryResultItem[]>>>({});
  /** The reference query's `totalItems` per AsDetail column, keyed like {@link asDetailReferenceOptions}. */
  asDetailReferenceTotals = signal<Record<string, Record<string, number>>>({});

  /**
   * Whether an inline row's Reference column renders the server-paged picker rather than a `<select>`:
   * the model asks for the modal, or the query has more rows than the options loaded. A `<select>` can
   * only list the loaded rows (the query's first page, 50 by default), so a candidate past that page
   * could not be chosen at all; the picker pages and searches the query on the server. The total comes
   * from the same request that loaded the options. Rows picked later join the options, and once they
   * hold every row the select lists the whole set again.
   */
  inlineRefUsesPicker(attr: EntityAttributeDefinition, col: EntityAttributeDefinition): boolean {
    if (col.referenceDisplayType === EReferenceDisplayType.Modal) return true;
    const total = this.asDetailReferenceTotals()[attr.name]?.[col.name] ?? 0;
    return total > (this.asDetailReferenceOptions()[attr.name]?.[col.name]?.length ?? 0);
  }

  // Reference/Lookup picking is owned by the standalone spark-reference-picker /
  // spark-lookup-picker components (per-instance modal state); the form just feeds them
  // options and writes the emitted value back into formData / the row.
  ELookupDisplayType = ELookupDisplayType;

  /** Whether an attribute takes the whole row, under its label (`columnSpan` 3 or more). */
  protected readonly takesWholeRow = takesWholeRow;
  EReferenceDisplayType = EReferenceDisplayType;

  /**
   * Every attribute this form could ever need option data for — including ones the model hides,
   * because a refresh may reveal them.
   *
   * Read by the option-loading effect, and deliberately independent of `refreshOverlay`: the loaders
   * read this synchronously, so an overlay dependency here would make every refresh re-issue every
   * reference query and lookup fetch. That is the whole reason the overlay is a separate signal.
   */
  optionSourceAttributes = computed(() => {
    // `showedOn: None` too (#264): the model draws it nowhere, and an action shows it per object — on load,
    // new or refresh. Only a query-only attribute can never appear on a form.
    return this.entityType()?.attributes
      .filter(a => hasShowedOnFlag(a.showedOn, ShowedOn.PersistentObject) || !hasShowedOnFlag(a.showedOn, ShowedOn.Query))
      .sort((a, b) => a.order - b.order) || [];
  });

  /**
   * The attributes the form draws, with the overlay applied. A read-only one is left out unless `showReadOnly` asks
   * for it drawn disabled (G4).
   */
  editableAttributes = computed(() => {
    const overlay = this.refreshOverlay();
    const showReadOnly = this.showReadOnly();
    return this.entityType()?.attributes
      .map(a => applyOverlay(a, overlay[a.name]))
      .filter(a => (showReadOnly || !a.isReadOnly) && hasShowedOnFlag(a.showedOn, ShowedOn.PersistentObject))
      .sort((a, b) => a.order - b.order) || [];
  });

  private static readonly DEFAULT_TAB: AttributeTab = { id: '__default__', name: 'Algemeen', label: { nl: 'Algemeen', en: 'General', fr: 'Général' }, order: 0 };

  ungroupedAttributes = computed(() => {
    const attrs = this.editableAttributes();
    const groupIds = new Set((this.entityType()?.groups || []).map(g => g.id));
    return attrs.filter(a => !a.group || !groupIds.has(a.group));
  });

  resolvedTabs = computed((): AttributeTab[] => {
    const et = this.entityType();
    const definedTabs = et?.tabs?.length ? [...et.tabs].sort((a, b) => a.order - b.order) : [];
    const hasUngroupedAttrs = this.ungroupedAttributes().length > 0;
    const hasUntabbedGroups = (et?.groups || []).some(g => !g.tab);

    if (hasUngroupedAttrs || hasUntabbedGroups || definedTabs.length === 0) {
      return [SparkPoFormComponent.DEFAULT_TAB, ...definedTabs];
    }
    return definedTabs;
  });

  groupsForTab(tab: AttributeTab): AttributeGroup[] {
    const groups = this.entityType()?.groups || [];
    if (tab.id === '__default__') {
      return groups.filter(g => !g.tab).sort((a, b) => a.order - b.order);
    }
    return groups.filter(g => g.tab === tab.id).sort((a, b) => a.order - b.order);
  }

  attrsForGroup(group: AttributeGroup): EntityAttributeDefinition[] {
    return this.editableAttributes().filter(a => a.group === group.id);
  }

  /** Opens the tab holding the section a `spark-reveal` event came from (#721, Part E step 3). */
  protected reveal(event: Event): void {
    const tab = sparkRevealedTab(event, this.host.nativeElement);
    if (tab && this.resolvedTabs().some(t => t.id === tab))
      this.tabControl()?.activeTab.set(tab);
  }

  constructor() {
    // A `ValueChanged` debounce still waiting when the form goes must not fire against a dead form.
    inject(DestroyRef).onDestroy(() => this.refreshCoordinator.dispose());

    effect(() => {
      const et = this.entityType();
      const _parent = this.optionQueryParent();
      if (et) {
        this.loadReferenceOptions();
        this.loadAsDetailTypes();
        this.loadLookupReferenceOptions();
      }
    });

    // Options an action set on load or new reach the editors as a refresh's do (#753, G2): an overlay a host seeds
    // from a loaded object carries them too, and nothing else would read them. Applying a refresh's twice is harmless.
    effect(() => {
      const overlay = this.refreshOverlay();
      untracked(() => this.applyOptions(overlayOptions(overlay)));
    });
  }

  private toRecord<T>(entries: [string, T][]): Record<string, T> {
    const result: Record<string, T> = {};
    for (const [key, value] of entries) {
      result[key] = value;
    }
    return result;
  }

  async loadReferenceOptions(): Promise<void> {
    const supplied = this.suppliedOptionNames();
    const refAttrs = this.optionSourceAttributes().filter(a => a.dataType === 'Reference' && a.query && !supplied.has(a.name));
    if (refAttrs.length === 0) return;

    const entries = await Promise.all(
      refAttrs.filter(a => a.query).map(async attr => {
        const result = await this.sparkService.executeQueryByName(attr.query!, this.optionQueryParent());
        return [attr.name, result.items] as [string, QueryResultItem[]];
      })
    );
    const optionsByAttr = this.toRecord(entries);
    this.referenceOptions.set(optionsByAttr);
    this.hookReplacedReferences.set(new Set());

    // For multi-reference attributes (Reference && isArray): a <bs-tree-select> provider over the
    // query itself, so "load more" and search reach every row and not just this first page (the
    // in-memory provider it replaced stopped at the 50 rows loaded here), and a by-id node map of
    // this page for the chips of the current selection.
    const providers: Record<string, TreeSelectProvider> = {};
    const nodesByAttr: Record<string, Record<string, TreeNode>> = {};
    for (const attr of refAttrs) {
      if (!attr.isArray) continue;
      const nodes = (optionsByAttr[attr.name] || [])
        .map(referenceTreeNode)
        .filter((n): n is TreeNode => n !== null);
      const query = attr.query!;
      providers[attr.name] = new ReferenceQueryTreeSelectProvider(page =>
        this.sparkService.executeQueryByName(query, { ...this.optionQueryParent(), ...page }));
      nodesByAttr[attr.name] = this.toRecord(nodes.map(n => [n.id, n] as [string, TreeNode]));
    }
    this.referenceProviders.set(providers);
    this.referenceNodes.set(nodesByAttr);
    this.reapplySuppliedOptions();
  }

  /**
   * Stable TreeNode[] value per multi-reference attribute, derived from the id array
   * in formData and the resolved node map. Recomputes only when formData or the node
   * map changes, so binding it into <bs-tree-select> doesn't churn on every CD pass.
   * A chip whose id the object was loaded with shows the server's label (`breadcrumbs[id]`), as the
   * single picker does (D10): the node map holds only the query's first page. A picked id shows its
   * node's label, and an id with neither falls back to the id itself.
   */
  referenceTreeValues = computed<Record<string, TreeNode[]>>(() => {
    const fd = this.formData();
    const nodesByAttr = this.referenceNodes();
    const loaded = this.loadedReferences();
    const result: Record<string, TreeNode[]> = {};
    for (const attr of this.editableAttributes()) {
      if (attr.dataType !== 'Reference' || !attr.isArray) continue;
      const ids: string[] = Array.isArray(fd[attr.name]) ? fd[attr.name] : [];
      const nodeMap = nodesByAttr[attr.name] || {};
      result[attr.name] = ids.map(id => {
        const server = loadedReferenceLabel(id, loaded[attr.name]);
        const node = nodeMap[id];
        // The provider's own node where it answers, so the selection matches the provider's options.
        if (node && (!server || node.label === server)) return node;
        return { id, label: server ?? id };
      });
    }
    return result;
  });

  getReferenceProvider(attr: EntityAttributeDefinition): TreeSelectProvider | undefined {
    return this.referenceProviders()[attr.name];
  }

  onReferenceTreeChange(attr: EntityAttributeDefinition, value: TreeNode | TreeNode[] | null): void {
    const nodes = Array.isArray(value) ? value : value ? [value] : [];
    // A node picked from a later server page is not in the first page's node map: keep it, so its
    // chip keeps its label.
    const known = this.referenceNodes()[attr.name] ?? {};
    const added = nodes.filter(n => !known[n.id]);
    if (added.length > 0) {
      this.referenceNodes.update(prev => ({
        ...prev,
        [attr.name]: { ...(prev[attr.name] ?? {}), ...this.toRecord(added.map(n => [n.id, n] as [string, TreeNode])) },
      }));
    }
    const data = { ...this.formData() };
    data[attr.name] = nodes.map(n => n.id);
    this.formData.set(data);
    // A picked value is a discrete change: triggersRefresh fires now, as for a checkbox or a select.
    this.noteChange(attr);
    this.commit(attr);
  }

  async loadAsDetailTypes(): Promise<void> {
    const asDetailAttrs = this.optionSourceAttributes().filter(a => a.dataType === 'AsDetail' && a.asDetailType);
    if (asDetailAttrs.length === 0) return;

    const types = await this.sparkService.getEntityTypes();
    const newAsDetailTypes: Record<string, EntityType> = {};

    // The catalogue is Query-gated, and a row type edited through its parent usually has no rights
    // of its own — so it is normally absent from `types`, and resolving from there alone left
    // `asDetailTypes` empty. `asDetailColumns` then returned [] and the table rendered with no
    // columns at all. The server now ships the row definitions alongside the parent, gated on the
    // parent's right; the catalogue stays the first source so nothing changes for a type that is
    // in it (#385).
    const embedded = this.entityType()?.detailTypes ?? [];

    for (const attr of asDetailAttrs) {
      const asDetailType =
        types.find(t => t.clrType === attr.asDetailType)
        ?? embedded.find(t => t.clrType === attr.asDetailType);
      if (asDetailType) {
        newAsDetailTypes[attr.name] = asDetailType;

        if (attr.isArray) {
          // Ask by CLR type when the row type carries no alias — the embedded copy has its alias
          // pruned, and `getPermissions` accepts either.
          const perms = await this.sparkService.getPermissions(asDetailType.id);
          this.asDetailPermissions.update(prev => ({ ...prev, [attr.name]: perms }));

          const refCols = asDetailType.attributes.filter(a => a.dataType === 'Reference' && a.query);
          if (refCols.length > 0) {
            const refEntries = await Promise.all(
              refCols.filter(c => c.query).map(async col => {
                const result = await this.sparkService.executeQueryByName(col.query!, this.optionQueryParent());
                return [col.name, result] as const;
              })
            );
            this.asDetailReferenceOptions.update(prev => ({ ...prev, [attr.name]: this.toRecord(refEntries.map(([name, r]) => [name, r.items])) }));
            this.asDetailReferenceTotals.update(prev => ({ ...prev, [attr.name]: this.toRecord(refEntries.map(([name, r]) => [name, r.totalItems ?? 0])) }));
          }

          // Inline editing of LookupReference child columns needs their options loaded
          // (keyed by lookup name in the shared lookupReferenceOptions, deduped).
          const lookupCols = asDetailType.attributes.filter(a => a.lookupReferenceType);
          for (const col of lookupCols) {
            const lookupName = col.lookupReferenceType!;
            if (!this.lookupReferenceOptions()[lookupName]) {
              const ref = await this.sparkService.getLookupReference(lookupName);
              this.lookupReferenceOptions.update(prev => ({ ...prev, [lookupName]: ref }));
            }
          }
        }
      }
    }
    this.asDetailTypes.set(newAsDetailTypes);
  }

  async loadLookupReferenceOptions(): Promise<void> {
    const supplied = this.suppliedOptionNames();
    const lookupAttrs = this.optionSourceAttributes().filter(a => a.lookupReferenceType && !supplied.has(a.name));
    if (lookupAttrs.length === 0) return;

    const lookupNames = [...new Set(lookupAttrs.map(a => a.lookupReferenceType!))];
    const entries = await Promise.all(
      lookupNames.map(async name => {
        const ref = await this.sparkService.getLookupReference(name);
        return [name, ref] as [string, LookupReference];
      })
    );
    this.lookupReferenceOptions.set(this.toRecord(entries));
    this.reapplySuppliedOptions();
  }

  getLookupOptions(attr: EntityAttributeDefinition): LookupReferenceValue[] {
    const lookupRef = attr.lookupReferenceType ? this.lookupReferenceOptions()[attr.lookupReferenceType] : null;
    return lookupRef?.values.filter(v => v.isActive) || [];
  }

  // Write the value emitted by a top-level spark-reference-picker / spark-lookup-picker
  // back into formData (the same write the old in-form modal selectors performed).
  onReferenceValueChange(attr: EntityAttributeDefinition, id: string | null): void {
    const data = { ...this.formData() };
    data[attr.name] = id;
    this.formData.set(data);
    this.noteChange(attr);
    this.commit(attr);
  }

  /**
   * A discrete editor's change, or a text field's change ending (#753, D12): the value stands now. Emitted for the
   * host, which decides whether it differs from the one loaded.
   */
  commit(attr: EntityAttributeDefinition): void {
    this.committed.emit(attr.name);
  }

  /** Enter in a text field commits it without leaving it, as leaving it would. */
  commitOnEnter(attr: EntityAttributeDefinition, event: Event): void {
    if ((event as KeyboardEvent).isComposing) return;
    this.commit(attr);
  }

  /**
   * The query a Reference picker pages and searches on the server, or null when a refresh hook
   * replaced the attribute's options: the hook's list is then the whole set, searched in memory.
   */
  referencePickerQuery(attr: EntityAttributeDefinition): string | null {
    return this.hookReplacedReferences().has(attr.name) ? null : attr.query ?? null;
  }

  /**
   * Keeps a picked row beside the attribute's options. The picker pages the query on the server, so
   * the row may come from past the first page this form loaded; without it the value would be
   * labelled by its id wherever the options label it (the conflict dialog's labels, for one).
   */
  rememberPickedReference(attr: EntityAttributeDefinition, item: QueryResultItem): void {
    this.referenceOptions.update(prev => withOption(prev, attr.name, item));
    this.referencePicked.emit({ attribute: attr.name, item });
  }

  /**
   * The AsDetail counterpart of {@link rememberPickedReference}: a row picked in an inline cell, or in
   * the row modal's embedded form, joins that column's options, which label the table's cells.
   */
  rememberPickedRowReference(attrName: string, column: string, item: QueryResultItem): void {
    this.asDetailReferenceOptions.update(prev => ({ ...prev, [attrName]: withOption(prev[attrName] ?? {}, column, item) }));
  }

  onLookupValueChange(attr: EntityAttributeDefinition, key: string | null): void {
    const data = { ...this.formData() };
    data[attr.name] = key;
    this.formData.set(data);
    this.noteChange(attr);
    this.commit(attr);
  }

  getEditRendererComponent(attr: EntityAttributeDefinition): Type<any> | null {
    return resolveAttributeRenderer(this.rendererRegistry, attr, 'editComponent')?.editComponent ?? null;
  }

  /**
   * A stored-file attribute (#700) with no renderer for it: `withFileAttributes()` is missing. The form shows a notice,
   * never the default text input, which would hold the file's JSON.
   */
  isUnrenderedFileAttribute(attr: EntityAttributeDefinition): boolean {
    return !!attr.storesFile && isFileDataType(attr.dataType) && !this.getEditRendererComponent(attr);
  }

  getEditRendererInputs(component: Type<any>, attr: EntityAttributeDefinition): Record<string, any> {
    const owner = this.fileOwner();
    return withDeclaredInputs(component, {
      value: this.formData()[attr.name],
      attribute: attr,
      options: attr.rendererOptions,
      objectTypeId: owner ? owner.objectTypeId : this.entityType()?.id,
      objectId: owner ? owner.objectId : this.objectId(),
      attributePath: owner ? `${owner.prefix}.${attr.name}` : undefined,
      // A renderer is a discrete editor (#753, G2): each value it hands back triggers the attribute's refresh and is
      // committed. One that would hand back every intermediate value (a colour wheel being dragged) hands back the
      // final one only, if its form saves per field.
      valueChange: (newValue: any) => {
        const data = { ...this.formData() };
        data[attr.name] = newValue;
        this.formData.set(data);
        this.noteChange(attr, true);
        this.commit(attr);
      },
    });
  }

  /** Column renderer for a cell of an AsDetail sub-table (so embedded rows honor `col.renderer` too). */
  getAsDetailCellRendererComponent(col: EntityAttributeDefinition): Type<any> | null {
    return resolveAttributeRenderer(this.rendererRegistry, col, 'columnComponent')?.columnComponent ?? null;
  }

  /** Inputs of an AsDetail row renderer (`rowComponent`): the row and the object being edited. */
  getRowRendererInputs(renderer: SparkResolvedRowRenderer, row: Record<string, any>): Record<string, any> {
    return rowRendererInputs(renderer, row, this.objectId());
  }

  getAsDetailCellRendererInputs(component: Type<any>, row: Record<string, any>, col: EntityAttributeDefinition): Record<string, any> {
    return withDeclaredInputs(component, {
      value: row[col.name],
      // The contract's name (SparkAttributeColumnRenderer), as a query grid and the detail page pass it.
      column: col,
      attribute: col,
      options: col.rendererOptions,
      item: row,
    });
  }

  /** Edit-renderer for an inline AsDetail cell (so inline editing honors `col.renderer`, not just display). */
  getAsDetailCellEditRenderer(col: EntityAttributeDefinition): Type<any> | null {
    return resolveAttributeRenderer(this.rendererRegistry, col, 'editComponent')?.editComponent ?? null;
  }

  getAsDetailCellEditRendererInputs(component: Type<any>, row: Record<string, any>, col: EntityAttributeDefinition, attr?: EntityAttributeDefinition): Record<string, any> {
    const owner = attr ? this.asDetailFileOwner(attr) : null;
    return withDeclaredInputs(component, {
      value: row[col.name],
      attribute: col,
      options: col.rendererOptions,
      item: row,
      objectTypeId: owner?.objectTypeId,
      objectId: owner?.objectId,
      attributePath: owner ? `${owner.prefix}.${col.name}` : undefined,
      valueChange: (newValue: any) => {
        row[col.name] = newValue;
        this.onFieldChange();
      },
    });
  }

  /**
   * The document a row of `attr` uploads its files against (#700 M10): this form's object, or, inside an AsDetail modal,
   * the owner it was given. Memoized per attribute, so the modal's `[fileOwner]` input keeps its identity.
   */
  asDetailFileOwner(attr: EntityAttributeDefinition): SparkFileOwner | null {
    const outer = this.fileOwner();
    const objectTypeId = outer ? outer.objectTypeId : this.entityType()?.id;
    if (!objectTypeId) return null;
    const owner: SparkFileOwner = {
      objectTypeId,
      objectId: outer ? outer.objectId : this.objectId(),
      prefix: outer ? `${outer.prefix}.${attr.name}` : attr.name,
    };
    const cached = this.fileOwners.get(attr.name);
    if (cached && cached.objectTypeId === owner.objectTypeId && cached.objectId === owner.objectId && cached.prefix === owner.prefix)
      return cached;
    this.fileOwners.set(attr.name, owner);
    return owner;
  }

  private readonly fileOwners = new Map<string, SparkFileOwner>();

  /**
   * Rules evaluated in the browser, against the *effective* metadata — so a rule a refresh hook
   * imposed is visible before the round-trip rather than only after the server rejects the save.
   */
  clientRuleFailures = computed<RuleFailure[]>(() => {
    const values = this.formData();
    // Not a read-only attribute shown disabled (G4): the user cannot act on it. Nor one of a bulk edit still
    // "varying" (G5): it keeps each object's own value, so its empty field asks nothing.
    return this.editableAttributes()
      .filter(attr => !attr.isReadOnly && !(attr.differsInBulkEditMode && isEmptyValue(values[attr.name])))
      .flatMap(attr => evaluateRules(attr, values[attr.name]));
  });

  hasError(attrName: string): boolean {
    return this.clientRuleFailures().some(f => f.attributeName === attrName)
      || this.validationErrors().some(e => e.attributeName === attrName);
  }

  // Per-cell validation for inline AsDetail rows. Server-emitted errors are keyed by the
  // path "{attr}[{rowIndex}].{col}"; the client surfaces them like top-level field errors.
  private inlineErrorPath(attr: EntityAttributeDefinition, rowIndex: number, col: EntityAttributeDefinition): string {
    return `${attr.name}[${rowIndex}].${col.name}`;
  }

  hasInlineError(attr: EntityAttributeDefinition, rowIndex: number, col: EntityAttributeDefinition): boolean {
    const path = this.inlineErrorPath(attr, rowIndex, col);
    return this.validationErrors().some(e => e.attributeName === path);
  }

  inlineErrorMessage(attr: EntityAttributeDefinition, rowIndex: number, col: EntityAttributeDefinition): string | null {
    const path = this.inlineErrorPath(attr, rowIndex, col);
    const error = this.validationErrors().find(e => e.attributeName === path);
    return error ? resolveTranslation(error.errorMessage) : null;
  }

  /**
   * The single funnel every scalar / boolean / inline-cell edit passes through.
   *
   * `attr` is optional because some editors have nothing useful to say about which attribute moved.
   * A caller that knows should always say so — without it no refresh can fire.
   */
  onFieldChange(attr?: EntityAttributeDefinition): void {
    this.formData.set({ ...this.formData() });
    if (attr) this.noteChange(attr);
  }

  /** A list of plain values (`List<string>`, `int[]`): edited one input per item. */
  isPrimitiveList(attr: EntityAttributeDefinition): boolean {
    return isPrimitiveArrayAttribute(attr);
  }

  /** The list editor's new array: written like any scalar edit, so its triggers and rules apply. */
  onPrimitiveListChange(attr: EntityAttributeDefinition, items: unknown[]): void {
    this.formData()[attr.name] = items;
    this.onFieldChange(attr);
  }

  /**
   * A trigger inside an AsDetail row. Addressed by the same `{attr}[{index}].{col}` path the inline
   * validation errors already use, so the server can tell which row asked without a second
   * addressing scheme being invented for it.
   */
  onInlineCellChange(attr: EntityAttributeDefinition, rowIndex: number, col: EntityAttributeDefinition): void {
    this.onFieldChange();
    const dispatch = refreshDispatch(col);
    if (!dispatch || !this.objectTypeId()) return;

    const path = this.inlineErrorPath(attr, rowIndex, col);
    this.pendingNestedTrigger = { kind: 'row', attribute: attr.name, rowIndex };

    void this.refreshCoordinator.dispatch(path, dispatch);
  }

  /**
   * Which embedded target the in-flight refresh belongs to, if any.
   *
   * ⚠️ Tagged, not a nullable `rowIndex`. The two arms write to different places — a row inside
   * `formData`, versus the modal's working copy in `asDetailFormData` — and an index that happens
   * to be absent is not the same statement as "this attribute holds one object". With a nullable
   * index, a row refresh carrying a bad index would fall silently into the object arm.
   */
  private pendingNestedTrigger:
    | { kind: 'row'; attribute: string; rowIndex: number }
    | { kind: 'object'; attribute: string }
    | null = null;

  /**
   * A trigger inside a single embedded AsDetail object, raised by the modal's recursive form.
   *
   * The child form does not issue the request itself, for two reasons that both bite. Its
   * `entityType` is the embedded type, so a payload built there describes `GateSettings` while the
   * request must describe the Repository that owns it. And nested AsDetail types carry no rights of
   * their own — the server authorizes a nested refresh on the OWNING type — so a child-issued
   * request would be asking the wrong question of security.json.
   */
  onEmbeddedTrigger(attributeName: string, event: NestedTriggerRequest): void {
    if (!this.objectTypeId()) return;

    // Set on both arms, exactly as onInlineCellChange does: the blur that later flushes a pending
    // trigger does not know which target it belongs to, so the mark is what remembers.
    this.pendingNestedTrigger = { kind: 'object', attribute: attributeName };

    void this.refreshCoordinator.dispatch(event.path, event.dispatch);
  }

  /** Blur counterpart of {@link onEmbeddedTrigger}, for the child's free-text editors. */
  onEmbeddedTriggerBlur(path: string): void {
    if (!this.objectTypeId()) return;
    void this.refreshCoordinator.blur(path);
  }

  /**
   * Applies a refresh that ran against a detail row: the row's own values, and the column metadata
   * for the grid it lives in.
   *
   * The column metadata comes from `asDetailTypes` — a different signal from `entityType` — which is
   * why a nested response cannot go through the top-level overlay.
   *
   * ⚠️ The row array is mutated in place rather than replaced. Rows are tracked by index, so handing
   * the template a new array destroys and rebuilds every row's DOM and takes focus with it, mid-edit.
   */
  private applyNestedResponse(
    nested: { kind: 'row'; attribute: string; rowIndex: number } | { kind: 'object'; attribute: string },
    response: PersistentObject,
  ): void {
    this.pendingNestedTrigger = null;

    if (nested.kind === 'row') {
      const rows = this.formData()[nested.attribute];
      const row = Array.isArray(rows) ? rows[nested.rowIndex] : undefined;
      if (row) {
        for (const attribute of response.attributes ?? []) {
          row[attribute.name] = attribute.value ?? null;
        }
        // The array identity is unchanged; this only tells the signal graph the contents moved.
        this.formData.set({ ...this.formData() });
      }
    } else {
      // ⚠️ The modal's working copy, never `formData`. `openAsDetailEditor` copies the embedded dict
      // precisely so dismissing the modal discards the edit; writing a refreshed value through to
      // the parent would make a cancelled edit stick. `saveAsDetailObject` remains the only writer.
      //
      // Replacing the object identity is also correct here, where mutating in place is correct for
      // a row: rows are tracked by index and rebuilding them costs focus, while the recursive form
      // re-renders from this signal by design.
      const current = this.asDetailFormData();
      const next = { ...current };
      for (const attribute of response.attributes ?? []) {
        next[attribute.name] = attribute.value ?? null;
      }
      this.asDetailFormData.set(next);
    }

    const overlay = overlayFromResponse(response);
    this.asDetailTypes.update(prev => {
      const type = prev[nested.attribute];
      if (!type) return prev;

      return {
        ...prev,
        [nested.attribute]: {
          ...type,
          attributes: type.attributes.map(a => applyOverlay(a, overlay[a.name])),
        },
      };
    });
  }

  onInlineCellBlur(attr: EntityAttributeDefinition, rowIndex: number, col: EntityAttributeDefinition): void {
    if (effectiveTrigger(col) === 'none' || !this.objectTypeId()) return;
    void this.refreshCoordinator.blur(this.inlineErrorPath(attr, rowIndex, col));
  }

  /**
   * Blur handler for free-text editors — sends the refresh their keystrokes only marked pending, or
   * cuts short a `ValueChanged` debounce that is still waiting.
   */
  onFieldBlur(attr: EntityAttributeDefinition): void {
    if (this.triggerPathPrefix()) {
      if (effectiveTrigger(attr) === 'none') return;
      this.nestedTriggerBlurred.emit(this.nestedTriggerPath(attr));
      return;
    }

    if (!this.canRefresh(attr)) return;
    void this.refreshCoordinator.blur(attr.name);
  }

  /**
   * @param committed The editor hands back finished values only (a renderer, #753 G2): a declared trigger then sends
   *   at once, whatever free-text type the attribute has, since no keystrokes or blur will follow.
   */
  private noteChange(attr: EntityAttributeDefinition, committed = false): void {
    // Embedded: report upward and stop. The parent owns the request because only it knows the
    // object being edited and holds the right the server authorizes against.
    const declared = refreshDispatch(attr);
    const dispatch = committed && declared ? 'immediate' : declared;
    if (this.triggerPathPrefix()) {
      if (!dispatch) return;
      this.nestedTriggerRequested.emit({ path: this.nestedTriggerPath(attr), dispatch });
      return;
    }

    if (!dispatch || !this.canRefresh(attr)) return;

    // Discrete editors send now. Free text either only marks itself pending (`Auto` / `Blur`: the
    // request goes on blur, or on save) or waits for typing to pause (`ValueChanged`).
    void this.refreshCoordinator.dispatch(attr.name, dispatch);
  }

  /** `Gate.ProjectMode` — the index-free counterpart of the inline grid's `Jobs[1].Kind`. */
  private nestedTriggerPath(attr: EntityAttributeDefinition): string {
    return `${this.triggerPathPrefix()}.${attr.name}`;
  }

  private canRefresh(attr: EntityAttributeDefinition): boolean {
    return effectiveTrigger(attr) !== 'none' && (!!this.objectTypeId() || !!this.refreshHandler());
  }

  /**
   * Per-instance, never a service: the retry-action modal renders its own `spark-po-form`, and a
   * refresh may carry a retry operation — so a refresh can open a modal containing a form that
   * refreshes. A shared coordinator would let the nested form supersede this one's request.
   */
  protected readonly refreshCoordinator = new RefreshCoordinator({
    // The app's handler answers an object that lives in the browser (#753, G2); sequencing, the busy state and the
    // merge that keeps what was typed meanwhile are the same either way.
    send: (triggeredBy) => {
      const handler = this.refreshHandler();
      return handler
        ? handler(this.buildRefreshPayload(), triggeredBy)
        : this.sparkService.refresh(this.objectTypeId()!, this.buildRefreshPayload(), triggeredBy);
    },
    currentValues: () => this.formData(),
    apply: (response, sent) => {
      // A nested response describes a detail ROW, not this form. Applying it to the top-level
      // overlay would hide every attribute the row does not happen to have.
      const nested = this.pendingNestedTrigger;
      if (nested) {
        this.applyNestedResponse(nested, response);
        return;
      }

      this.refreshOverlay.set(overlayFromResponse(response));
      this.formData.set(mergeRefreshValues(sent, this.formData(), response));
      this.applyRefreshedOptions(response);
    },
    setBusy: (busy) => this.isRefreshing.set(busy),
  });

  private buildRefreshPayload() {
    const et = this.entityType();
    const values = this.embeddedValues();
    return {
      id: this.objectId(),
      name: et?.name ?? '',
      // The EntityType's id, never `objectTypeId()` — that is the ROUTE segment, which is an alias
      // ("car") as often as a guid. The server types this field as a Guid, so an alias fails
      // deserialization and the request 500s before the handler is reached: no hook, no error the
      // client can act on. The route segment still carries the alias, which the server resolves.
      objectTypeId: et?.id ?? this.objectTypeId()!,
      attributes: (et?.attributes ?? []).map(a => ({
        name: a.name,
        value: values[a.name] ?? null,
        isValueChanged: true,
      })),
    } as any;
  }

  /**
   * The values to post, with the open modal's working copy substituted for the attribute it edits.
   *
   * ⚠️ Without this the server receives the embedded object as it was when the modal opened — `{}`
   * for a gate that has never been set — and the hook decides against values the user cannot see it
   * ignoring. `formData` deliberately does not hold the in-progress edit (cancelling the modal has
   * to discard it), so the refresh has to reach into `asDetailFormData` instead. Only the attribute
   * under edit is substituted; everything else is the form's own state.
   */
  private embeddedValues(): Record<string, any> {
    const nested = this.pendingNestedTrigger;
    if (nested?.kind !== 'object') return this.formData();

    return { ...this.formData(), [nested.attribute]: this.asDetailFormData() };
  }

  /**
   * Folds replaced option lists into the signals the editors already read, so a refreshed dropdown
   * renders through the same path as a loaded one.
   *
   * `undefined` means the hook did not touch this attribute's options and the loaded set stands; an
   * empty array means it deliberately left none. Collapsing the two would blank every dropdown the
   * hook never mentioned.
   */
  private applyRefreshedOptions(response: PersistentObject): void {
    this.applyOptions((response.attributes ?? []).map(a => [a.name, a.options] as const));
  }

  /** The names whose candidates the overlay supplies (#753, G2): an action set them, so the server is not asked. */
  private suppliedOptionNames(): Set<string> {
    return new Set(overlayOptions(untracked(() => this.refreshOverlay())).map(([name]) => name));
  }

  /** Puts the overlay's own option lists back over lists fetched from the server, whichever arrived last. */
  private reapplySuppliedOptions(): void {
    this.applyOptions(overlayOptions(untracked(() => this.refreshOverlay())));
  }

  private applyOptions(entries: readonly (readonly [string, RefreshedOption[] | null | undefined])[]): void {
    const replaced = entries.filter(([, options]) => options !== undefined && options !== null);

    if (replaced.length === 0) return;

    const byName = new Map(this.optionSourceAttributes().map(a => [a.name, a]));

    this.lookupReferenceOptions.update(prev => {
      const next = { ...prev };
      for (const [name, options] of replaced) {
        const attr = byName.get(name);
        if (!attr?.lookupReferenceType) continue;
        next[attr.lookupReferenceType] = {
          ...(next[attr.lookupReferenceType] ?? { name: attr.lookupReferenceType, isTransient: true, displayType: ELookupDisplayType.Dropdown }),
          values: (options ?? []).map(o => ({ key: o.key, values: o.label ?? { en: o.key }, isActive: true })),
        } as LookupReference;
      }
      return next;
    });

    this.referenceOptions.update(prev => {
      const next = { ...prev };
      for (const [name, options] of replaced) {
        const attr = byName.get(name);
        if (attr?.dataType !== 'Reference') continue;
        // A refresh hook replaced this attribute's options, so synthesise the same row shape the
        // query path produces: an id and a display string, which is all an option list ever needed.
        next[name] = (options ?? []).map(o => ({
          id: o.key,
          breadcrumb: o.label ? resolveTranslation(o.label) : o.key,
          values: [],
        })) as QueryResultItem[];
      }
      return next;
    });

    // The hook's list is now the whole candidate set, so the pickers stop querying for these.
    const replacedReferences = replaced.filter(([name]) => byName.get(name)?.dataType === 'Reference').map(([name]) => name);
    if (replacedReferences.length > 0) {
      this.hookReplacedReferences.update(prev => new Set([...prev, ...replacedReferences]));
    }

    // A multi-reference renders through <bs-tree-select>, which reads the provider and the by-id
    // node map rather than `referenceOptions` — so a refreshed list has to be rebuilt there too, or
    // the hook's options never reach the picker. The node map keeps the labels it already had: a
    // selected id the new list no longer offers must still render as its chip, not as a raw id.
    const multi = replaced.filter(([name]) => byName.get(name)?.dataType === 'Reference' && byName.get(name)?.isArray);
    if (multi.length === 0) return;

    const providers = { ...this.referenceProviders() };
    const nodesByAttr = { ...this.referenceNodes() };
    for (const [name, options] of multi) {
      const nodes: TreeNode[] = (options ?? []).map(o => ({ id: o.key, label: o.label ? resolveTranslation(o.label) : o.key }));
      providers[name] = new InMemoryTreeSelectProvider(nodes);
      nodesByAttr[name] = { ...(nodesByAttr[name] ?? {}), ...this.toRecord(nodes.map(n => [n.id, n] as [string, TreeNode])) };
    }
    this.referenceProviders.set(providers);
    this.referenceNodes.set(nodesByAttr);
  }

  /** Sends anything still pending, so a typed-but-never-blurred trigger is reflected before save. */
  async flushPendingRefresh(): Promise<void> {
    await this.refreshCoordinator.flush();
  }

  async onSave(): Promise<void> {
    // A value typed and never blurred — the user tabbing straight to Save — must still reshape the
    // object before it goes, or the server enforces rules the user was never shown.
    await this.flushPendingRefresh();

    // Evaluated AFTER the flush: the refresh may be what imposes the rule being checked.
    if (this.clientRuleFailures().length > 0) return;

    this.save.emit();
  }

  onCancel(): void {
    this.cancel.emit();
  }

  // AsDetail object modal methods
  openAsDetailEditor(attr: EntityAttributeDefinition): void {
    this.editingAsDetailAttr.set(attr);
    this.editingArrayIndex.set(null);
    this.asDetailFormData.set({ ...(this.formData()[attr.name] || {}) });
    this.showAsDetailModal.set(true);
  }

  saveAsDetailObject(): void {
    const attr = this.editingAsDetailAttr();
    if (attr) {
      const data = { ...this.formData() };
      if (attr.isArray) {
        const arr = [...(data[attr.name] || [])];
        const idx = this.editingArrayIndex();
        if (idx !== null) {
          arr[idx] = { ...this.asDetailFormData() };
        } else {
          arr.push({ ...this.asDetailFormData() });
        }
        data[attr.name] = arr;
      } else {
        data[attr.name] = { ...this.asDetailFormData() };
      }
      this.formData.set(data);
    }
    this.closeAsDetailModal();
  }

  closeAsDetailModal(): void {
    this.showAsDetailModal.set(false);
    this.editingAsDetailAttr.set(null);
    this.editingArrayIndex.set(null);
    this.asDetailFormData.set({});
  }

  // ---- Server-side row lifecycle ------------------------------------------------------------
  //
  // A row type may opt in (EntityType.serverSideRowLifecycle) to having the server construct its
  // new rows and be consulted before one is removed. Everything below is a no-op for a type that
  // has not — which is the point: not opting in costs no request, and the four mutators behave
  // exactly as they did before.

  /**
   * Whether `attr`'s row type asks the server before a row is added or removed.
   *
   * Read off the ROW type, never the parent. `asDetailTypes` already resolves it from the Query-gated
   * catalogue first and the parent's `detailTypes` second, and the flag survives the server-side
   * pruning of the embedded copy, so both sources give the same answer.
   */
  private roundTripsRowLifecycle(attr: EntityAttributeDefinition): boolean {
    return this.asDetailTypes()[attr.name]?.serverSideRowLifecycle === true;
  }

  /** The type id to address the row type by on the wire. */
  private rowTypeId(attr: EntityAttributeDefinition): string | undefined {
    return this.asDetailTypes()[attr.name]?.id;
  }

  /**
   * How to name the PARENT's type on the wire.
   *
   * ⚠️ The fallback must be the type **id**, never `clrType`. The server resolves this through
   * `ModelLoader.ResolveEntityType`, which accepts a GUID or a declared alias and nothing else — so
   * a CLR name resolves to null and the request is refused, indistinguishably from an unknown type.
   * The user would see "the server refused this change" on a perfectly ordinary Add.
   *
   * It is a live path, not a theoretical one: `spark-po-create` binds no `parentType` (there is no
   * parent route segment on a create page), so every host that creates an object with an opted-in
   * detail grid lands here.
   */
  private parentTypeForWire(): string | undefined {
    return this.parentType() ?? this.entityType()?.id;
  }

  /**
   * Builds the dict a new row starts from: `{}` as before, or the object the server constructed.
   *
   * Returns null when the server refused — the caller must then add nothing, which is the whole
   * difference between a veto and a message.
   */
  private async buildNewRow(attr: EntityAttributeDefinition): Promise<Record<string, any> | null> {
    const typeId = this.rowTypeId(attr);
    if (!this.roundTripsRowLifecycle(attr) || !typeId) return {};

    this.clearRowLifecycleError(attr.name);
    try {
      const po = await this.sparkService.newObject(typeId, {
        asDetailAttribute: attr.name,
        parentType: this.parentTypeForWire(),
        // Absent while the parent is unsaved, deliberately: the server hands the hook a null parent
        // rather than trusting the client's copy of one.
        parentId: this.objectId(),
      });
      // nestedPoToDict carries the server-minted row key across as __sparkRowKey, so the row is
      // matchable on save from the moment it appears — the reason the round trip is worth a request.
      return nestedPoToDict(po);
    } catch (e) {
      this.captureRowLifecycleError(attr.name, e);
      return null;
    }
  }

  /**
   * Asks whether a stored row may be removed. True when it may — including every case where there
   * is nothing to ask about: a type that has not opted in, a parent that has never been saved, or a
   * row with no key yet because it was added in this same editing session and never persisted.
   */
  private async mayRemoveRow(attr: EntityAttributeDefinition, row: Record<string, any> | undefined): Promise<boolean> {
    const typeId = this.rowTypeId(attr);
    const parentId = this.objectId();
    const parentType = this.parentTypeForWire();
    const rowKey = row?.[AS_DETAIL_ROW_KEY];

    if (!this.roundTripsRowLifecycle(attr) || !typeId || !parentId || !parentType || !rowKey) {
      return true;
    }

    this.clearRowLifecycleError(attr.name);
    try {
      await this.sparkService.deleteRow(typeId, {
        asDetailAttribute: attr.name,
        parentType,
        parentId,
        rowKey,
      });
      return true;
    } catch (e) {
      this.captureRowLifecycleError(attr.name, e);
      return false;
    }
  }

  /**
   * Turns a rejected lifecycle call into something the user can read.
   *
   * The envelope puts validation errors under `result`, the same place the save path reads them
   * from — reading `error.error.errors` matched nothing and made every veto silent.
   */
  private clearRowLifecycleError(attrName: string): void {
    this.rowLifecycleErrors.update(prev => {
      const next = { ...prev };
      delete next[attrName];
      return next;
    });
  }

  private captureRowLifecycleError(attrName: string, e: unknown): void {
    const error = e as HttpErrorResponse;
    const errors: ValidationError[] | undefined = error?.error?.result?.errors ?? error?.error?.errors;
    const resolved: ValidationError[] = error?.status === 400 && errors?.length
      ? errors
      : [{
          attributeName: '',
          errorMessage: { en: error?.error?.result?.error || error?.error?.error || error?.message || 'The server refused this change.' },
          ruleType: 'error',
        }];
    this.rowLifecycleErrors.update(prev => ({ ...prev, [attrName]: resolved }));
  }

  // Inline AsDetail methods
  async addInlineRow(attr: EntityAttributeDefinition): Promise<void> {
    const row = await this.buildNewRow(attr);
    if (row === null) return;

    const data = { ...this.formData() };
    const arr = [...(data[attr.name] || [])];
    arr.push(row);
    data[attr.name] = arr;
    this.formData.set(data);
  }

  // Array AsDetail methods
  async addArrayItem(attr: EntityAttributeDefinition): Promise<void> {
    const row = await this.buildNewRow(attr);
    if (row === null) return;

    this.editingAsDetailAttr.set(attr);
    this.editingArrayIndex.set(null);
    this.asDetailFormData.set(row);
    this.showAsDetailModal.set(true);
  }

  editArrayItem(attr: EntityAttributeDefinition, index: number): void {
    this.editingAsDetailAttr.set(attr);
    this.editingArrayIndex.set(index);
    const arr = this.formData()[attr.name] || [];
    this.asDetailFormData.set({ ...(arr[index] || {}) });
    this.showAsDetailModal.set(true);
  }

  async removeArrayItem(attr: EntityAttributeDefinition, index: number): Promise<void> {
    const current = this.formData()[attr.name] || [];
    if (!(await this.mayRemoveRow(attr, current[index]))) return;

    const data = { ...this.formData() };
    const arr = [...current];
    arr.splice(index, 1);
    data[attr.name] = arr;
    this.formData.set(data);
  }

  // Drag-reorder for [Sortable] AsDetail arrays. Order = array position, so moving the
  // row within formData()[attr.name] and re-emitting the signal IS the persisted order
  // (po-edit flags AsDetail attributes isValueChanged on save).
  onAsDetailReorder(attr: EntityAttributeDefinition, event: CdkDragDrop<Record<string, any>[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    // The template only enables the drop list then; a drop that gets here anyway changes nothing.
    if (!attr.isSortable || !this.asDetailPermissions()[attr.name]?.canEdit) return;
    const data = { ...this.formData() };
    const arr = [...(data[attr.name] ?? [])];
    moveItemInArray(arr, event.previousIndex, event.currentIndex);
    data[attr.name] = arr;
    this.formData.set(data);
  }
}

/** No value: null, undefined or an empty string. */
function isEmptyValue(value: unknown): boolean {
  return value === null || value === undefined || value === '';
}

/** The option lists an overlay supplies, by attribute name: an action set them on load, new or refresh. */
function overlayOptions(overlay: RefreshOverlay): (readonly [string, RefreshedOption[]])[] {
  return Object.entries(overlay)
    .filter((entry): entry is [string, AttributeOverlayWithOptions] => Array.isArray(entry[1].options))
    .map(([name, o]) => [name, o.options] as const);
}

type AttributeOverlayWithOptions = RefreshOverlay[string] & { options: RefreshedOption[] };

/** `options` with `item` added to the list under `key`, unless a row with its id is already there. */
function withOption<T extends Record<string, QueryResultItem[]>>(options: T, key: string, item: QueryResultItem): T {
  const list = options[key] ?? [];
  if (!item.id || list.some(o => o.id === item.id)) return options;
  return { ...options, [key]: [...list, item] };
}
