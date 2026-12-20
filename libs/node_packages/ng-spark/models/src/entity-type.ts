import { ShowedOn } from './showed-on';
import { TranslatedString } from './translated-string';
import { ValidationRule } from './validation-rule';
import { SparkSubQueryEntry } from './sub-query';

/**
 * Controls how a Reference attribute is picked in the PO-edit form.
 * Serialized as a string by the server (mirrors the .NET EReferenceDisplayType).
 */
export enum EReferenceDisplayType {
  /** Renders as a `<bs-select>` listing every referenced item. */
  Dropdown = 'Dropdown',
  /** Renders a readonly textbox + "…" button that opens a searchable modal grid picker. */
  Modal = 'Modal',
}

/**
 * When changing an attribute asks the server to reshape the object (mirrors the .NET
 * `ERefreshTrigger`, serialized PascalCase like {@link EReferenceDisplayType}).
 *
 * - `None` — no refresh; the same as absent.
 * - `Auto` — free text refreshes on blur; discrete editors (lookup, reference, boolean, date,
 *   datetime, enum, color) refresh immediately.
 * - `ValueChanged` — refreshes on every change; free text is debounced (300 ms) and flushed by
 *   blur or save.
 * - `Blur` — refreshes on blur. A discrete editor never blurs meaningfully, so there it acts as
 *   `ValueChanged` (and `--spark-verify-model` warns).
 */
export type RefreshTrigger = 'None' | 'Auto' | 'ValueChanged' | 'Blur';

/** The model's `fileOptions` of a `BinaryFile`/`Image` attribute (#700). The server enforces every one of them again. */
export interface SparkAttributeFileOptions {
  /** MIME types and/or extensions (`image/png`, `.pdf`); the input's `accept`. */
  accept?: string[];
  maxBytes?: number;
  /** For a list: how many files at most (the server's default is 10). */
  maxCount?: number;
  variants?: Record<string, number>;
  maxPixels?: number;
  delivery?: 'Redirect' | 'Proxy';
}

export interface EntityAttributeDefinition {
  id: string;
  name: string;
  label?: TranslatedString;
  /** Help text rendered as an [i] tooltip beside the label. Absent when the model declares none. */
  description?: TranslatedString;
  dataType: string;
  isRequired: boolean;
  isReadOnly: boolean;
  order: number;
  query?: string;
  /** For reference attributes, specifies the target entity type's CLR type name */
  referenceType?: string;
  /** For AsDetail attributes, specifies the nested entity type's CLR type name */
  asDetailType?: string;
  /** When true, the attribute represents an array/collection of AsDetail objects */
  isArray?: boolean;
  /** For array AsDetail attributes: "modal" (default) or "inline" */
  editMode?: 'inline' | 'modal';
  /**
   * For Reference attributes: 'Modal' renders the "…" + modal query-grid picker;
   * 'Dropdown'/absent (default) renders a `<bs-select>`. Hand-set in the model JSON.
   */
  referenceDisplayType?: EReferenceDisplayType;
  /**
   * For Reference attributes (single or array): the picker offers "Add new", a popup for a new object of
   * the referenced type, created on Save. Hand-set in the model JSON; sent as false to a caller who may not
   * create the referenced type.
   */
  canAddNewReference?: boolean;
  /**
   * With `canAddNewReference`: the String attribute of the referenced type that "Add new" prefills with
   * the picker's search text (sent as `parameters.searchTerm`). Hand-set in the model JSON.
   */
  defaultAttribute?: string;
  /** For array AsDetail attributes: when true, rows can be drag-reordered (order = array position) */
  isSortable?: boolean;
  /**
   * When set (and not `'None'`), changing this attribute's value posts the in-progress object to
   * `/spark/po/{objectTypeId}/refresh` and applies the reshaped result as an overlay; the value
   * decides when (see {@link RefreshTrigger}). Absent means no refresh.
   * Schema-only by design — it never travels on a PersistentObjectAttribute, so a client
   * cannot claim a trigger the model did not declare.
   */
  triggersRefresh?: RefreshTrigger;
  /**
   * For a `BinaryFile`/`Image` attribute (#700): true when it holds a stored file (uploaded through the Files endpoints),
   * absent when it holds a URL string. Set by the server per caller from the property's CLR type.
   */
  storesFile?: boolean;
  /** For a `BinaryFile`/`Image` attribute (#700): what it accepts and how much. */
  fileOptions?: SparkAttributeFileOptions;
  /** For LookupReference attributes, specifies the lookup reference type name */
  lookupReferenceType?: string;
  /**
   * Controls on which pages the attribute should be displayed.
   * Query = shown in list views, PersistentObject = shown in detail/edit views.
   * Can be a numeric flag value or a string like "Query, PersistentObject".
   */
  showedOn?: ShowedOn | string;
  rules: ValidationRule[];
  /** References an AttributeGroup.id to assign this attribute to a group */
  group?: string;
  /**
   * Number of grid columns this attribute spans. On a dashboard, 2 takes two columns and 3 or more the whole row. An object
   * page and its form have one column: 3 or more takes the whole row there too, with the label above ({@link takesWholeRow}).
   */
  columnSpan?: number;
  /** Renderer component name for custom display in detail/list views */
  renderer?: string;
  /** Options passed to the renderer component */
  rendererOptions?: Record<string, any>;
  /**
   * Per object, never in the model: set from the object's own attribute through the overlay (#753, G5). The object
   * stands for several (a bulk edit) and their values of this attribute differ, so it has no value; the editor shows
   * "Varies" and only a value the user sets is written.
   */
  differsInBulkEditMode?: boolean;
}

