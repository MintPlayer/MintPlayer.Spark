import { InjectionToken, Signal, Type } from '@angular/core';
import type { UrlTree } from '@angular/router';
import type { DatatableFetch } from '@mintplayer/ng-bootstrap/datatable';
import {
  EntityPermissions,
  EntityType,
  PersistentObject,
  SparkDeletedFilter,
  QueryColumn,
  QueryResultItem,
  SparkQuery,
  type SparkSelectionMode,
} from '@mintplayer/ng-spark/models';

/**
 * What a detail-page extension is told about the object on screen (#460).
 *
 * Handed to every {@link SPARK_DETAIL_PANELS} and {@link SPARK_DETAIL_ACTIONS} component through its
 * `context` input. A new object is passed whenever the page's state changes (a reload, a patch), so a
 * component reads it as a plain value and never needs to subscribe to anything.
 */
export interface SparkDetailContext {
  /** The entity type id or alias from the route (`/po/:type/:id`). */
  type: string;
  /** The object id from the route. */
  id: string;
  item: PersistentObject;
  entityType: EntityType;
  /**
   * Type-level rights (`/spark/permissions/{type}`). `null` while they load — treat as "not allowed".
   * The optional add-on flags (`canRestore`, `canViewHistory`, …) are absent on an older server.
   */
  permissions: EntityPermissions | null;
  /**
   * The soft-deletion mode the object was loaded with — the route's `?deleted=` query parameter
   * (`include` / `only`), or `null` for a normal load. `only` means the object was opened from the
   * recycle bin and is a deleted row.
   */
  deleted: SparkDeletedFilter | null;
  /** Re-fetches the object (and its permissions) with the same mode. */
  reload(): Promise<void>;
}

/**
 * What a query-page extension is told about the list on screen (#460).
 *
 * Handed to every {@link SPARK_QUERY_LIST_ACTIONS} component through its `context` input.
 */
export interface SparkQueryListContext {
  query: SparkQuery;
  /** Null for a query whose rows are not an entity type (a composed query). */
  entityType: EntityType | null;
  /** Type-level rights of `entityType`; null while they load or when there is no entity type. */
  permissions: EntityPermissions | null;
  /** The soft-deletion mode the list currently runs with (`exclude` unless the route says otherwise). */
  deleted: SparkDeletedFilter;
  /**
   * Switches the list's soft-deletion mode. Written to the route as `?deleted=`, so the recycle bin
   * survives a reload and the back button; `exclude` removes the parameter.
   */
  setDeleted(mode: SparkDeletedFilter): void;
  /** Re-runs the query, keeping page and sort. */
  reload(): void;
}

/**
 * A component shown under the attributes of every routed detail page (`sparkRoutes()`'s
 * `po/:type/:id`). It must declare `context = input.required<SparkDetailContext>()`.
 *
 * `sparkRoutes()` passes no templates to the pages it routes to, so a multi-provider is the only way
 * an add-on (History, Moderation) can put something on them without the app replacing the page.
 */
export interface SparkDetailPanel {
  /** Unique name; a second registration with the same id replaces the first. */
  id: string;
  component: Type<unknown>;
  /** Ascending; panels without an order come last, in registration order. */
  order?: number;
}

/**
 * A component rendered in the action bar of every routed detail page, after the built-in and custom
 * actions. It must declare `context = input.required<SparkDetailContext>()` and render nothing when
 * it does not apply (it is responsible for its own permission checks).
 */
export interface SparkDetailAction {
  id: string;
  component: Type<unknown>;
  /** Priority in the action bar's overflow ordering; defaults to 60. Lower stays visible longer. */
  priority?: number;
}

/**
 * A component rendered in the action bar of every routed query page (`query/:queryId`, `po/:type`).
 * It must declare `context = input.required<SparkQueryListContext>()`.
 */
export interface SparkQueryListAction {
  id: string;
  component: Type<unknown>;
  /** Priority in the action bar's overflow ordering; defaults to 60. */
  priority?: number;
}

/** What a grid row action (`SPARK_QUERY_ROW_ACTIONS`) is asked whether it is offered. */
export interface SparkQueryRowActionScope {
  query: SparkQuery;
  entityType: EntityType;
  permissions: EntityPermissions | null;
  /** The grid's soft-deletion mode (null when the grid sends none). */
  deleted: SparkDeletedFilter | null;
}

