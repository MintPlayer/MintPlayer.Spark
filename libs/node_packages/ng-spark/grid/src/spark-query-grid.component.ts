import { booleanAttribute, ChangeDetectionStrategy, Component, DestroyRef, Injector, PLATFORM_ID, computed, effect, inject, input, model, output, runInInjectionContext, signal, untracked, viewChild, Type } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterModule, UrlTree } from '@angular/router';
import { filter, map } from 'rxjs';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { SparkPageNotificationsComponent } from '@mintplayer/ng-spark/page-notifications';
import { BsDatatableComponent, BsDatatableFilterDirective, BsDatatableHeaderDirective, BsDatatableRowDirective, type DatatableColumnDef, type DatatableDistincts, type DatatableFetch, type DatatableFetchRequest, type DatatableFetchResponse, type DatatableFilters, type RowEventDetail, type SelectionChangeEventDetail, type SortColumn } from '@mintplayer/ng-bootstrap/datatable';
import { BsSpinnerComponent } from '@mintplayer/ng-bootstrap/spinner';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
// ⚠️ NOT @mintplayer/ng-bootstrap/dropdown. Its fesm (22.19.0) declares BsDropdownToggleDirective,
// whose factory lists BsDropdownDirective as an eager dependency, BEFORE BsDropdownDirective. Linked
// (an app build) that is harmless; evaluated unlinked — every vitest / unit-test-builder spec that
// imports this grid, in ng-spark and in every app — it throws "Cannot access 'BsDropdownDirective'
// before initialization" at import time (#460 M15, CI run a1b47012). The row menu therefore drives
// the CDK overlay itself and keeps ng-bootstrap's menu for the look.
import { CdkConnectedOverlay, CdkOverlayOrigin, type ConnectedPosition } from '@angular/cdk/overlay';
import { BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { SparkClientMethodRegistry, SparkQueryRefreshService } from '@mintplayer/ng-spark/client-operations';
import { cellValue } from '@mintplayer/ng-spark/renderers';
import { QueryCellValuePipe, QueryReferenceChipsPipe, ResolveTranslationPipe, TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkAttributeDescriptionComponent } from '@mintplayer/ng-spark/attribute-description';
import { SparkLanguageService, SparkLiveService, SparkService, sparkDatatableLabels, describeSparkError } from '@mintplayer/ng-spark/services';
import { SPARK_RETURN_URL_STATE_KEY } from '@mintplayer/ng-spark/program-units';
import { SparkColumnFilterPanelComponent } from '@mintplayer/ng-spark/column-filter';
import {
  CustomActionDefinition,
  EntityAttributeDefinition,
  EntityType,
  LookupReference,
  QueryColumn,
  QueryColumnFilter,
  PageNotification,
  QueryResult,
  QueryResultItem,
  LiveErrorEvent,
  LiveQueryRequest,
  SparkQuery,
  EntityPermissions,
  SparkDeletedFilter,
  confirmationText,
  filterQueryActions,
  defaultQueryActions,
  type SparkSelectionModeSetting,
  parseSelectionRule,
  selectionModeFor,
  valueFor,
} from '@mintplayer/ng-spark/models';
import { SPARK_GRID_PAGE_SIZES, initialGridSettings, isVirtualScrollingQuery } from './spark-grid-columns';
import { applicablePresetFilters } from './preset-filters';
import { SparkGridRenderers } from './spark-grid-renderers';
import { SparkGridCellComponent } from './spark-grid-cell.component';
import { SparkQueryToolbarAction, sparkActionClass } from './spark-query-toolbar';
import { SPARK_QUERY_ROW_ACTIONS, SPARK_QUERY_VIEWS, SparkQueryRowAction, SparkQueryView, SparkQueryViewContext, SparkQueryViewHost, orderSparkExtensions } from '@mintplayer/ng-spark/panels';
import { LiveGridSession } from './live-grid-session';

/** The HTTP status `/spark/queries/execute` gives for the same refusal, per live error code (guide-live-updates.md). */
const LIVE_ERROR_STATUS: Record<string, number> = { unavailable: 404, invalid: 400, limit: 429, failed: 500 };

/** What a page's datatable response carries for the grid beyond its rows (`extra`, ng-bootstrap #450). */
interface PageExtra {
  columns: QueryColumn[];
  disabledActions: string[];
  notifications: PageNotification[];
}

/**
 * The one Spark grid: a `<bs-datatable>` rendering a query or a sub-query.
 *
 * This replaces two components that were the same grid written twice — and, counting
 * `spark-query-list`'s former streaming and paged branches, the `<bs-datatable>` element itself
 * written three times. The duplication had already produced four user-visible bugs, each fixed on
 * one side and not the other: `[indeterminate]` on null booleans, permission state surviving a failed
 * reload, a swallowed fetch failure, and virtual-scroll sizing. `SparkGridRenderers` was
 * extracted to stop that and could only take the stateless helpers with it; this takes the rest.
 *
 * ## Where the rows come from
 *
 *  - unbound `data` — the grid fetches for itself, paging and sorting server-side: over HTTP, or over
 *    `/spark/live` when the grid is live (see {@link live});
 *  - bound `data` — the grid renders what it is given and never fetches.
 *
 * This is the line `bs-datatable` itself draws: `[data]` and `[fetch]` are mutually exclusive, and
 * binding both makes `[fetch]` win silently. Live rides on `[fetch]`, so server-side paging, sort,
 * search and filters work the same live or not; every embedded grid, sub-query and card follows a live
 * query, not only the query page.
 *
 * ## Reading its state
 *
 * `query`, `entityType`, `customActions`, `selection`, `canRead`, `canCreate` and `resultCount`
 * are readable so a host can render chrome around the grid. Read them through a template
 * reference variable — `<spark-query-grid #grid>` … `grid.query()` — not `viewChild`: hosts wrap
 * grids in `@if`, where a `viewChild` is intermittently undefined.
 */
@Component({
  selector: 'spark-query-grid',
  imports: [CommonModule, RouterModule, BsAlertComponent, SparkPageNotificationsComponent,BsDatatableComponent, BsDatatableHeaderDirective, BsDatatableFilterDirective, BsDatatableRowDirective, BsSpinnerComponent, SparkGridCellComponent, ResolveTranslationPipe, QueryCellValuePipe, QueryReferenceChipsPipe, TranslateKeyPipe, SparkAttributeDescriptionComponent, SparkColumnFilterPanelComponent, BsBadgeComponent, CdkOverlayOrigin, CdkConnectedOverlay, BsDropdownMenuComponent, BsDropdownItemComponent, SparkIconComponent],
  templateUrl: './spark-query-grid.component.html',
  styleUrl: './spark-query-grid.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.spark-query-grid-fill]': 'fill()' },
})
export class SparkQueryGridComponent {
  private readonly sparkService = inject(SparkService);
  private readonly liveService = inject(SparkLiveService);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly gridRenderers = inject(SparkGridRenderers);
  private readonly queryRefresh = inject(SparkQueryRefreshService);
  private readonly injector = inject(Injector);
  /** Add-on row-menu entries (`SPARK_QUERY_ROW_ACTIONS`), e.g. Contributions' revert. */
  private readonly addonRowActions = orderSparkExtensions(inject(SPARK_QUERY_ROW_ACTIONS, { optional: true }), a => a.priority ?? 50);
  /** Views that replace this grid's body for the queries they match (`SPARK_QUERY_VIEWS`, #819), in registration order. */
  private readonly views = orderSparkExtensions(inject(SPARK_QUERY_VIEWS, { optional: true }), () => undefined);

  /** Where this grid is drawn, for a view's `matches`: the query page says `'page'`; every other host is a card. */
  viewHost = input<SparkQueryViewHost>('card');

  /**
   * The view drawn in place of the selection bar and datatable; null draws the datatable. Rows the host
   * hands in (`data`) keep the datatable: a view fetches its own.
   */
  readonly activeView = computed((): SparkQueryView | null => {
    const query = this.query();
    const entityType = this.entityType();
    if (!query || !entityType || this.hasExternalData()) return null;
    const host = this.viewHost();
    return this.views.find(view => view.matches(query, entityType, host)) ?? null;
  });

  /** Bumped by `reload()` while a view is drawn: the view has no datatable to reload, so it fetches again itself. */
  private readonly viewReloads = signal(0);
  private readonly viewReloadToken = this.viewReloads.asReadonly();
  private readonly viewSelection = computed(() => this.selection());
  private readonly viewColumns = computed(() => this.allColumns());
  /** The cell text the template draws through `queryCellValue`; the pipe is pure, so one instance serves every call. */
  private readonly cellPipe = new QueryCellValuePipe();

  /** What the active view is told; null while the query, its type or its fetch are not there yet. */
  protected readonly viewContext = computed((): SparkQueryViewContext | null => {
    const query = this.query();
    const entityType = this.entityType();
    const fetch = this.fetchFn();
    if (!query || !entityType || !fetch) return null;
    const parentId = this.parentId();
    const parentType = this.parentType();
    return {
      query,
      entityType,
      permissions: this.permissions(),
      offersCreate: this.offersCreate,
      parent: parentId && parentType ? { id: parentId, type: parentType } : null,
      deleted: this.effectiveDeleted() ?? null,
      selectionMode: this.selectionMode,
      selection: this.viewSelection,
      setSelection: rows => this.selection.set([...rows]),
      fetch,
      reloadToken: this.viewReloadToken,
      columns: this.viewColumns,
      cellValue: (row, column) => this.cellPipe.transform(column, row, this.lookupReferenceOptions()),
      showError: message => this.errorMessage.set(message),
      rowLink: row => this.canRead() ? this.rowLinkFor(row) : null,
      openRow: row => this.openRow(row),
    };
  });
  readonly lang = inject(SparkLanguageService);
  private readonly clientMethods = inject(SparkClientMethodRegistry);