/**
 * Whether the attribute takes the whole row of its page or form, with its label above instead of beside it. For a list with
 * many columns, which beside a label has to be scrolled sideways.
 */
export const takesWholeRow = (attribute: Pick<EntityAttributeDefinition, 'columnSpan'>): boolean => (attribute.columnSpan ?? 1) >= 3;

export interface AttributeTab {
  id: string;
  name: string;
  label?: TranslatedString;
  order: number;
  /** Number of columns for the grid layout within this tab */
  columnCount?: number;
  /**
   * The tab's section id: its name in kebab case, computed by the server and never in a model file (#721, Dec1). A URL's
   * `#fragment` names it. Absent on the synthetic default tab, which has no id (Dec3).
   */
  anchor?: string;
}

export interface AttributeGroup {
  id: string;
  name: string;
  label?: TranslatedString;
  /** References an AttributeTab.id to assign this group to a tab */
  tab?: string;
  order: number;
  /** The group card's section id: its name in kebab case, computed by the server (#721, Dec1). */
  anchor?: string;
}

/**
 * The model's SEO mapping for one entity type (`EntityTypeSeo` on the server, D12). Every name is an attribute of
 * the presented object, so a value the caller may not read is absent from the page.
 */
export interface EntityTypeSeo {
  /** Whether a readable object's page may be indexed; otherwise `noindex`. */
  indexable: boolean;
  /** A boolean attribute that must be true too for one object's page to be indexed, e.g. a playlist's `IsPublic`. */
  indexableWhen?: string;
  /** The schema.org `@type` of the page's JSON-LD, e.g. `MusicRecording`; absent, no JSON-LD. */
  schemaType?: string;
  /** The attribute whose value is the meta and Open Graph description. */
  description?: string;
  /** The attribute whose value is the Open Graph image URL. */
  image?: string;
  /** More JSON-LD members, schema.org property → attribute name, e.g. `{ datePublished: 'Released' }`. */
  properties?: Record<string, string>;
}

/**
 * Whether and how a type takes part in Spark search (`EntityTypeSearch` on the server, `docs/spark_search_PRD.md`
 * D1). Absent or not enabled, its objects never appear in search.
 */
export interface EntityTypeSearch {
  enabled: boolean;
  /** The hit's label template (`{Attribute}` placeholders); absent, the breadcrumb template. */
  label?: string;
  /** The attributes whose text is searched; absent, the label's placeholders. */
  fields?: string[];
  /** Whether typos are tolerated; absent, the app's default. */
  fuzzy?: boolean;
}

/**
 * The type a URL's `:type` names, by its id or its alias, or null. Upper and lower case are the same, as they are for the
 * server: it answers `po/Car` for the alias `car`, so a page that told them apart would hold the object and wait for its type.
 */
export function findEntityType<T extends Pick<EntityType, 'id' | 'alias'>>(types: readonly T[], idOrAlias: string): T | null {
  const wanted = idOrAlias.toLowerCase();
  return types.find(type => type.id.toLowerCase() === wanted || type.alias?.toLowerCase() === wanted) ?? null;
}