/** What a grid row action runs with: the scope, the one row, and the grid's refresh. */
export interface SparkQueryRowActionContext extends SparkQueryRowActionScope {
  row: QueryResultItem;
  /** Re-runs the grid's query (page, sort and filters kept). */
  reload(): void;
}

/**
 * An add-on entry of a Spark grid's per-row `⋮` menu (the query page and the sub-query card): an
 * action an add-on package serves on its own route, so it is not in the type's custom-action
 * catalogue (e.g. Contributions' "Revert to this version").
 *
 * `run` executes in the grid's injection context, so it may `inject()` synchronously before its first
 * `await`. A rejection is shown in the grid's alert (the server's message when it sent one).
 */
export interface SparkQueryRowAction {
  id: string;
  /** Translation key of the menu label. */
  labelKey: string;
  /** Order among the row menu's entries (custom actions are 10+); defaults to 50. */
  priority?: number;
  isOffered(scope: SparkQueryRowActionScope): boolean;
  run(context: SparkQueryRowActionContext): Promise<void>;
}

/** Multi-provider: add-on entries of every Spark grid's row menu. */
export const SPARK_QUERY_ROW_ACTIONS = new InjectionToken<SparkQueryRowAction[]>('SparkQueryRowActions');

/**
 * A layout that draws a detail page's attributes in place of the tabs and cards (#504), for objects it
 * `matches`: Dashboards' tile layout for objects carrying `metadata.dashboard`. It must declare
 * `context = input.required<SparkDetailContext>()`. The action bar, sub-queries, the extra content
 * template and the detail panels stay; the first matching layout wins.
 */
export interface SparkDetailLayout {
  id: string;
  component: Type<unknown>;
  /** Whether this layout draws `item`. Called on every change of the object, so keep it cheap. */
  matches(item: PersistentObject, entityType: EntityType): boolean;
}

/** Multi-provider: layouts that replace the attribute cards of the routed detail page for the objects they match. */
export const SPARK_DETAIL_LAYOUTS = new InjectionToken<SparkDetailLayout[]>('SparkDetailLayouts');

/** Where a Spark grid is drawn: the routed query page, or a card (a detail page's sub-query, a board tile). */
export type SparkQueryViewHost = 'page' | 'card';

/**
 * What a query view (`SPARK_QUERY_VIEWS`) is told about the list it draws. The grid hands it a new object
 * whenever the query, its type, its rights, the parent or the fetch change; `selection` and `reloadToken` are
 * signals within it.
 */
export interface SparkQueryViewContext {
  query: SparkQuery;
  entityType: EntityType;
  /** Type-level rights of `entityType`; null while they load. */
  permissions: EntityPermissions | null;
  /**
   * Whether the toolbar offers New: the right to create, unless the last fetched result withholds `New` or `Save` (the
   * server's `OnDisableActionsAsync`, a quota say). A view that makes rows its own way, such as an upload, follows it.
   */
  offersCreate: Signal<boolean>;
  /** The parent the list is scoped to (a sub-query's container, or the URL's `?parentId=&parentType=`). */
  parent: { id: string; type: string } | null;
  /** The grid's soft-deletion mode (null when the grid sends none). */
  deleted: SparkDeletedFilter | null;
  /** Whether rows may be ticked here: `'none'` when no action on the toolbar takes a selection. */
  selectionMode: Signal<SparkSelectionMode>;
  /** The ticked rows. The toolbar's rules, Edit, Delete and the custom actions all act on these. */
  selection: Signal<QueryResultItem[]>;
  /** Ticks exactly `rows`: what a view does as its user selects. */
  setSelection(rows: readonly QueryResultItem[]): void;
  /**
   * Runs the query, as the datatable would: the parent, the deleted mode and the preset filters, its
   * page's count, columns, withheld actions and notifications recorded on the grid. A failure is shown in
   * the grid's alert and answers an empty page.
   */
  fetch: DatatableFetch<QueryResultItem>;
  /** Bumped by every reload of the grid (an action's `refreshOnCompleted`, the page's `reload()`): fetch again. */
  reloadToken: Signal<number>;
  /** The result's columns (`ShowedOn.Query`), in their order; empty until the first page. */
  columns: Signal<QueryColumn[]>;
  /**
   * What the grid draws in `row`'s `column`: a lookup's translated label, a reference's breadcrumb, a `Date` for a
   * date, '' when unset. Read in a computed, it follows the lookups as they load.
   */
  cellValue(row: QueryResultItem, column: QueryColumn): unknown;
  /** Shows `message` in the grid's alert, as a failed fetch or action does; null clears it. */
  showError(message: string | null): void;
  /** Where a row opens: its detail page, the host's `rowRoute`, or null when it has none or the type is not readable. */
  rowLink(row: QueryResultItem): UrlTree | unknown[] | null;
  /** Opens a row as a click on it would. */
  openRow(row: QueryResultItem): void;
}