  /** Query alias or id. */
  queryId = input.required<string>();

  /**
   * The parent persistent object this query is scoped to, when it has one.
   *
   * Optional, because not every query is a detail of something: a page can host a grid that
   * stands on its own — "my accounts", a dashboard list — and the server already treats an absent
   * parent as "no parent" rather than as an error. Requiring these made that shape impossible to
   * express: the component simply never loaded, with no request, no error and no log.
   *
   * Pass both or neither. One without the other is ignored, matching `SparkService.executeQuery`,
   * which omits either param when it is falsy, and the execute endpoint, which resolves a parent
   * only when both are present.
   */
  parentId = input<string>('');
  parentType = input<string>('');

  /**
   * Column filters in force from the first fetch on — the query page's URL filters, e.g. the
   * contributions History link's `?Language=en&Script=Latn`. Only those naming an attribute of the
   * query's entity type are applied ({@link applicablePresetFilters}); see {@link appliedPresetFilters}.
   * A change replaces the previous preset (filters the user set in a column panel on other columns
   * stay) and refetches from page 1.
   */
  presetFilters = input<readonly QueryColumnFilter[]>([]);

  /** The preset filters actually applied, for a host to show (and offer to clear). */
  readonly appliedPresetFilters = signal<QueryColumnFilter[]>([]);

  /**
   * Rows supplied from outside. When bound, the grid renders these and runs no fetch.
   *
   * `null` — the default — means "fetch for yourself"; an empty array means "you have been given no
   * rows", which is a different statement and renders an empty grid rather than triggering a load.
   * Bound rows are never live.
   */
  data = input<QueryResultItem[] | null>(null);

  /**
   * Whether this grid follows its query over `/spark/live` (X4): `undefined` — the default — follows the
   * query's own `live` flag; `true`/`false` overrides it (`[live]="false"` on a dashboard tile).
   *
   * Live, the grid's current request (page, sort, search, column filters, parent, deleted modes — exactly
   * the `/execute` body) is ONE server subscription, sent again as an `update` on every page, sort, search
   * or filter change, and every pushed page is rendered as it arrives: rows that change, appear or leave.
   * A subscription `error` clears the rows and shows the message; it is not retried (see {@link isLive}).
   * A virtual-scrolling query is never live: its blocks are separate pages fetched as the user scrolls, and
   * one subscription follows one page.
   */
  live = input<boolean | undefined>(undefined);

  /**
   * The live subscription ended with an error for the query loaded now. Reset by a new load; a live grid
   * does not resubscribe by itself after an error (the answer would not change).
   */
  private readonly liveFailed = signal(false);

  /** Whether rows arrive over `/spark/live` right now: the query page shows its LIVE badge from this. */
  readonly isLive = computed(() => this.data() === null && this.liveWanted(this.query()) && !this.liveFailed());

  private liveWanted(query: SparkQuery | null): boolean {
    // A server render fetches the rows over HTTP (supplied); the socket is browser-only (D9).
    if (!this.browser || !query || isVirtualScrollingQuery(query)) return false;
    return this.live() ?? query.live === true;
  }

  /**
   * Server-side search term, passed through to the query.
   *
   * An input rather than a box, so the host owns the control and the grid owns the request. A
   * host with client-side rows filters them itself before binding `data`.
   */
  search = input<string>('');

  /**
   * Column metadata for externally supplied rows. Required whenever `data` is bound, because a
   * projection cannot describe itself — there is no per-row metadata left to infer it from.
   */
  columns = input<QueryColumn[] | null>(null);

  /**
   * Change this to re-run the query. Any value works; only its identity matters.
   *
   * A declarative token rather than only a `reload()` method, because calling a method means
   * holding a component handle, and hosts wrap this grid in `@if`, where a `viewChild` is
   * intermittently undefined.
   *
   * This drives the CHEAP refresh (see {@link reload}). It deliberately does not feed the main
   * effect: re-running `loadData` would re-resolve the query, the entity types, the permissions
   * and the lookups, and reset the user's page and sort on every button press.
   */
  reloadToken = input<unknown>(null);

  /**
   * Soft-deletion mode (#460, T2): `exclude` (the default, not sent), `include` or `only` (the
   * recycle bin). Sent with every page and distinct-values request; the server honours a widening
   * only for `ViewDeleted` holders. A change goes back to page 1 and refetches, like a filter.
   * While set, row links carry `?deleted=` so the detail page loads the row the same way — a deleted
   * row is a 404 by id otherwise.
   */
  deleted = input<SparkDeletedFilter | null | undefined>(null);

  /** The mode actually sent: `exclude` and "unset" are the same request. */
  protected readonly effectiveDeleted = computed(() => {
    const mode = this.deleted();
    return mode && mode !== 'exclude' ? mode : undefined;
  });

  /**
   * The rows' parent is soft-deleted (#460): the detail page it sits on was opened from the recycle
   * bin with `?deleted=only`. Nothing may be created, deleted or run under a deleted row, so the grid
   * offers no actions — the same rule as {@link recycleBin}. The fetch is unchanged.
   */
  parentDeleted = input(false);

  /**
   * The recycle-bin rule (#460), applied here once for every host: while the grid lists `?deleted=only`
   * (or sits under a deleted parent), it offers no New, no default Delete and no custom action, in
   * the toolbar or the row menu — as the detail page does for a row opened from the recycle bin. The
   * server would refuse them anyway: every action judges live rows, and a deleted row is a 404 to it.
   * Restore and Purge are the SoftDelete entry point's own actions, on the row's detail page.
   */
  readonly recycleBin = computed(() => this.effectiveDeleted() === 'only' || this.parentDeleted());

  /** Query parameters for the row links; null keeps a plain link. */
  protected readonly rowQueryParams = computed(() => {
    const mode = this.effectiveDeleted();
    return mode ? { deleted: mode } : null;
  });