export interface EntityType {
  id: string;
  name: string;
  /** The type's display name, resolved by the server (#467, D6; formerly `description`). */
  label?: TranslatedString;
  /**
   * The backing CLR type, or absent for a JSON-only virtual type (#325).
   *
   * Optional on purpose: the server sends null for a virtual type, and this was declared
   * non-nullable, so any unguarded `.endsWith(...)` on it threw a TypeError naming an innocent
   * query. Types are data from the wire, not a promise about it.
   */
  clrType?: string;

  /**
   * Whether this caller may OPEN one of these, as opposed to list them.
   *
   * The catalogue is gated on Query, so its presence here means "you may list this type" and says
   * nothing about opening one. A reference must not render as a link when this is false: it used
   * to, and the click refused on arrival.
   */
  canRead?: boolean;
  alias?: string;
  /** `false` keeps the breadcrumb's slug out of this type's page URLs (#602). Absent or `true`: slugged. */
  slug?: boolean;
  /**
   * This type's own page URL template (#602), e.g. `songs/{id}/{slug}`, instead of `po/{type}/{id}/{slug}`. The app
   * mounts a route for it with `sparkObjectRoute`.
   */
  route?: string;
  /**
   * Whether an object of this type is followed over `/spark/live` (X4): `spark-po-detail` replaces the
   * shown object when it changes and shows the unavailable state when it is deleted, and `spark-po-edit`
   * adopts a newer version (or offers a merge when the form is dirty). Opt-in per type.
   */
  live?: boolean;
  /**
   * How a detail page of this type describes itself to search engines and link previews (`docs/spark_ssr_PRD.md`
   * D12). Absent, the page keeps the breadcrumb as its title and is `noindex`.
   */
  seo?: EntityTypeSeo;
  /** Whether and how objects of this type appear in Spark search (`docs/spark_search_PRD.md` D1). */
  search?: EntityTypeSearch;
  /**
   * Breadcrumb template: literal text plus `{AttributeName}` placeholders. A scalar placeholder
   * renders its value; a reference placeholder renders the referenced entity's breadcrumb.
   * The server resolves this — clients only read the resulting strings. Example: "{Street}, {City}".
   */
  breadcrumb?: string;
  /**
   * When false, the breadcrumb needs the collection document (a placeholder field is not on the
   * projection). null/absent means renderable from the projection. Informational on the client.
   */
  breadcrumbProjectionSatisfiable?: boolean;
  tabs?: AttributeTab[];
  groups?: AttributeGroup[];
  attributes: EntityAttributeDefinition[];
  /**
   * The sub-queries displayed as related query tables on the detail page: a bare alias or id, or
   * `{ query, selectionMode?, parentReference? }` (#460, D17). Read them with `subQueriesOf(type)`.
   */
  queries?: SparkSubQueryEntry[];
  /**
   * The definitions of this type's AsDetail row types, sent alongside it so a detail table can draw
   * its columns.
   *
   * Needed because a row type usually has no rights of its own — a row is edited through its parent
   * — and the entity-type catalogue is gated on `Query`. Resolving a row type from the catalogue
   * therefore failed silently, and the table rendered with **no columns at all**.
   *
   * Per-caller and gated on the *parent's* right, which is the same gate that already ships each
   * row's attribute schema inside `attr.objects`. Pruned server-side: no `queryType`, `indexName`,
   * `queries` or `alias`.
   */
  detailTypes?: EntityType[];
  /**
   * Whether adding or removing a row of this type asks the server first.
   *
   * Absent or false — the default — keeps the purely client-side behaviour: New pushes a blank row,
   * Delete splices it out, and the parent's save is the first the server hears of either. On, the
   * grid calls `newObject` before showing a row and `deleteRow` before removing one, so
   * `OnNewAsync` can default it and the delete hook can refuse.
   *
   * ⚠️ Read it off the **row type**, never the parent: the type that owns the hooks owns the
   * decision. For a row type resolved out of `detailTypes` the flag survives the server-side
   * pruning, so both sources agree.
   *
   * ⚠️ It governs the round trip and nothing else. It is not a permission, and it is outside the
   * model hash, so nothing that gates a write may be conditional on it — the save path enforces the
   * row type's New/Edit/Delete rights on every embedded collection whether this is on or off.
   */
  serverSideRowLifecycle?: boolean;
}