/**
 * A component drawn in place of a Spark grid's selection bar and datatable, for the queries it `matches`
 * (#819): Mercator's file manager over its drawings. It must declare
 * `context = input.required<SparkQueryViewContext>()`. The grid's loading state, its alert, the page
 * notifications and every action stay the grid's; the first matching view wins.
 *
 * A live query is not followed in a view: its pushes refresh the datatable, which a view replaces.
 */
export interface SparkQueryView {
  /** Unique name; a second registration with the same id replaces the first. */
  id: string;
  component: Type<unknown>;
  /** Whether this view draws `query` here. Read in a computed, so keep it cheap. */
  matches(query: SparkQuery, entityType: EntityType, host: SparkQueryViewHost): boolean;
  /** The view has a search of its own: the query page hides Spark's search box. */
  ownsSearch?: boolean;
  /**
   * The view keeps the URL's parent as its own state (an open folder). The query page hides it from
   * "Filtered by", its New creates inside it, and a new parent keeps the grid and the view: only
   * `context.parent` and `context.fetch` change, and the view fetches again if it needs to.
   */
  ownsParentScope?: boolean;
}

/** Multi-provider: views that replace the body of every Spark grid whose query they match. */
export const SPARK_QUERY_VIEWS = new InjectionToken<SparkQueryView[]>('SparkQueryViews');

/** Multi-provider: panels under the attributes of the routed detail page. */
export const SPARK_DETAIL_PANELS = new InjectionToken<SparkDetailPanel[]>('SparkDetailPanels');

/** Multi-provider: extra buttons in the routed detail page's action bar. */
export const SPARK_DETAIL_ACTIONS = new InjectionToken<SparkDetailAction[]>('SparkDetailActions');

/** Multi-provider: extra buttons in the routed query page's action bar. */
export const SPARK_QUERY_LIST_ACTIONS = new InjectionToken<SparkQueryListAction[]>('SparkQueryListActions');

/**
 * Normalises a multi-provided list: the last registration of an id wins (so an app can replace a
 * shipped panel by registering its own under the same id), then sorted by `key` ascending with
 * unordered entries last, keeping registration order among equals.
 */
export function orderSparkExtensions<T extends { id: string }>(
  entries: readonly T[] | null | undefined,
  key: (entry: T) => number | undefined,
): T[] {
  if (!entries?.length) return [];

  const byId = new Map<string, { entry: T; index: number }>();
  entries.forEach((entry, index) => {
    const previous = byId.get(entry.id);
    // Replacement keeps the ORIGINAL slot, so overriding a shipped panel does not move it.
    byId.set(entry.id, { entry, index: previous?.index ?? index });
  });

  return [...byId.values()]
    .sort((a, b) => {
      const ka = key(a.entry) ?? Number.POSITIVE_INFINITY;
      const kb = key(b.entry) ?? Number.POSITIVE_INFINITY;
      return ka === kb ? a.index - b.index : ka - kb;
    })
    .map(x => x.entry);
}

/** Reads `?deleted=` into a filter, ignoring anything that is not one of the three modes. */
export function parseSparkDeletedParam(value: string | null | undefined): SparkDeletedFilter | null {
  switch (value?.toLowerCase()) {
    case 'include': return 'include';
    case 'only': return 'only';
    case 'exclude': return 'exclude';
    default: return null;
  }
}