  private readonly router = inject(Router);
  private readonly currentUrl = toSignal(
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(() => this.router.url)),
    { initialValue: this.router.url });

  /**
   * Navigation state for a row link: this page's URL, so the detail page can return to this list
   * (with its `?deleted=` mode) once the row is deleted or purged. See SparkReturnNavigationService.
   */
  protected readonly rowLinkState = computed(() => ({ [SPARK_RETURN_URL_STATE_KEY]: this.currentUrl() }));

  /**
   * A click anywhere on a row opens it, like its first-column link — the link used to be the only
   * target, so a row whose first column was empty ("—") could not be opened at all. This holds on
   * every list, selectable or not (#467, D9): only the checkbox cell selects, which the datatable's
   * `'checkbox'` mode guarantees. Clicks on the link itself or on an interactive element inside the
   * row (a vote button, a checkbox) are theirs, not the row's; a modified click (Ctrl, ⌘, Shift,
   * middle) is left to the browser.
   */
  protected onRowClick(event: RowEventDetail<unknown>): void {
    const row = event.row as QueryResultItem | null;
    const original = event.originalEvent as MouseEvent | undefined;
    const target = original?.target as Element | null | undefined;
    if (target?.closest?.('a, button, input, select, textarea, label, [role="button"], .checkbox-cell')) return;
    if (original && (original.ctrlKey || original.metaKey || original.shiftKey || original.button === 1)) return;
    if (row) this.openRow(row);
  }

  /**
   * Opens `row` where its link points, its detail page or the host's `rowRoute`, as a click on it does; a
   * query view (#819) opens its rows through this. Nothing happens when the row has no link or the type is
   * not readable.
   */
  openRow(row: QueryResultItem): void {
    if (!this.canRead()) return;
    const link = this.rowLinkFor(row);
    if (!link) return;
    this.rowClicked.emit(row);
    if (link instanceof UrlTree) {
      void this.router.navigateByUrl(link, { state: this.rowLinkState() });
      return;
    }
    void this.router.navigate(link, { queryParams: this.rowQueryParams() ?? undefined, state: this.rowLinkState() });
  }

  /**
   * Paging and sorting. Two-way, so a host driving `data` can sort those rows by whatever the
   * user actually clicked — the datatable writes the new sort back through here.
   */
  sortColumns = model<SortColumn[]>([]);

  /** The page shown (1-based) and its size; the datatable writes both back. */
  readonly page = signal(1);
  readonly perPage = signal(SPARK_GRID_PAGE_SIZES[0]);
  protected readonly pageSizes = SPARK_GRID_PAGE_SIZES;

  /** Rows the user has ticked. Two-way so chrome outside the grid can read and clear them. */
  selection = model<QueryResultItem[]>([]);

  /** The datatable selects by row key (the document id); `selection` keeps the rows themselves. */
  protected readonly selectedIds = computed(() => this.selection().map(r => r.id));
  protected readonly rowKey = (row: unknown) => (row as QueryResultItem).id;

  /**
   * The datatable's selection, mapped back to rows. A ticked row on another page is not in
   * `selectedRows` (the datatable only knows the rows it holds), so it is looked up in the previous
   * selection, which is why `selection` survives paging (#467, D19).
   */
  protected onSelectionChanged(detail: SelectionChangeEventDetail<unknown>): void {
    const known = new Map(this.selection().map(r => [r.id, r] as const));
    for (const row of detail.selectedRows) {
      if (row) known.set((row as QueryResultItem).id, row as QueryResultItem);
    }
    this.selection.set(detail.selectedIds.map(id => known.get(id)).filter((r): r is QueryResultItem => !!r));
  }

  /**
   * Replaces where the first column's link points, per row.
   *
   * Return `null` to suppress the link for that row — useful when a grid mixes rows that have a
   * detail page with rows that do not.
   *
   * ⚠️ **It changes the destination, not the permission.** `canRead()` still gates whether any
   * link is rendered at all, and this function is never consulted when that gate is closed. It
   * cannot be used to reach a row the rights model withheld; it exists for the case where the
   * row's natural destination is not `/po/{type}/{id}` — a composed row that maps to a page of
   * its own, or a grid embedded in a route that owns its own child paths.
   */
  rowRoute = input<((row: QueryResultItem) => unknown[] | null) | null>(null);

  /**
   * Overrides the query's own `selectionMode` (#460, D17) — the detail page passes the sub-query
   * entry's. `null` (the default) defers to the query, whose absent setting is `'auto'`.
   */
  selectionModeSetting = input<SparkSelectionModeSetting | null>(null);

  /**
   * Fit a sized parent (a board tile, #530): the header sticks to the top, the pager to the bottom
   * and only the rows scroll in between (ng-bootstrap's datatable `fill`). The parent needs a height.
   */
  fill = input(false, { transform: booleanAttribute });

  /** Emitted whenever a load or a page fetch fails, for a host in bespoke chrome. */
  error = output<HttpErrorResponse>();
  rowClicked = output<QueryResultItem>();
  customActionExecuted = output<{ action: CustomActionDefinition }>();
  /** Emitted when the toolbar's New is pressed, just before the grid navigates to the create page. */
  createClicked = output<void>();

  colors = Color;

  /**
   * Where the first column's link points for this row: the host's `rowRoute` when it supplied one,
   * otherwise the row's own detail page.
   *
   * A method rather than a computed because the answer is per row, and the template already
   * iterates rows — a computed would have to be a map keyed by id, rebuilt on every page.
   */
  protected rowRouteFor(row: QueryResultItem): unknown[] | null {
    const custom = this.rowRoute();
    if (custom) return custom(row);

    const type = this.entityType();

    // ⚠️ A composed type has no per-row detail page by construction: its rows are computed, and
    // `{Name}Actions.OnLoadAsync` serves ONE page which is free to ignore the id it was given. So
    // /po/{type}/{rowId} does not 404 — it silently renders that same page, which is worse, because
    // nothing looks wrong. This branch is live in DemoApp today: Read/StartPage implies
    // Query/StartPage, so the composed grid renders with canRead() true and every row linked.
    //
    // `clrType` is absent exactly for those types and is already on the wire; the grid simply never
    // consulted it. A host whose composed rows DO have a page says so with `rowRoute`.
    if (!type?.clrType) return null;

    return ['/po', type.alias || type.id, row.id];
  }

  /**
   * The first column's link: the host's `rowRoute`, else the row's canonical page (`href`, #602, slug and the type's
   * route template included), else {@link rowRouteFor}.
   *
   * ⚠️ The href is handed over parsed, as a `UrlTree`: `routerLink` given a path string treats it as one command and
   * encodes it again, so `/po/car/Cars%2F1` became `Cars%252F1` and the page found no car. A tree ignores
   * `[queryParams]`, so the row's query parameters go into the tree.
   */
  protected isUrlTree(link: unknown): boolean {
    return link instanceof UrlTree;
  }

  protected rowLinkFor(row: QueryResultItem): UrlTree | unknown[] | null {
    if (this.rowRoute()) return this.rowRouteFor(row);
    const route = this.rowRouteFor(row);
    if (!route || !row.href) return route;
    const tree = this.router.parseUrl(row.href);
    const queryParams = this.rowQueryParams();
    if (queryParams) tree.queryParams = { ...tree.queryParams, ...queryParams };
    return tree;
  }

  query = signal<SparkQuery | null>(null);
  entityType = signal<EntityType | null>(null);
  allEntityTypes = signal<EntityType[]>([]);
  lookupReferenceOptions = signal<Record<string, LookupReference>>({});
  loading = signal(true);
  canRead = signal(false);
  canCreate = signal(false);
  /** The entity type's full rights, for hosts (the query page hands them to its add-on actions). */
  permissions = signal<EntityPermissions | null>(null);
  resultCount = signal<number | null>(null);
  customActions = signal<CustomActionDefinition[]>([]);
  /** The built-in New and Delete the server listed for this caller (#460, D18); see `toolbarActions`. */
  defaultActions = signal<CustomActionDefinition[]>([]);

  /** Names the server withheld for this RESULT; see QueryResult.disabledActions. */
  private readonly disabledActions = signal<string[]>([]);
  /** What the query's hook said for this page (#735: `AddNotification` beside `DisableActions`); drawn above the table. */
  readonly notifications = signal<PageNotification[]>([]);

  /**
   * The actions actually offered for this result.
   *
   * The catalogue at `/spark/actions/{objectTypeId}` is per TYPE and is never told what an
   * execution returned, so an action that applies to only some results cannot be filtered there.
   * The entity's `OnDisableActionsAsync` hook withholds what does not apply to this query (#460,
   * D13), and the answer arrives on the result. The server asks the same hook when an action is
   * submitted from this query and refuses a disabled one with 403.
   */
  /**
   * Whether to offer "New": the type-level right, unless the result withholds `New` (or `Save`) --
   * the server's OnDisableActionsAsync said so and would refuse the create with 403 (#460, D13).
   * `canCreate` stays the bare right, since hosts read it as exactly that.
   */
  offersCreate = computed(() => {
    if (!this.canCreate() || this.recycleBin()) return false;
    const withheld = this.disabledActions().map(name => name.toLowerCase());
    return !withheld.includes('new') && !withheld.includes('save');
  });

  visibleCustomActions = computed(() => {
    if (this.recycleBin()) return [];
    const withheld = this.disabledActions();
    if (!withheld.length) return this.customActions();

    const lowered = new Set(withheld.map(name => name.toLowerCase()));
    return this.customActions().filter(action => !lowered.has(action.name.toLowerCase()));
  });
  fetchFn = signal<DatatableFetch<QueryResultItem> | null>(null);

  /**
   * The grid's own datatable, for {@link reload}. A `viewChild` is safe here: the `@if` concern above
   * is about hosts holding this grid, while this is the grid's own template, read only on demand.
   */
  private readonly datatable = viewChild(BsDatatableComponent);

  /**
   * Why the component renders its own failure instead of only reporting one.
   *
   * `SparkService` is a bare `firstValueFrom` passthrough with no interceptor, so every failure
   * surfaces here and nowhere else. A host embedding this grid cannot surface what it never sees,
   * and the default has to be visible with no host cooperation — hence a rendered alert, not just
   * an output.
   */
  errorMessage = signal<string | null>(null);

  /**
   * The built-in actions this result offers (#467, R1(1–3)), each with its toolbar kind: listed for
   * the caller (the right), on the query side (`defaultQueryActions` already filtered `showedOn`),
   * not withheld by this result's `disabledActions` — Edit also not when `Save` is — and nothing in
   * the recycle bin. New additionally needs the type's create right ({@link offersCreate}).
   */
  readonly offeredDefaultActions = computed((): SparkQueryToolbarAction[] => {
    if (this.recycleBin()) return [];
    const withheld = new Set(this.disabledActions().map(name => name.toLowerCase()));
    const actions: SparkQueryToolbarAction[] = [];
    for (const definition of this.defaultActions()) {
      const name = definition.name.toLowerCase();
      if (name === 'new' && this.offersCreate())
        actions.push({ kind: 'new', name: definition.name, definition, priority: 1 + definition.offset });
      else if (name === 'edit' && !withheld.has('edit') && !withheld.has('save'))
        actions.push({ kind: 'edit', name: definition.name, definition, priority: 3 + definition.offset });
      else if (name === 'delete' && !withheld.has('delete'))
        actions.push({ kind: 'delete', name: definition.name, definition, priority: 5 + definition.offset });
    }
    return actions;
  });

  /**
   * The rendered selection mode (#467, R1): the host's override (a sub-query entry's
   * `selectionMode`), else the query's own, else `'auto'` — derived from the EFFECTIVE action list
   * (built-ins and custom actions alike), so a list is selectable exactly when the caller can use an
   * action on ticked rows here. Recomputed whenever `disabledActions` or the deleted mode changes;
   * the selection is cleared when the mode becomes `'none'`.
   */
  selectionMode = computed(() => selectionModeFor(
    [...this.offeredDefaultActions().map(a => a.definition), ...this.visibleCustomActions()],
    this.selectionModeSetting() ?? this.query()?.selectionMode ?? 'auto'));

  /**
   * The actions a host renders in its toolbar, in one list (#460 M15, #467 R3): New, Edit, Delete and
   * the custom actions, each with the rule that enables it. The query card and the query-list page
   * render this same list, so the two surfaces cannot drift. The same effective list decides
   * {@link selectionMode}.
   *
   * - New, Edit, Delete: {@link offeredDefaultActions}. Edit and Delete act on ticked rows, so a list
   *   declared `'none'` leaves them to the row menu, where they would otherwise never be enabled.
   * - Custom: `visibleCustomActions()`.
   * - In the recycle bin ({@link recycleBin}) none: the list is empty.
   */
  toolbarActions = computed((): SparkQueryToolbarAction[] => {
    const selectable = this.selectionMode() !== 'none';
    const actions = this.offeredDefaultActions().filter(a => a.kind === 'new' || selectable);
    for (const definition of this.visibleCustomActions())
      actions.push({ kind: 'custom', name: definition.name, definition, priority: 10 + definition.offset });
    return actions;
  });

  /**
   * The per-row `⋮` menu: every offered action whose rule accepts exactly one row — Edit and Delete
   * included, whatever the selection mode. An action without a rule acts on the query, not on a row,
   * and is left to the toolbar.
   */
  rowActions = computed((): SparkQueryToolbarAction[] => {
    const rowTaking = (definition: CustomActionDefinition) =>
      !!definition.selectionRule?.trim() && parseSelectionRule(definition.selectionRule)(1);

    const actions = this.offeredDefaultActions().filter(a => a.kind !== 'new' && rowTaking(a.definition));
    for (const definition of this.visibleCustomActions()) {
      if (rowTaking(definition))
        actions.push({ kind: 'custom', name: definition.name, definition, priority: 10 + definition.offset });
    }
    const scope = this.rowActionScope();
    if (scope) {
      for (const addon of this.addonRowActions) {
        if (!addon.isOffered(scope)) continue;
        const priority = addon.priority ?? 50;
        actions.push({
          kind: 'addon', name: addon.id, addon, priority,
          // The menu renders a definition's display name; an add-on has only a translation key.
          definition: { name: addon.id, label: { en: this.lang.t(addon.labelKey) }, showedOn: 'query', refreshOnCompleted: true, offset: priority },
        });
      }
    }
    return actions;
  });

  /** What an add-on row action is asked whether it is offered; null until the type resolved. */
  private readonly rowActionScope = computed(() => {
    const query = this.query();
    const entityType = this.entityType();
    if (!query || !entityType) return null;
    return { query, entityType, permissions: this.permissions(), deleted: this.effectiveDeleted() ?? null };
  });

  /** Whether a toolbar action can run with the current selection. The server checks again. */
  isToolbarActionEnabled(action: SparkQueryToolbarAction): boolean {
    return this.isActionEnabled(action.definition);
  }

  /** Runs a toolbar action on the current selection. */
  async runToolbarAction(action: SparkQueryToolbarAction): Promise<void> {
    switch (action.kind) {
      case 'new':
        this.startNew();
        return;
      case 'edit':
        this.editRow(this.selection()[0]);
        return;
      case 'delete':
        await this.deleteRows(this.selection(), action.definition);
        return;
      default:
        await this.onCustomAction(action.definition);
    }
  }

  /**
   * The built-in Edit (#467, R2): it only navigates, to the row's edit page with this list as the
   * return state. Get and Update enforce everything (row gate, `can`, etag, write shield); the `=1`
   * rule is client-side only, since there is no bulk edit.
   */
  editRow(row: QueryResultItem | undefined): void {
    if (!row) return;
    const route = this.rowRouteFor(row);
    if (!route) return;
    void this.router.navigate([...route, 'edit'], { queryParams: this.rowQueryParams() ?? undefined, state: this.rowLinkState() });
  }

  /** The chip's ⊗: drops the whole selection, ticked rows on other pages included. */
  clearSelection(): void {
    this.selection.set([]);
  }

  /** The ids of the rows on the page currently shown; the chip counts the ticked rows outside it. */
  private readonly loadedIds = signal<ReadonlySet<string>>(new Set());

  /**
   * Ticked rows that are not on the page shown (#467, D19): the selection survives paging, so the
   * chip says how many of the rows an action will act on cannot be seen ("7 selected, 4 on other
   * pages"). Actions always receive the whole `selection()`, which is what the chip counts.
   */
  readonly offPageCount = computed(() => {
    const hostRows = this.data();
    const loaded = hostRows ? new Set(hostRows.map(r => r.id)) : this.loadedIds();
    return this.selection().filter(r => !loaded.has(r.id)).length;
  });

  /** The id of the row whose `⋮` menu is open; at most one is. */
  readonly openRowMenu = signal<string | null>(null);

  /** Below the toggle, right-aligned; above it when there is no room below. */
  readonly rowMenuPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top' },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom' },
  ];

  toggleRowMenu(row: QueryResultItem): void {
    this.openRowMenu.update(open => open === row.id ? null : row.id);
  }

  /**
   * Closes the open row menu. With a `rowId`, only when that row's menu is the open one: a row's
   * overlay reports its outside click and its detach AFTER another row's toggle has already opened
   * that row's menu, and an unscoped close there shut the menu the user had just opened.
   */
  closeRowMenu(rowId?: string): void {
    if (rowId !== undefined && this.openRowMenu() !== rowId) return;
    this.openRowMenu.set(null);
  }

  /**
   * A click outside the open menu closes it — except on its own toggle, whose click handler toggles
   * it; closing here as well would reopen it at once.
   */
  onRowMenuOutsideClick(event: MouseEvent, toggle: HTMLElement, rowId: string): void {
    if (event.target instanceof Node && toggle.contains(event.target)) return;
    this.closeRowMenu(rowId);
  }

  /** Runs the chosen row-menu item and closes the menu. */
  async chooseRowAction(action: SparkQueryToolbarAction, row: QueryResultItem): Promise<void> {
    // A menu item cannot be [disabled]; one whose client method is unavailable is inert instead.
    if (this.actionUnavailableReason(action.definition) !== null) return;
    this.closeRowMenu();
    await this.runRowAction(action, row);
  }

  /**
   * Runs a row-menu action on that ONE row. The checkbox selection is neither read nor changed:
   * the menu is a shortcut for this row, not a second way to tick it.
   */
  async runRowAction(action: SparkQueryToolbarAction, row: QueryResultItem): Promise<void> {
    if (action.kind === 'edit') {
      this.editRow(row);
      return;
    }
    if (action.kind === 'delete') {
      await this.deleteRows([row], action.definition);
      return;
    }
    if (action.kind === 'addon' && action.addon) {
      await this.runAddonRowAction(action.addon, row);
      return;
    }
    await this.onCustomAction(action.definition, [row.id]);
  }

  /** An add-on row action, in this grid's injection context; a failure lands in the grid's alert. */
  private async runAddonRowAction(addon: SparkQueryRowAction, row: QueryResultItem): Promise<void> {
    const scope = this.rowActionScope();
    if (!scope) return;
    try {
      this.errorMessage.set(null);
      await runInInjectionContext(this.injector, () => addon.run({ ...scope, row, reload: () => this.reload() }));
    } catch (e) {
      const err = e as HttpErrorResponse;
      const first = err?.error?.result?.errors?.[0];
      const validation = typeof first?.errorMessage === 'string'
        ? first.errorMessage
        : first?.errorMessage ? this.lang.resolve(first.errorMessage) : '';
      this.errorMessage.set(
        validation
        || first?.message
        || err?.error?.result?.error
        || err?.error?.error
        || (err?.status === 404 ? this.lang.t('spark.query.unavailable') : '')
        || err?.message
        || this.lang.t('common.actionFailed')
        || 'Action failed');
    }
  }

  /**
   * New from this grid: the create page, carrying the sub-query's parent (#460, D19) as query
   * parameters so it survives the navigation and a reload of the create page. The server's
   * `OnNewAsync` receives the parent; its base fills the parent reference.
   */
  startNew(): void {
    const type = this.entityType();
    if (!type) return;
    this.createClicked.emit();

    const parentId = this.parentId();
    const parentType = this.parentType();
    const query = this.query();
    const queryParams = parentId && parentType && query
      ? { parentId, parentType, queryId: query.alias || query.id }
      : undefined;
    void this.router.navigate(['/po', type.alias || type.id, 'new'], { queryParams, state: this.rowLinkState() });
  }

  /**
   * The default Delete on `rows`: one request, all rows or none (#460, D18). Asks first — with the
   * entry's `confirmation` (`{count}` substituted) — then clears the selection and refreshes. Each row
   * goes with the `etag` it was listed with (#467, D14), so a row changed since is refused, not lost.
   */
  async deleteRows(rows: QueryResultItem[], definition?: CustomActionDefinition): Promise<void> {
    const type = this.entityType();
    // The server fetches the rows through the query they were ticked in (#467, D12).
    const queryId = this.query()?.id;
    // A row with no etag has no document behind it; nothing can delete it.
    const items = rows.filter(r => !!r.etag).map(r => ({ id: r.id, etag: r.etag! }));
    if (!type || !queryId || !items.length || items.length !== rows.length) return;
    const ids = items.map(r => r.id);

    const message = confirmationText(definition, ids.length);
    if (message && !confirm(message)) return;

    const parentId = this.parentId();
    const parentType = this.parentType();
    try {
      await this.sparkService.deleteMany(type.id, items, {
        queryId,
        ...(parentId && parentType ? { parentId, parentType } : {}),
      });
      const removed = new Set(ids);
      this.selection.set(this.selection().filter(r => !removed.has(r.id)));
      this.reload();
    } catch (e) {
      const err = e as HttpErrorResponse;
      this.errorMessage.set(
        err.error?.result?.errors?.[0]?.message
        // A 409 names the rows changed since the list loaded (#467, D14/D18); reload and retick.
        || (err.status === 409 ? (err.error?.result?.message || this.lang.t('common.concurrencyConflict')) : '')
        || err.error?.result?.error
        || err.error?.error
        || (err.status === 404 ? this.lang.t('common.deleteRefused') : '')
        || err.message
        || this.lang.t('common.actionFailed')
        || 'Action failed');
    }
  }

  isVirtualScrolling = computed(() => isVirtualScrollingQuery(this.query()));

  /**
   * Columns as sent with the most recent fetched (or pushed) page.
   *
   * A host binding `data` supplies its own via the `columns` input instead.
   */
  private readonly fetchedColumns = signal<QueryColumn[]>([]);

  /**
   * Every column on the wire — what the grid draws, and what renderers and lookups resolve against.
   * Every column that ships is drawn (#264): there is no shipped-but-hidden column.
   */
  allColumns = computed(() => this.columns() ?? this.fetchedColumns());

  /** The internal name of the per-row ⋮ menu's column; never shown or announced (its `label` is "Actions"). */
  readonly rowActionsColumn = '__sparkRowActions';

  /** The wire columns by name, for the header and filter slots, which receive the datatable's column. */
  protected readonly columnByName = computed(() => new Map(this.allColumns().map(col => [col.name, col])));

  /**
   * The datatable's `[columns]`.
   *
   * `canSort`/`canFilter` arrive already resolved by the server (query override → attribute →
   * true), so this only spells the polarity: absent means capable on our wire. Every filterable
   * column is `'custom'`, so Spark's own panel renders in the `bsDatatableFilter` slot.
   *
   * `filterActive` and `filterSummary` are not set: a filtered column carries no marker yet (#431 F7).
   *
   * ⚠️ The ⋮ menu's column only once the data columns exist. Those ship WITH the first page, so the
   * rows reach the datatable one render before the columns do. The datatable sizes its columns ONCE,
   * from the first render that has both columns and rows; if this column were already there it would
   * be the only one measured, and at phone width the data columns' headers ran into each other.
   */
  protected readonly datatableColumns = computed((): DatatableColumnDef[] => {
    const columns: DatatableColumnDef[] = this.allColumns().map(col => ({
      name: col.name,
      label: this.lang.resolve(col.label) || col.name,
      sortable: col.canSort !== false,
      filterable: col.canFilter !== false,
      filterMode: 'custom',
    }));
    if (this.rowActions().length && columns.length) {
      columns.push({ name: this.rowActionsColumn, label: this.lang.t('common.actions', 'Actions'), sortable: false, filterable: false, resizable: false });
    }
    return columns;
  });

  /**
   * The datatable's `[labels]`: the resize handle and its options dialog, translated. The column
   * each string names comes from `bsDatatableColumnLabel` in the template. See `sparkDatatableLabels`.
   */
  datatableLabels = computed(() => sparkDatatableLabels(this.lang));

  /** True when rows do not come from this component's own fetch: the host bound `data`. */
  hasExternalData = computed(() => this.data() !== null);

  /**
   * The datatable's `stateKey` (ng-bootstrap #448): set, a server render fetches the first page,
   * renders it and hands it to the browser, which hydrates without fetching it again. Only for the
   * grids whose first page the .NET supplier predicts (`SparkRoutesPrerenderContributor`): a live
   * grid fetches over the socket, which opens in the browser only (docs/spark_ssr_PRD.md D9), and a
   * virtual-scrolling one in blocks of its own size. Unique per grid on a page: the query and its parent.
   */
  protected readonly stateKey = computed(() => {
    const query = this.query();
    if (!query || this.hasExternalData() || this.isVirtualScrolling() || this.liveWanted(query)) return null;
    return `spark-grid:${query.id}:${this.parentType()}:${this.parentId()}`;
  });

  /**
   * The datatable's `(pageLoad)`, for the page 1 a hydrating datatable seeded from the server render
   * instead of calling `fetch` (ng-bootstrap #450): what `toPage` read off that result comes back in
   * `extra`. Fetched pages went through `toPage` already. The columns were drawn from the query's
   * `resultColumns` before this; the result's replace them (docs/spark_ssr_PRD.md D13).
   */
  protected onPageLoad(event: { seeded: boolean; result: { data: unknown[]; totalRecords: number; extra?: unknown } }): void {
    if (!event.seeded) return;
    const extra = (event.result.extra ?? {}) as Partial<PageExtra>;
    this.applyPage(event.result.data as QueryResultItem[], event.result.totalRecords, extra.columns, extra.disabledActions, extra.notifications);
  }

  /**
   * Whether an action can run right now: its selection rule is satisfied, and the client method it
   * requires (`requiresClient`) is registered and supported here. The server checks the rule again.
   */
  isActionEnabled(action: CustomActionDefinition): boolean {
    return this.clientMethods.unavailableReason(action.requiresClient) === null
      && parseSelectionRule(action.selectionRule)(this.selection().map(r => r.id).length);
  }

  /**
   * Why an action is disabled regardless of the selection, translated, for its tooltip: its required
   * client method is missing or unsupported in this browser (Q9). Null when nothing stands in the way.
   */
  actionUnavailableReason(action: CustomActionDefinition): string | null {
    const key = this.clientMethods.unavailableReason(action.requiresClient);
    return key === null ? null : this.lang.t(key);
  }

  constructor() {
    effect(() => {
      const qId = this.queryId();
      const pId = this.parentId();
      const pType = this.parentType();
      // Only the query id is required. Requiring a parent here is what made a standalone grid
      // silently render nothing.
      if (qId) {
        if (untracked(() => this.moveWithinView(qId, pId, pType))) return;
        this.loadData(qId, pId, pType);
      } else {
        // No query id at all. `loading` starts true, so without this the component would spin
        // forever instead of saying anything.
        this.loading.set(false);
      }
    });

    // Separate effect, so the token drives the cheap refresh and never the full metadata reload.
    // `first` skips the initial run: the effect above has already fetched, and reacting to the
    // token's starting value would double-fetch on mount.
    //
    // The server's refreshQuery is matched per key, against the counter last seen for it (#319):
    // reading tokenFor re-runs this effect on ANY key's bump, so reacting to the run alone
    // re-fetched every grid for every refresh. A key seen for the first time -- on mount, or once
    // the query resolves and its id and alias are known -- is a baseline, never a refresh: the
    // service is app-wide and its counters outlive the grids.
    let first = true;
    let lastReloadToken: unknown;
    const seen = new Map<string, number>();
    effect(() => {
      const reloadToken = this.reloadToken();
      const query = this.query();

      let refreshed = false;
      for (const key of [this.queryId(), query?.id, query?.alias]) {
        if (!key) continue;
        const token = this.queryRefresh.tokenFor(key);
        const last = seen.get(key.toLowerCase());
        if (last !== undefined && token > last) refreshed = true;
        seen.set(key.toLowerCase(), token);
      }

      const hostRequested = !first && !Object.is(reloadToken, lastReloadToken);
      lastReloadToken = reloadToken;
      first = false;

      if (refreshed || hostRequested) untracked(() => this.reload());
    });

    // A new search term must refetch even when page, perPage and sort are unchanged — the
    // datatable dedupes reloads by exactly that triple, and a new fetch identity is what resets
    // its dedupe key. Skipping the first run keeps mount to a single request.
    //
    // ⚠️ A new term also CLEARS the selection (#460 M15, D17 addendum), on both surfaces — the card
    // and the query-list page — and in both transports. Reconciling it with the new rows was the
    // alternative and was rejected: the grid only ever holds one page, so a ticked row that is merely
    // on another page of the searched result would be indistinguishable from one the search excluded,
    // and a bulk Delete would then act on rows the user can no longer see. Clearing keeps the
    // "N selected" chip equal to what is ticked on screen, exactly as the soft-deletion mode does.
    let firstSearch = true;
    effect(() => {
      this.search();
      if (firstSearch) { firstSearch = false; return; }
      untracked(() => {
        this.selection.set([]);
        this.onSearchChanged();
      });
    });

    // New preset (URL) filters: swap them for the previous preset, keep the user's own column
    // filters on other columns, back to page 1. Skips the first run — loadData applies the initial set.
    let firstPreset = true;
    effect(() => {
      const presetFilters = this.presetFilters();
      if (firstPreset) { firstPreset = false; return; }
      untracked(() => {
        const next = applicablePresetFilters(presetFilters, this.entityType());
        // A URL parameter that names no attribute (a query view's own state, #819's `?shared=1`) leaves the
        // applied filters as they were: the same rows, so nothing to fetch and no selection to drop.
        if (JSON.stringify(next) === JSON.stringify(this.appliedPresetFilters())) return;
        const previous = new Set(this.appliedPresetFilters().map(f => f.name));
        const replaced = new Set(next.map(f => f.name));
        this.appliedPresetFilters.set(next);
        this.filters.set([...this.filters().filter(f => !previous.has(f.name) && !replaced.has(f.name)), ...next]);
        const kept = Object.entries(this.datatableFilters()).filter(([name]) => !previous.has(name) && !replaced.has(name));
        this.datatableFilters.set({ ...Object.fromEntries(kept), ...toDatatableFilters(next) });
        this.selection.set([]);
        this.onFilterChanged();
      });
    });

    // A list that stops being selectable (#467, R1) — a page withholding the last counting action,
    // the recycle bin — drops its selection: nothing could act on it, and the chip would vanish
    // with ticked rows still behind it.
    effect(() => {
      if (this.selectionMode() === 'none' && untracked(() => this.selection().length))
        untracked(() => this.selection.set([]));
    });

    // A different soft-deletion mode is a different result set: page 1, fresh fetch identity. The
    // selection is dropped too — ids ticked in the recycle bin are not rows of the live list.
    let firstDeleted = true;
    effect(() => {
      this.effectiveDeleted();
      if (firstDeleted) { firstDeleted = false; return; }
      untracked(() => {
        this.selection.set([]);
        this.onFilterChanged();
      });
    });

    // `[live]` flipped on a loaded grid: swap the transport, keeping page and sort. Skips the first run —
    // loadData picks the transport for the initial value.
    let firstLive = true;
    effect(() => {
      this.live();
      if (firstLive) { firstLive = false; return; }
      untracked(() => {
        const query = this.query();
        if (!query || this.hasExternalData()) return;
        this.disposeLive();
        this.fetchFn.set(this.makeFetch(query, this.parentId(), this.parentType()));
      });
    });

    inject(DestroyRef).onDestroy(() => this.disposeLive());
  }

  /** The query id `loadData` was last asked for. */
  private loadedQueryId: string | null = null;

  /**
   * A new parent under a view that keeps the parent as its own state (#819: the open folder): the same list
   * at another place, so the query, its type, rights and actions stay, and the view stays drawn. Only the
   * fetch changes, and the selection, which named the old place's rows. False when the grid must load
   * instead: another query, a load still running or failed, or no such view.
   */
  private moveWithinView(queryId: string, parentId: string, parentType: string): boolean {
    const query = this.query();
    if (this.loading() || this.loadedQueryId !== queryId || !query || !this.activeView()?.ownsParentScope) return false;
    this.disposeLive();
    this.selection.set([]);
    this.fetchFn.set(this.makeFetch(query, parentId, parentType));
    return true;
  }

  /** The live subscription of the query loaded now, while the grid is live. */
  private liveSession: LiveGridSession | null = null;

  private disposeLive(): void {
    this.liveSession?.dispose();
    this.liveSession = null;
    this.liveFailed.set(false);
  }

  /**
   * A pushed page: re-fetch through the datatable, which lands in the live fetch and is served from
   * memory. Through `reload()` rather than a new `[fetch]` identity, so page, sort and scroll stay.
   */
  private onLivePush(): void {
    const datatable = this.datatable();
    if (datatable && this.fetchFn()) datatable.reload();
  }

  /**
   * A live subscription error (defect 4): clear the rows — a stale page must never stay up looking current
   * — and say why. Not retried: `unavailable` (unknown, forbidden, not live, missing parent — one answer),
   * `invalid`, `limit` and `failed` would answer the same again, and a socket-level failure (4429, a
   * repeated 4401) is the socket's to surface. No HTTP fallback either: `unavailable` is the same answer
   * `/execute` gives as a 404, and an app stream's rows exist only on the socket.
   */
  private onLiveError(error: LiveErrorEvent): void {
    this.liveFailed.set(true);
    this.errorMessage.set(error.code === 'unavailable'
      ? (this.lang.t('spark.query.unavailable', 'This list is not available.'))
      : (error.message || this.lang.t('common.unexpectedError', 'An unexpected error occurred')));
    this.resultCount.set(0);
    this.loadedIds.set(new Set());
    this.onLivePush();
    // One error channel for both transports (#268 M6): a host listening to (error) hears a live failure the
    // way it hears an /execute failure, with the status /execute would have answered.
    this.error.emit(new HttpErrorResponse({
      status: LIVE_ERROR_STATUS[error.code] ?? 500,
      statusText: error.code,
      error: { error: error.message, code: error.code },
    }));
  }

  /**
   * Re-run the query, keeping the current page, sort and scroll position.
   *
   * Data-level on purpose: it re-seeds the fetch closure and nothing else. For a definition
   * change — new columns, a renamed query — the inputs themselves must change; that is the
   * expensive path. Inert when rows come from the host: there is nothing here to re-run.
   *
   * Through the datatable's own `reload()` (mintplayer-ng-bootstrap#407), which re-queries the
   * current page and coalesces calls within a microtask. Swapping the `[fetch]` identity, the only
   * way before it existed, also disarmed the datatable's reload dedupe. The swap stays as the
   * fallback while the datatable is not rendered (loading), where a fresh closure is what counts.
   */
  reload(options?: { resetPage?: boolean }): void {
    if (this.hasExternalData()) return;
    const q = this.query();
    if (!q) return;
    // A view (#819) draws instead of the datatable, and fetches itself when the token moves.
    if (untracked(() => this.activeView())) {
      this.viewReloads.update(n => n + 1);
      return;
    }

    const datatable = this.datatable();
    if (datatable && this.fetchFn()) datatable.reload(options);
    else this.fetchFn.set(this.makeFetch(q, this.parentId(), this.parentType()));
  }

  private onSearchChanged(): void {
    if (this.hasExternalData()) return;
    // Back to page 1: the old page number means nothing against a different result set.
    this.page.set(1);
    this.reload();
  }

  /**
   * Replaces the fetched columns only when they actually differ.
   *
   * Columns ship **once per result**, so every page fetch returns an identical set. Assigning it
   * unconditionally wrote a new array of new objects into the signal each time, re-rendering every
   * header and re-evaluating every `*bsDatatableColumn` input for no change in content.
   *
   * Compared by serialized value rather than by reference: the objects are freshly deserialized from
   * JSON on every response, so reference equality is always false and would defeat the check. A
   * dozen small objects per fetch is nothing beside the request that produced them.
   *
   * ⚠️ This was written believing it fixed a panel-teardown bug (#431 F7). Measured in a browser: it
   * does not. The columns were already identical on every fetch, so the guard hits every time and the
   * teardown had another cause entirely. Kept because avoiding a pointless re-render of every header
   * on every page is worth having on its own — but it is an optimization, not a fix, and the F7
   * question remains open.
   */
  private setFetchedColumns(columns: QueryColumn[]): void {
    const current = this.fetchedColumns();
    if (current.length === columns.length && JSON.stringify(current) === JSON.stringify(columns)) return;

    this.fetchedColumns.set(columns);
  }

  /**
   * The per-column filters currently applied (#431).
   *
   * Read inside `makeFetch`'s closure, like `search`, so a change refetches by producing a new fetch
   * identity rather than by being captured.
   */
  private readonly filters = signal<QueryColumnFilter[]>([]);

  /**
   * The value source behind every column's panel.
   *
   * ⚠️ **Referentially stable, and that is the whole point.** It reads `filters()` when the datatable
   * *calls* it, not when it is built — so it always sees the current filters while never changing
   * identity.
   *
   * This was a `computed` first, on the reasoning that it had to close over the current filters
   * because `DistinctsRequest` carries only `{ column, search, signal }`. That was wrong, and the way
   * it was wrong is worth keeping: a new identity reassigns `[distincts]` on the element, and the
   * component aborts the in-flight request and bumps a generation counter — so a response already on
   * its way is discarded as stale and the list renders empty over a perfectly good answer.
   *
   * Reading the signal at call time removes the race entirely and is simpler besides.
   *
   * The asked-for column's own filter is excluded: a panel must offer the values you could still
   * pick, not only the ones you already picked.
   */
  /**
   * The last complete distinct list seen per column, for translating a `< none >` selection.
   *
   * ⚠️ Only stored when the server reported the list was NOT truncated (`hasMore === false`). The
   * translation below is the complement of what is listed, so a partial list would exclude the wrong
   * set — and silently, which is the failure mode this whole feature exists to remove.
   */
  private readonly completeDistincts = new Map<string, unknown[]>();

  protected readonly distinctsFn: DatatableDistincts = async request => {
    const queryId = this.query()?.id;
    if (!queryId) return null;

    // Read at call time — never captured.
    const others = this.filters().filter(f => f.name !== request.column);

    // The server's shape IS the datatable's shape, so there is nothing to map.
    // The grid's own search too (#460 M15), read at call time like the filters: the values are
    // drawn from the rows the searched grid shows, not from the whole query.
    const querySearch = this.search() || undefined;
    const parentId = this.parentId();
    const parentType = this.parentType();
    const result = await this.sparkService.getDistinctValues(queryId, request.column, {
      search: request.search,
      querySearch,
      columns: others,
      parentId,
      parentType,
      deleted: this.effectiveDeleted(),
      // The same parent mode as the grid's own fetch (#460), and under the same condition.
      parentDeleted: this.parentDeleted() && parentId && parentType ? 'include' : undefined,
    });

    // A searched list is a subset by construction, so it is never a basis for a complement — and
    // that holds for the grid's search as much as for the panel's own.
    if (result && !result.hasMore && !request.search && !querySearch)
      this.completeDistincts.set(request.column, result.matching.map(v => v.value));
    else
      this.completeDistincts.delete(request.column);

    return result;
  };

  /**
   * The datatable's `filters` model, bound both ways. Down: preset (URL) filters and a query switch
   * reach the panels as ticks (ng-bootstrap 22.35 applies an outside write in place, without echoing
   * it through `filtersChange`). Up: {@link onFiltersChange} keeps the last reported model, to tell
   * which columns a change touched.
   */
  protected readonly datatableFilters = signal<DatatableFilters>({});

  /**
   * The datatable's `filters` model changed (ng-bootstrap 22.30, #448): translates each column it
   * touched into the wire shape. The datatable itself goes back to page 1 and refetches, after this
   * handler has run (it emits first and reloads in a microtask), so the fetch reads the new filters.
   *
   * Only the touched columns: an untouched column keeps its wire filter as it is, which matters for
   * a preset whose wire form (say the `< none >` complement) the model's values shape does not hold.
   * Every entry is the values shape: the panel only ever calls `ctx.apply(...)`, and comparison mode
   * is never declared.
   */
  protected onFiltersChange(change: DatatableFilters | null): void {
    const next = change ?? {};
    const previous = this.datatableFilters();
    this.datatableFilters.set(next);
    for (const column of new Set([...Object.keys(previous), ...Object.keys(next)])) {
      const filter = next[column];
      if (JSON.stringify(filter) === JSON.stringify(previous[column])) continue;
      this.setColumnFilter(column, filter?.values ?? [], filter?.inverse ?? false);
    }
    // A different result set (#467, D19): the selection survives paging, never a new filter.
    this.selection.set([]);
  }

  /**
   * One column's selection in the wire shape. `inverse` is a flag in the model and two arrays on the
   * wire — the translation is this method's whole job.
   */
  private setColumnFilter(column: string, values: unknown[], inverse: boolean): void {
    const next = this.filters().filter(f => f.name !== column);

    if (values.length > 0) {
      // ⚠️ `< none >` cannot be asked for directly. The server compares against the index term, and
      // RavenDB gives a field the document never wrote NO term at all — so `Col == null` matches a
      // field written as JSON null but NOT one that is absent, while `Col != null` puts the absent row
      // with the rows that HAVE a value. Both rows render blank, the panel offers one entry for the
      // pair, and no predicate selects that pair. Measured in AbsentVersusNullFieldTests.
      //
      // The complement is expressible, though: "none of the real values" catches absent and null
      // alike. So a selection containing the null entry is sent as an exclusion of everything NOT
      // selected, which is exactly the same set and needs no server change.
      const complete = this.completeDistincts.get(column);
      const selectsNone = values.some(v => v === null || v === undefined);

      if (selectsNone && !inverse && complete) {
        const unselected = complete.filter(v =>
          v !== null && v !== undefined && !values.some(s => s === v));

        // Everything is selected, so the filter narrows nothing — drop it rather than sending an
        // empty exclusion, which would read as "exclude nothing" only by accident.
        if (unselected.length > 0)
          next.push({ name: column, excludes: unselected });
      } else {
        next.push(inverse
          ? { name: column, excludes: values }
          : { name: column, includes: values });
      }
    }

    this.filters.set(next);
  }

  /**
   * Back to page 1 and a forced re-fetch.
   *
   * Both halves matter: the old page number means nothing against a different result set, and the
   * datatable dedupes reloads by `(page, perPage, sort)` — none of which a filter changes — so
   * without forcing it the request is silently never made. `resetPage` makes the datatable fetch
   * page 1 itself: the page binding reaches it only on the next change detection, after the
   * reload already fetched.
   */
  private onFilterChanged(): void {
    if (this.hasExternalData()) return;
    this.page.set(1);
    this.reload({ resetPage: true });
  }

  /**
   * Runs a custom action on the selection — or on `rowIds` when given (the row menu), which leaves
   * the checkbox selection untouched.
   */
  async onCustomAction(action: CustomActionDefinition, rowIds?: string[]): Promise<void> {
    const message = confirmationText(action, rowIds?.length ?? this.selection().length);
    if (message && !confirm(message)) return;
    try {
      // The sub-query's container travels with the action (#327). Without it an action invoked
      // from a company's Cars tab could not tell it was on a company's page at all — the grid knew
      // (it filters the rows by that parent) and simply dropped the fact on the way out.
      //
      // Sent as parentId/parentType, NOT as the `parent` argument: that one means an object of this
      // action's OWN type and is loaded under it server-side, so handing it a Company id for a Car
      // action refuses — correctly, and confusingly.
      const pId = this.parentId();
      const pType = this.parentType();
      await this.sparkService.executeCustomAction(
        this.entityType()!.id,
        action.name,
        undefined,
        rowIds ?? this.selection().map(r => r.id),
        pId && pType ? { id: pId, type: pType } : undefined,
        // The query too: the server re-runs it narrowed to these ids, so the action receives the
        // rows this grid rendered rather than a re-derivation from documents.
        this.query()?.id);
      this.customActionExecuted.emit({ action });
      if (action.refreshOnCompleted) this.reload();
    } catch (e) {
      // The envelope's reason (and, for a 429, when to try again); the HTTP message only when the server sent none.
      this.errorMessage.set(describeSparkError(e, this.lang, (e as HttpErrorResponse)?.message || this.lang.t('common.actionFailed', 'Action failed')));
    }
  }

  private reportError(err: HttpErrorResponse): void {
    this.errorMessage.set(this.describe(err));
    this.error.emit(err);
  }

  /**
   * A 404 is deliberately generic.
   *
   * `Endpoints/Queries/Get.cs` answers 404 with byte-identical bodies for "no such query" and
   * "you may not see it", so existence is not disclosed (security audit M-3). The component
   * therefore genuinely cannot tell them apart, and both "Not found" and "Access denied" would be
   * a guess — one of them leaking, the other misleading.
   */
  private describe(err: HttpErrorResponse): string {
    if (err?.status === 404) {
      return this.lang.t('spark.query.unavailable', 'This list is not available.');
    }
    return err?.error?.error || err?.message
      || this.lang.t('common.unexpectedError', 'An unexpected error occurred');
  }

  private async loadData(queryId: string, parentId: string, parentType: string): Promise<void> {
    this.loadedQueryId = queryId;
    this.loading.set(true);
    this.errorMessage.set(null);
    this.fetchFn.set(null);
    // The previous query's subscription: its pushes must not land on the next query's rows.
    this.disposeLive();
    // Reset everything derived from the previous query, not just the fetch. Leaving
    // `entityType`/`canRead` behind let a failed reload build a row link out of the PREVIOUS type
    // and the previous permission.
    this.query.set(null);
    this.entityType.set(null);
    this.canRead.set(false);
    this.canCreate.set(false);
    this.permissions.set(null);
    this.customActions.set([]);
    this.defaultActions.set([]);
    this.resultCount.set(null);
    // Ids from the previous query are meaningless against the next one, and would be POSTed as
    // though they belonged to it.
    this.selection.set([]);
    // A filter belongs to the query it was applied to. Surviving a query switch would POST it
    // against the next query, where the column may not exist or may mean something else entirely.
    this.filters.set([]);
    this.datatableFilters.set({});
    // The previous query's columns too: the new datatable would otherwise size its columns from
    // them against the new query's first page, and keep those widths for column names that no
    // longer exist (see the row-actions column in the template).
    this.fetchedColumns.set([]);
    try {
      const [resolvedQuery, entityTypes] = await Promise.all([
        this.sparkService.getQuery(queryId),
        this.sparkService.getEntityTypes(),
      ]);

      this.query.set(resolvedQuery);
      // Before the first fetch, so a hydrating grid draws the server's cells on its first pass; the
      // fetched result's columns replace them, narrowing a custom query's sort and filter flags (D13).
      this.setFetchedColumns(resolvedQuery?.resultColumns ?? []);
      this.allEntityTypes.set(entityTypes);

      const et = this.resolveEntityType(resolvedQuery, entityTypes);
      this.entityType.set(et);
      // The host's preset (URL) filters, now that the type can validate them. Untracked: this runs
      // inside the loading effect, and a preset change has its own cheaper path (see the constructor).
      const preset = applicablePresetFilters(untracked(() => this.presetFilters()), et);
      this.appliedPresetFilters.set(preset);
      this.filters.set([...preset]);
      this.datatableFilters.set(toDatatableFilters(preset));
      if (et) {
        const [permissions, actions] = await Promise.all([
          this.sparkService.getPermissions(et.id),
          this.sparkService.getCustomActions(et.id),
        ]);
        this.canRead.set(permissions.canRead);
        this.canCreate.set(permissions.canCreate);
        this.permissions.set(permissions);
        // 'query', not 'list'. The server model has always documented "detail" | "query" |
        // "both"; a filter testing for a value nothing emits renders the action NOWHERE.
        this.customActions.set(filterQueryActions(actions));
        this.defaultActions.set(defaultQueryActions(actions));
      } else if (resolvedQuery) {
        // Said out loud: with no entity type there are no permissions and no actions to ask for, and
        // a grid that silently offers nothing reads exactly like "this type has no actions" (M15).
        console.warn(`[spark] Query '${resolvedQuery.name}' names entity type '${resolvedQuery.entityType ?? resolvedQuery.source}', `
          + 'which resolves to no type in /spark/types; the grid offers no actions and no row links.');
      }

      const initial = initialGridSettings(resolvedQuery);
      this.page.set(initial.page);
      this.perPage.set(initial.perPage);
      this.sortColumns.set(initial.sortColumns);
      // The datatable drives paging/sorting via [(page)]/[(perPage)]/[(sortColumns)] and calls fetchFn per page. Virtual
      // scrolling is just the [virtualScroll] template flag.
      // `resolvedQuery`, not the computeds: the query signal is set above, but reading a computed here
      // would depend on signal-read ordering inside an async method. `makeFetch` picks HTTP or live.
      if (this.data() === null) {
        this.fetchFn.set(this.makeFetch(resolvedQuery, parentId, parentType));
      }

      this.loadLookupReferenceOptions();
    } catch (e) {
      this.fetchFn.set(null);
      this.reportError(e as HttpErrorResponse);
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * The query's entity type.
   *
   * The source-name fallback is not optional garnish: a `Database.*` query need not declare
   * `entityType`, and the sub-query grid — which matched on the declared name alone — rendered
   * those as an empty card with no columns, no rows and no error, while the identical query
   * rendered correctly as a page. Both grids are this one now, so there is one answer.
   */
  private resolveEntityType(query: SparkQuery | null, entityTypes: EntityType[]): EntityType | null {
    if (!query) return null;

    if (query.entityType) {
      return entityTypes.find(t =>
        t.name === query.entityType || t.alias === query.entityType?.toLowerCase()) ?? null;
    }

    const sourceName = extractSourceName(query.source);
    const singular = singularize(sourceName);
    // `name + 's'` because the "-es" rule over-strips (Vehicles -> "Vehicl", Roles -> "Rol"); the
    // page resolver in spark-query-list has always matched this way.
    return entityTypes.find(t =>
      t.name === sourceName || t.name === singular || t.name + 's' === sourceName || t.clrType?.endsWith(singular)) ?? null;
  }

  /** The datatable's `[fetch]`: over `/spark/live` when the grid is live (see {@link live}), else HTTP. */
  private makeFetch(query: SparkQuery, parentId: string, parentType: string): DatatableFetch<QueryResultItem> {
    return this.liveWanted(query) && this.data() === null
      ? this.makeLiveFetch(query, parentId, parentType)
      : this.makeHttpFetch(query, parentId, parentType);
  }

  /**
   * The `/execute` body for one datatable request — the same for HTTP and live. Read at call time, so
   * what forces a refetch is the fetch identity `reload()` creates, not the value captured when the
   * closure was built.
   */
  private requestFor(req: DatatableFetchRequest, parentId: string, parentType: string) {
    return {
      sortColumns: req.sortColumns,
      skip: (req.page - 1) * req.perPage,
      take: req.perPage,
      search: this.search() || undefined,
      columns: this.filters(),
      parentId, parentType,
      // Only when set, so a plain grid's request body is exactly what it was before #460.
      ...(this.effectiveDeleted() ? { deleted: this.effectiveDeleted() } : {}),
      // A deleted parent (#460) is resolved including deleted rows; its children keep `deleted`.
      ...(this.parentDeleted() && parentId && parentType ? { parentDeleted: 'include' as const } : {}),
    };
  }

  /**
   * One page as the datatable takes it, recording what the chrome reads off a result: count, columns,
   * the result's withheld actions, the ids on screen.
   */
  private toPage(r: QueryResult) {
    this.applyPage(r.items ?? [], r.totalItems, r.columns, r.disabledActions, r.notifications);
    // What a server render's seeded page 1 hands to the client's `onPageLoad`; JSON, as it is transferred.
    const extra: PageExtra = { columns: r.columns ?? [], disabledActions: r.disabledActions ?? [], notifications: r.notifications ?? [] };
    return {
      data: r.items ?? [],
      totalRecords: r.totalItems,
      extra: extra as unknown as DatatableFetchResponse["extra"],
    };
  }

  private applyPage(
    items: QueryResultItem[],
    totalItems: number,
    columns: QueryColumn[] | undefined,
    disabledActions: string[] | undefined,
    notifications: PageNotification[] | undefined,
  ): void {
    this.errorMessage.set(null);
    this.resultCount.set(totalItems);
    // Columns come from the server, not from the entity type: it decides the query surface
    // (ShowedOn.Query) and is the same place the sort-column allow-list is checked. The query's
    // `resultColumns` drew them already; the result is authoritative for the flags.
    // ?? [] because a malformed or older response must render an empty grid, not throw inside a
    // computed — where the stack points at the column filter and not at the response that lacked them.
    this.setFetchedColumns(columns ?? []);
    // Per-result, so it is re-read on every page rather than latched from the first.
    this.disabledActions.set(disabledActions ?? []);
    // What the hook said beside it (#735), re-read per result too.
    this.notifications.set(notifications ?? []);
    // Paged: the page shown. Virtual scroll keeps every block it fetched reachable by scrolling.
    const ids = items.map(item => item.id);
    this.loadedIds.set(this.isVirtualScrolling() ? new Set([...this.loadedIds(), ...ids]) : new Set(ids));
  }

  /**
   * Live: the request goes to this grid's {@link LiveGridSession} — subscribed on the first fetch, sent as
   * an `update` when it changes, answered from the latest push when it does not. After an error every fetch
   * is an empty page and the error stays shown.
   */
  private makeLiveFetch(query: SparkQuery, parentId: string, parentType: string): DatatableFetch<QueryResultItem> {
    const session = this.liveSession ??= new LiveGridSession(this.liveService, () => this.onLivePush(), e => this.onLiveError(e));
    return async (req) => {
      const options = this.requestFor(req, parentId, parentType);
      const request: LiveQueryRequest = {
        queryId: query.id,
        // The wire shape `SparkService.executeQuery` sends.
        sortColumns: options.sortColumns?.length
          ? options.sortColumns.map(c => ({ property: c.property, direction: c.direction === 'descending' ? 'desc' : 'asc' }))
          : undefined,
        skip: options.skip,
        take: options.take,
        search: options.search,
        columns: options.columns.length ? options.columns : undefined,
        parentId: options.parentId || undefined,
        parentType: options.parentType || undefined,
        deleted: options.deleted,
        parentDeleted: options.parentDeleted,
      };
      const result = await session.fetch(request);
      if (!result) {
        this.resultCount.set(0);
        this.loadedIds.set(new Set());
        return { data: [], totalRecords: 0 };
      }
      return this.toPage(result);
    };
  }

  private makeHttpFetch(query: SparkQuery, parentId: string, parentType: string): DatatableFetch<QueryResultItem> {
    return (req) => this.sparkService.executeQuery(query.id, this.requestFor(req, parentId, parentType))
      .then(r => this.toPage(r))
      .catch((e: HttpErrorResponse) => {
      // Report before returning the empty page, or a failed fetch is indistinguishable from a
      // query that legitimately has no rows.
      this.reportError(e);
      this.resultCount.set(0);
      return { data: [], totalRecords: 0 };
    });
  }

  private async loadLookupReferenceOptions(): Promise<void> {
    // Over ALL columns, not just the drawn ones: an undrawn column's value can still be rendered
    // by a renderer reading it as a sibling, and it would resolve to a raw key without its options.
    this.lookupReferenceOptions.set(await this.gridRenderers.loadLookupOptions(this.allColumns()));
  }

  /**
   * The underlying value a custom renderer receives, which is not the printable one.
   *
   * A projection is flat, so this is the cell's own value rather than a display string. It is
   * deliberately not the attribute-shaped `rendererValue`: a query row has no nested object to
   * fall back to, and reaching for one would hand every renderer `undefined`.
   */
  rendererValueFor(item: QueryResultItem, column: QueryColumn): unknown {
    return cellValue(valueFor(item, column.name));
  }

  getColumnRendererComponent(column: QueryColumn): Type<any> | null {
    return this.gridRenderers.columnComponentFor(column);
  }

  /** The renderer's optional filter-label override for this column, or null for the server text. */
  filterLabelFor(column: QueryColumn): ((value: unknown) => string) | null {
    return this.gridRenderers.filterLabelFor(column);
  }

  getColumnRendererInputs(component: Type<any>, item: QueryResultItem, column: QueryColumn): Record<string, any> {
    return this.gridRenderers.columnInputsFor(component, item, column);
  }
}

/**
 * Wire filters as the datatable's `filters` model, so a preset shows as ticks in its column's panel.
 * `excludes` is the inverse; a filter carrying both (never sent by the grid) shows its exclusions.
 * The cast is sound: wire values are parsed JSON (a URL preset, a server answer).
 */
function toDatatableFilters(filters: readonly QueryColumnFilter[]): DatatableFilters {
  type Values = DatatableFilters[string]['values'];
  return Object.fromEntries(filters.map(f => [f.name, { values: [...(f.excludes ?? f.includes ?? [])] as Values, inverse: !!f.excludes }]));
}

function extractSourceName(source: string): string {
  const dotIndex = source.indexOf('.');
  return dotIndex >= 0 ? source.substring(dotIndex + 1) : source;
}

/**
 * Enough English to map a query source onto a type name — `Cars` to `Car`, `People` to `Person`.
 *
 * Deliberately a small table plus three suffix rules rather than a library: it runs against type
 * names the application itself chose, and a wrong guess costs nothing, since the caller falls
 * through to matching the plural and the CLR type name.
 */
function singularize(plural: string): string {
  const irregulars: Record<string, string> = {
    'People': 'Person',
    'Children': 'Child',
    'Men': 'Man',
    'Women': 'Woman',
  };
  if (irregulars[plural]) return irregulars[plural];
  if (plural.endsWith('ies')) return plural.slice(0, -3) + 'y';
  if (plural.endsWith('es')) return plural.slice(0, -2);
  if (plural.endsWith('s')) return plural.slice(0, -1);
  return plural;
}
