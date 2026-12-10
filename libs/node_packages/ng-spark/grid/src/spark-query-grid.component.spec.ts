import { Component, inject, input } from '@angular/core';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, expect, it, vi, beforeEach } from 'vitest';

import { BsDatatableComponent } from '@mintplayer/ng-bootstrap/datatable';
import { By } from '@angular/platform-browser';
import { SparkQueryGridComponent } from './spark-query-grid.component';
import { SparkService, SparkLanguageService, SparkLiveService } from '@mintplayer/ng-spark/services';
import { Observable, Subject } from 'rxjs';
import { SPARK_ATTRIBUTE_RENDERERS } from '@mintplayer/ng-spark/renderers';
import { SparkClientMethodRegistry, SparkQueryRefreshService } from '@mintplayer/ng-spark/client-operations';
import { SparkQueryRowAction, SparkQueryView, SparkQueryViewContext, withQueryRowActions, withQueryViews } from '@mintplayer/ng-spark/panels';
import { provideSpark } from '@mintplayer/ng-spark';
import { EntityType, QueryResultItem, ShowedOn, SparkQuery } from '@mintplayer/ng-spark/models';
import { settle } from '../../src/test-utils';

/**
 * These carry over from the two components this one replaces. They are not fresh coverage: each
 * pins a bug that was fixed once and drifted — the first-column link gate, permission state
 * surviving a failed reload, a swallowed fetch failure, renderer input filtering.
 */

const personType: EntityType = {
  id: 't-person',
  name: 'Person',
  alias: 'person',
  clrType: 'Test.Person',
  attributes: [
    {
      id: 'a-first', name: 'FirstName', dataType: 'string',
      isReadOnly: false, isRequired: false,
      order: 1, showedOn: ShowedOn.Query | ShowedOn.PersistentObject,
    } as any,
    {
      id: 'a-internal', name: 'Internal', dataType: 'string',
      isReadOnly: false, isRequired: false,
      order: 2, showedOn: ShowedOn.None,
    } as any,
    {
      id: 'a-detail-only', name: 'DetailOnly', dataType: 'string',
      isReadOnly: false, isRequired: false,
      order: 3, showedOn: ShowedOn.PersistentObject,
    } as any,
  ],
} as any;

const allPeopleQuery: SparkQuery = {
  id: 'q-all',
  name: 'AllPeople',
  source: 'Database.People',
  alias: 'allpeople',
  entityType: 'Person',
  sortColumns: [],
  renderMode: 'Standard',
} as any;

// The shape the server sends: columns once, then id + values per row (#327 M4).
const sampleColumns = [
  { name: 'FirstName', dataType: 'string', order: 1 } as any,
];

const samplePage = {
  columns: sampleColumns,
  items: [{ id: 'people/1', breadcrumb: 'Alice', values: [{ key: 'FirstName', value: 'Alice' }] } as any],
  totalItems: 1,
};

/**
 * The real SparkLanguageService fetches `/spark/culture` on construction, and vitest rejects
 * unhandled requests.
 */
const langStub = { t: (k: string) => k, resolve: (v: any) => (typeof v === 'string' ? v : v?.en ?? '') };

function makeService(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    getEntityTypes: vi.fn().mockResolvedValue([personType]),
    getQueries: vi.fn().mockResolvedValue([allPeopleQuery]),
    getQuery: vi.fn().mockResolvedValue(allPeopleQuery),
    getPermissions: vi.fn().mockResolvedValue({ canQuery: true, canRead: true, canCreate: true, canEdit: true, canDelete: true }),
    getCustomActions: vi.fn().mockResolvedValue([]),
    executeQuery: vi.fn().mockResolvedValue(samplePage),
    executeCustomAction: vi.fn().mockResolvedValue(undefined),
    getLookupReference: vi.fn().mockResolvedValue({ values: [] }),
    getDistinctValues: vi.fn().mockResolvedValue({ matching: [], remaining: [], hasMore: false }),
    ...overrides,
  } as any;
}

async function setup(overrides: Partial<Record<string, unknown>> = {}, inputs: Record<string, unknown> = {}, renderers: any[] = []) {
  const service = makeService(overrides);
  TestBed.configureTestingModule({
    providers: [
      provideNoopAnimations(),
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: SparkService, useValue: service },
      { provide: SparkLanguageService, useValue: langStub },
      { provide: SPARK_ATTRIBUTE_RENDERERS, useValue: renderers },
    ],
  });
  const fixture: ComponentFixture<SparkQueryGridComponent> = TestBed.createComponent(SparkQueryGridComponent);
  fixture.componentRef.setInput('queryId', 'q-all');
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  await settle(fixture);
  return { fixture, c: fixture.componentInstance, service };
}

describe('SparkQueryGridComponent', () => {
  beforeEach(() => TestBed.resetTestingModule());

  it('resolves the query and its entity type from the declared entityType name', async () => {
    const { c, service } = await setup();

    expect(service.getQuery).toHaveBeenCalledWith('q-all');
    expect(c.query()?.id).toBe('q-all');
    expect(c.entityType()?.name).toBe('Person');
  });

  /**
   * The divergence that made this one component worth building. The sub-query grid matched on the
   * declared `entityType` alone, so a `Database.*` query without one rendered as an empty card —
   * no columns, no rows, no error — while the identical query rendered correctly as a page.
   */
  it('falls back to the source name when the query declares no entityType', async () => {
    const undeclared = { ...allPeopleQuery, entityType: undefined } as any;
    const { c } = await setup({ getQuery: vi.fn().mockResolvedValue(undeclared) });

    expect(c.entityType()?.name).toBe('Person');
  });

  it('hydrates canRead and canCreate from getPermissions', async () => {
    const { c } = await setup({
      getPermissions: vi.fn().mockResolvedValue({ canQuery: true, canRead: true, canCreate: false, canEdit: false, canDelete: false }),
    });

    expect(c.canRead()).toBe(true);
    expect(c.canCreate()).toBe(false);
  });

  it('executes the query on load and exposes the result count', async () => {
    const { c, service } = await setup();

    expect(service.executeQuery).toHaveBeenCalledOnce();
    expect(service.executeQuery.mock.calls[0][1].skip).toBe(0);
    expect(c.resultCount()).toBe(1);
  });

  it(`renders the columns the result declares, not the entity type's attributes`, async () => {
    // The column rule (ShowedOn.Query) lives on the server, which is also
    // where the sort-column allow-list is checked — so both now derive from one place.
    const { c } = await setup();

    expect(c.allColumns().map(col => col.name)).toEqual(['FirstName']);
  });

  it('isVirtualScrolling reflects the query renderMode', async () => {
    const virtual = { ...allPeopleQuery, renderMode: 'VirtualScrolling' } as any;
    const { c } = await setup({ getQuery: vi.fn().mockResolvedValue(virtual) });

    expect(c.isVirtualScrolling()).toBe(true);
  });

  it('passes the search term through to the query', async () => {
    const { fixture, service } = await setup();
    service.executeQuery.mockClear();

    fixture.componentRef.setInput('search', 'alice');
    fixture.detectChanges();
    await settle(fixture);

    expect(service.executeQuery).toHaveBeenCalled();
    expect(service.executeQuery.mock.calls.at(-1)![1].search).toBe('alice');
  });

  describe('search (#460 M15, D17 addendum)', () => {
    it('sends the search together with the sub-query parent', async () => {
      const { fixture, service } = await setup({}, { parentId: 'companies/1', parentType: 'Company' });
      service.executeQuery.mockClear();

      fixture.componentRef.setInput('search', 'ali');
      await settle(fixture);

      expect(service.executeQuery.mock.calls.at(-1)![1]).toEqual(expect.objectContaining({
        search: 'ali', parentId: 'companies/1', parentType: 'Company', skip: 0,
      }));
    });

    it('clears the selection when the search changes, so the chip counts what is on screen', async () => {
      const { fixture, c } = await setup();
      c.selection.set([{ id: 'people/1', values: [] } as QueryResultItem]);

      fixture.componentRef.setInput('search', 'bob');
      await settle(fixture);

      expect(c.selection()).toEqual([]);
    });

    it('lists a column filter\'s values from the searched rows only', async () => {
      const { fixture, c, service } = await setup({}, { parentId: 'companies/1', parentType: 'Company' });
      fixture.componentRef.setInput('search', 'ali');
      await settle(fixture);

      await (c as any).distinctsFn({ column: 'FirstName', search: 'x', signal: new AbortController().signal });

      expect(service.getDistinctValues).toHaveBeenCalledWith('q-all', 'FirstName', expect.objectContaining({
        search: 'x', querySearch: 'ali', parentId: 'companies/1', parentType: 'Company',
      }));
    });

    it('sends no grid search to the value list when there is none', async () => {
      const { c, service } = await setup();

      await (c as any).distinctsFn({ column: 'FirstName', search: '', filters: {}, params: undefined, signal: new AbortController().signal });

      expect(service.getDistinctValues.mock.calls.at(-1)![2].querySearch).toBeUndefined();
    });
  });

  describe('soft-deletion mode (#460)', () => {
    it('sends nothing for the default mode', async () => {
      const { service } = await setup();
      expect('deleted' in service.executeQuery.mock.calls[0][1]).toBe(false);
    });

    it('sends the recycle-bin mode, refetches on change and links rows with ?deleted', async () => {
      const { fixture, c, service } = await setup();
      service.executeQuery.mockClear();

      fixture.componentRef.setInput('deleted', 'only');
      fixture.detectChanges();
      await settle(fixture);

      expect(service.executeQuery).toHaveBeenCalled();
      expect(service.executeQuery.mock.calls.at(-1)![1].deleted).toBe('only');
      const link: HTMLAnchorElement | null = fixture.nativeElement.querySelector('a[href]');
      expect(link?.getAttribute('href')).toContain('deleted=only');
      expect(c.permissions()?.canRead).toBe(true);
    });

    it("links a row to its href without encoding the encoded id again, keeping ?deleted (#602)", async () => {
      const page = { ...samplePage, items: [{ ...samplePage.items[0], href: '/po/person/people%2F1/alice' }] };
      const { fixture } = await setup({ executeQuery: vi.fn().mockResolvedValue(page) }, { deleted: 'only' });

      const link: HTMLAnchorElement | null = fixture.nativeElement.querySelector('a[href]');
      // routerLink given the href string rendered /po/person/people%252F1/alice, a person who does not exist.
      expect(link?.getAttribute('href')).toBe('/po/person/people%2F1/alice?deleted=only');
      fixture.destroy();
    });

    it('a click anywhere on a recycle-bin row opens it, with ?deleted and the list as the return URL', async () => {
      const { fixture, c } = await setup({}, { deleted: 'only' });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const row = { id: 'people/1', values: [] } as QueryResultItem;
      const cell = document.createElement('td');

      (c as any).onRowClick({ row, rowIndex: 0, rowKey: 'people/1', originalEvent: new MouseEvent('click') });
      expect(navigate).toHaveBeenCalledWith(['/po', c.entityType()?.alias ?? c.entityType()?.id, 'people/1'], expect.objectContaining({
        queryParams: { deleted: 'only' },
        state: { sparkReturnUrl: TestBed.inject(Router).url },
      }));

      // A row with an href (#602) opens its canonical page, the query parameters added.
      const navigateByUrl = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      (c as any).onRowClick({ row: { ...row, href: '/po/person/people%2F1/ada' }, rowIndex: 0, rowKey: 'people/1', originalEvent: new MouseEvent('click') });
      expect(TestBed.inject(Router).serializeUrl(navigateByUrl.mock.calls[0][0] as any)).toBe('/po/person/people%2F1/ada?deleted=only');

      // A click on a control inside the row (a vote button, the link itself) is the control's.
      navigate.mockClear();
      const button = document.createElement('button');
      cell.appendChild(button);
      (c as any).onRowClick({ row, rowIndex: 0, rowKey: 'people/1', originalEvent: { target: button } });
      expect(navigate).not.toHaveBeenCalled();
      fixture.destroy();
    });

    it('treats exclude as the default', async () => {
      const { service } = await setup({}, { deleted: 'exclude' });
      expect('deleted' in service.executeQuery.mock.calls[0][1]).toBe(false);
    });
  });

  describe('where the rows come from', () => {
    /**
     * Bound `data` means the host owns the rows. A fetch here would be a second, contradictory
     * source, and `bs-datatable` resolves that by silently preferring `[fetch]`.
     */
    it('does not fetch when data is supplied', async () => {
      const { service } = await setup({}, { data: [] });

      expect(service.executeQuery).not.toHaveBeenCalled();
    });


    it('an empty array is "no rows", not "fetch for yourself"', async () => {
      const { c, service } = await setup({}, { data: [] });

      expect(service.executeQuery).not.toHaveBeenCalled();
      expect(c.fetchFn()).toBeNull();
    });
  });

  describe('failure', () => {
    it('renders a message and emits when the query cannot be resolved', async () => {
      const { fixture, c } = await setup({
        getQuery: vi.fn().mockRejectedValue({ status: 404 }),
      });

      expect(c.query()).toBeNull();
      expect(c.errorMessage()).toBeTruthy();
      expect(fixture.nativeElement.textContent).toContain('spark.query.unavailable');
    });

    /**
     * A 404 is both "no such query" and "you may not see it", answered with byte-identical bodies
     * so existence is not disclosed (audit M-3). A message naming either one would leak or mislead.
     */
    it('does not distinguish a missing query from a denied one', async () => {
      const { c } = await setup({ getQuery: vi.fn().mockRejectedValue({ status: 404 }) });

      expect(c.errorMessage()).toBe('spark.query.unavailable');
      expect(c.errorMessage()).not.toContain('denied');
      expect(c.errorMessage()).not.toContain('exist');
    });

    /**
     * Leaving these behind let a failed reload build a row link out of the PREVIOUS type and the
     * previous permission.
     */
    it('clears permission and type state when a reload fails', async () => {
      const getQuery = vi.fn().mockResolvedValue(allPeopleQuery);
      const { fixture, c } = await setup({ getQuery });
      expect(c.canRead()).toBe(true);

      getQuery.mockRejectedValue({ status: 404 });
      fixture.componentRef.setInput('queryId', 'q-other');
      fixture.detectChanges();
      await settle(fixture);

      expect(c.canRead()).toBe(false);
      expect(c.entityType()).toBeNull();
    });

    it('stops spinning when no query id is supplied', async () => {
      const { fixture, c } = await setup();
      fixture.componentRef.setInput('queryId', '');
      fixture.detectChanges();
      await settle(fixture);

      expect(c.loading()).toBe(false);
    });
  });

  describe('column renderer inputs (#241/#245)', () => {
    @Component({ selector: 'spec-full-column-renderer', standalone: true, template: '' })
    class FullColumnRenderer {
      value = input<any>();
      attribute = input<any>();
      options = input<Record<string, any>>();
      item = input<any>();
    }
    @Component({ selector: 'spec-value-only-renderer', standalone: true, template: '' })
    class ValueOnlyRenderer {
      value = input<any>();
    }

    const asDetailColumn = { name: 'Coverage', dataType: 'AsDetail', isArray: true, order: 1, rendererOptions: { bar: true } } as any;

    it(`a renderer receives the cell value, the row and the column's options`, async () => {
      const { c } = await setup();
      // A projection is flat: an AsDetail cell carries the child COUNT, not the children, because
      // a row deliberately drags no nested object graph across the wire.
      const row = { id: 'people/1', values: [{ key: 'Coverage', value: 3 }] } as QueryResultItem;

      const inputs = c.getColumnRendererInputs(FullColumnRenderer, row, asDetailColumn);
      expect(inputs['value']).toBe(3);
      expect(inputs['item']).toBe(row);
      expect(inputs['options']).toEqual({ bar: true });
    });

    it('a cell the row does not carry yields undefined rather than throwing', async () => {
      const { c } = await setup();
      const row = { id: 'people/1', values: [] } as QueryResultItem;

      expect(c.getColumnRendererInputs(FullColumnRenderer, row, asDetailColumn)['value']).toBeUndefined();
    });

    it('renderer declaring only value gets a filtered bag (pins the NgComponentOutlet undeclared-input throw)', async () => {
      const { c } = await setup();
      const row = { id: 'people/1', values: [{ key: 'FirstName', value: 'Alice' }] } as QueryResultItem;

      const inputs = c.getColumnRendererInputs(ValueOnlyRenderer, row, sampleColumns[0]);
      expect(Object.keys(inputs)).toEqual(['value']);
      expect(inputs['value']).toBe('Alice');
    });
  });

  describe('columns', () => {
    it('draws every column the result declares (#264: no shipped-but-hidden column)', async () => {
      const cols = [
        { name: 'Name', dataType: 'string', order: 1 },
        { name: 'IsPrivate', dataType: 'boolean', order: 2 },
      ] as any;
      const { c } = await setup({}, {
        data: [{ id: 'r/1', values: [{ key: 'Name', value: 'spark' }, { key: 'IsPrivate', value: true }] }],
        columns: cols,
      });

      expect(c.allColumns().map((x: any) => x.name)).toEqual(['Name', 'IsPrivate']);
    });

    it(`drops the previous query's columns as soon as another query starts loading`, async () => {
      // The datatable sizes its columns once, from the first render with rows. Columns left over
      // from the previous query would be the ones it measured, against the next query's rows.
      const { fixture, c, service } = await setup();
      expect(c.allColumns().map(col => col.name)).toEqual(['FirstName']);

      service.getQuery.mockReturnValue(new Promise(() => { /* still loading */ }));
      fixture.componentRef.setInput('queryId', 'q-other');
      fixture.detectChanges();
      await Promise.resolve();

      expect(service.getQuery).toHaveBeenLastCalledWith('q-other');
      expect(c.allColumns()).toEqual([]);
    });
  });

  describe('column labels', () => {
    it('labels each column by its translated header text, and passes the translated resize strings', async () => {
      // Without a column label the datatable named a column by its NAME: "Resize column
      // Created" under a header reading "Added".
      const t = vi.spyOn(langStub, 't').mockImplementation((k: string) =>
        k === 'common.resizeColumn' ? 'Kolom {column} aanpassen' : k === 'common.fitColumn' ? 'Aanpassen aan inhoud' : k);
      try {
        const { fixture } = await setup({}, {
          data: [{ id: 'r/1', values: [{ key: 'Created', value: '2026-10-07' }] }],
          columns: [{ name: 'Created', label: { en: 'Added' }, dataType: 'string', order: 1 }, { name: 'Plain', dataType: 'string', order: 2 }] as any,
        });
        const columns = (fixture.debugElement.query(By.directive(BsDatatableComponent)).componentInstance as BsDatatableComponent).columns();
        expect(columns.map(c => [c.name, c.label])).toEqual([['Created', 'Added'], ['Plain', 'Plain']]);

        const datatable = fixture.debugElement.query(By.directive(BsDatatableComponent)).componentInstance as BsDatatableComponent;
        expect(datatable.labels()!.resizeColumn!('Added')).toBe('Kolom Added aanpassen');
        expect(datatable.labels()!.fitColumn).toBe('Aanpassen aan inhoud');
      } finally {
        t.mockRestore();
      }
    });
  });

  describe('composed rows have no default detail link (R10)', () => {
    it('withholds the row link when the type has no clrType', async () => {
      // Live in DemoApp before this: Read/StartPage implies Query/StartPage, so a composed grid
      // rendered every row linked to /po/{type}/{rowId} — which does not 404, it silently
      // re-renders the same composed page. A plausible wrong page is worse than a missing one.
      const composed = { id: 't-1', name: 'StartPage', alias: 'startpage', attributes: [] } as any;
      const { c } = await setup({ getEntityTypes: vi.fn().mockResolvedValue([composed]) });
      c.entityType.set(composed);

      expect((c as any).rowRouteFor({ id: 'collections/people', values: [] })).toBeNull();
    });

    it('still links an entity-backed row', async () => {
      const { c } = await setup();

      expect((c as any).rowRouteFor({ id: 'people/1', values: [] })).not.toBeNull();
    });

    it('lets a host override the withheld link for composed rows that do have a page', async () => {
      const composed = { id: 't-1', name: 'StartPage', alias: 'startpage', attributes: [] } as any;
      const { c } = await setup(
        { getEntityTypes: vi.fn().mockResolvedValue([composed]) },
        { rowRoute: (r: QueryResultItem) => ['/a', r.id] });
      c.entityType.set(composed);

      expect((c as any).rowRouteFor({ id: 'accounts/spark', values: [] })).toEqual(['/a', 'accounts/spark']);
    });
  });

  describe('rowRoute (#327 §9.2)', () => {
    // rowRouteFor is protected; TypeScript's protection is compile-time only, and reaching it
    // directly is what lets these pin the RULE rather than bs-datatable's rendering.
    const routeFor = (c: SparkQueryGridComponent, row: QueryResultItem) =>
      (c as any).rowRouteFor(row) as unknown[] | null;

    const row = { id: 'people/1', values: [] } as QueryResultItem;

    it(`defaults to the row's own detail page`, async () => {
      const { c } = await setup();

      expect(routeFor(c, row)).toEqual(['/po', c.entityType()?.alias ?? c.entityType()?.id, 'people/1']);
    });

    it(`uses the host's function when one is supplied`, async () => {
      const { c } = await setup({}, { rowRoute: (r: QueryResultItem) => ['/custom', r.id] });

      expect(routeFor(c, row)).toEqual(['/custom', 'people/1']);
    });

    it('suppresses the link for a row the function returns null for', async () => {
      // A grid may mix rows that have a destination with rows that do not — a composed grid
      // listing collections, say, where only some map to a page.
      const { c } = await setup({}, { rowRoute: () => null });

      expect(routeFor(c, row)).toBeNull();
    });

    it('is consulted per row, not once for the grid', async () => {
      const seen: string[] = [];
      const { c } = await setup({}, { rowRoute: (r: QueryResultItem) => { seen.push(r.id); return ['/x', r.id]; } });

      seen.length = 0;   // rendering already called it; the subject here is the per-row call
      routeFor(c, { id: 'people/1', values: [] } as QueryResultItem);
      routeFor(c, { id: 'people/2', values: [] } as QueryResultItem);

      expect(seen).toEqual(['people/1', 'people/2']);
    });

    /**
     * ⚠️ The one that matters. `rowRoute` replaces the DESTINATION; `canRead()` is what decides
     * whether any link renders. A host must not be able to hand itself a link to a row the rights
     * model withheld, so the gate is asserted where it lives — in the template's own condition,
     * ahead of the call.
     */
    /**
     * ⚠️ The one that matters: `rowRoute` replaces the DESTINATION, `canRead()` is the gate.
     *
     * Asserted through the CALL rather than the rendered anchor. `bs-datatable` is a Lit component
     * and renders no row anchors under jsdom, so a `querySelector('a')` assertion here passes
     * whether the gate works or not — the kind of green that means nothing. The template condition
     * is `first && canRead() && rowRouteFor(row)`, so short-circuiting is observable: with Read
     * withheld the function is never reached at all.
     */
    it('is never even consulted when Read is withheld', async () => {
      const asked: string[] = [];
      const { fixture, c } = await setup(
        { getPermissions: vi.fn().mockResolvedValue({ canQuery: true, canRead: false, canCreate: false, canEdit: false, canDelete: false }) },
        { data: [{ id: 'people/1', values: [{ key: 'FirstName', value: 'Alice' }] }], columns: sampleColumns,
          rowRoute: (r: QueryResultItem) => { asked.push(r.id); return ['/anywhere']; } });

      expect(c.canRead()).toBe(false);
      expect(asked).toEqual([]);
      void fixture;
    });

    it('IS consulted once Read is granted — so the test above is not vacuous', async () => {
      // The control. Same fixture, same bound rows, Read granted: the function is reached. Without
      // this, the assertion above would keep passing if the row template stopped rendering at all.
      const asked: string[] = [];
      await setup(
        { getPermissions: vi.fn().mockResolvedValue({ canQuery: true, canRead: true, canCreate: false, canEdit: false, canDelete: false }) },
        { data: [{ id: 'people/1', values: [{ key: 'FirstName', value: 'Alice' }] }], columns: sampleColumns,
          rowRoute: (r: QueryResultItem) => { asked.push(r.id); return ['/custom', r.id]; } });

      expect(asked).toContain('people/1');
    });
  });
  describe('selection -> custom action (#327)', () => {
    const rows: QueryResultItem[] = [
      { id: 'cars/1', values: [{ key: 'LicensePlate', value: '1-ABC' }] },
      { id: 'cars/2', values: [{ key: 'LicensePlate', value: '2-DEF' }] },
      { id: 'cars/3', values: [{ key: 'LicensePlate', value: '3-GHI' }] },
    ];

    const copyAction = {
      name: 'CopyCarsToCompany',
      label: { en: 'Copy' },
      showedOn: 'both',
      selectionRule: '>=1',
      refreshOnCompleted: false,
    } as any;

    async function grid(inputs: Record<string, unknown> = {}) {
      return await setup(
        { getCustomActions: vi.fn().mockResolvedValue([copyAction]) },
        { data: rows, columns: sampleColumns, ...inputs });
    }

    it('posts exactly the selected ids, in selection order', async () => {
      const { c, service } = await grid();
      c.selection.set([rows[2], rows[0]]);

      await c.onCustomAction(copyAction);

      expect(service.executeCustomAction).toHaveBeenCalledTimes(1);
      const [, actionName, , ids] = service.executeCustomAction.mock.calls[0];
      expect(actionName).toBe('CopyCarsToCompany');
      expect(ids).toEqual(['cars/3', 'cars/1']);
    });

    it('posts ids, never the row objects', async () => {
      // The wire contract: a row is a projection the server handed out, not a document the client
      // may hand back. Posting rows is what #327 removed.
      const { c, service } = await grid();
      c.selection.set([rows[0]]);

      await c.onCustomAction(copyAction);

      const [, , , ids] = service.executeCustomAction.mock.calls[0];
      expect(ids).toEqual(['cars/1']);
      expect(ids.every((v: unknown) => typeof v === 'string')).toBe(true);
    });

    it('sends the sub-query container as parentId/parentType', async () => {
      // The flow this whole thing exists for: a grid on a Company detail page. Without it the
      // action cannot tell which company it was invoked from - the grid knew (it filters the rows
      // by that parent) and used to drop the fact on the way out.
      const { c, service } = await grid({ parentId: 'companies/1', parentType: 'Company' });
      c.selection.set([rows[0], rows[1]]);

      await c.onCustomAction(copyAction);

      const [typeId, , parent, ids, queryParent, queryId] = service.executeCustomAction.mock.calls[0];
      expect(typeId).toBe(c.entityType()!.id);
      expect(ids).toEqual(['cars/1', 'cars/2']);
      expect(queryParent).toEqual({ id: 'companies/1', type: 'Company' });
      // NOT the `parent` argument: that means an object of the action's own type, and the server
      // loads it under that type - so a Company id there would refuse.
      expect(parent).toBeUndefined();
      // And the query, so the server re-runs it narrowed to those ids rather than re-deriving the
      // rows from documents - which is what keeps index-computed columns populated.
      expect(queryId).toBe('q-all');
    });

    it('sends the query the rows came from', async () => {
      const { c, service } = await grid();
      c.selection.set([rows[0]]);

      await c.onCustomAction(copyAction);

      const [, , , , , queryId] = service.executeCustomAction.mock.calls[0];
      expect(queryId).toBe('q-all');
    });

    it('sends no container from a top-level query page', async () => {
      const { c, service } = await grid();
      c.selection.set([rows[0]]);

      await c.onCustomAction(copyAction);

      const [, , , , queryParent] = service.executeCustomAction.mock.calls[0];
      expect(queryParent).toBeUndefined();
    });

    it('sends no container when only one half of the parent is bound', async () => {
      // Matches executeQuery and the execute endpoint, both of which resolve a parent only when
      // id and type are both present. Half a parent is not a parent.
      const { c, service } = await grid({ parentId: 'companies/1' });
      c.selection.set([rows[0]]);

      await c.onCustomAction(copyAction);

      const [, , , , queryParent] = service.executeCustomAction.mock.calls[0];
      expect(queryParent).toBeUndefined();
    });

    it('surfaces a failure instead of silently doing nothing', async () => {
      const { c, service } = await grid();
      service.executeCustomAction.mockRejectedValue({ error: { error: 'Not found' } });
      c.selection.set([rows[0]]);

      await c.onCustomAction(copyAction);

      expect(c.errorMessage()).toBe('Not found');
    });

    it('enables the action only once its selection rule is satisfied', async () => {
      const { c } = await grid();

      expect(c.isActionEnabled(copyAction)).toBe(false);
      c.selection.set([rows[0]]);
      expect(c.isActionEnabled(copyAction)).toBe(true);
    });

    // Q9: an action whose client method this browser lacks is shown disabled, with the reason.
    it('disables an action whose required client method is not registered, and says why', async () => {
      const { c } = await grid();
      const needsWebAuthn = { ...copyAction, requiresClient: 'webauthn.create' };
      c.selection.set([rows[0]]);

      expect(c.isActionEnabled(needsWebAuthn)).toBe(false);
      expect(c.actionUnavailableReason(needsWebAuthn)).toBe('common.clientUnsupported');
      expect(c.actionUnavailableReason(copyAction)).toBeNull();
    });

    it('a required client method that is available leaves the selection rule in charge', async () => {
      const { c } = await grid();
      vi.spyOn(TestBed.inject(SparkClientMethodRegistry), 'unavailableReason').mockReturnValue(null);
      const needsWebAuthn = { ...copyAction, requiresClient: 'webauthn.create' };

      expect(c.isActionEnabled(needsWebAuthn)).toBe(false);
      c.selection.set([rows[0]]);
      expect(c.isActionEnabled(needsWebAuthn)).toBe(true);
      expect(c.actionUnavailableReason(needsWebAuthn)).toBeNull();
    });

    it('a row-menu action whose client method is unavailable does nothing when chosen', async () => {
      const { c, service } = await grid();
      const needsWebAuthn = { ...copyAction, requiresClient: 'webauthn.create' };

      await c.chooseRowAction({ kind: 'custom', name: needsWebAuthn.name, definition: needsWebAuthn, priority: 10 }, rows[0] as any);

      expect(service.executeCustomAction).not.toHaveBeenCalled();
    });
  });

  describe('attribute descriptions (#348)', () => {
    it('carries the description of a column through to the header template, and nowhere else', async () => {
      // The header cells are drawn by the Lit-based datatable (mp-datatable), which does not
      // upgrade under jsdom, so the [i] itself is not observable here — the form, detail and
      // component specs pin the rendering; this pins that the grid hands the datatable the
      // description on the column it reads in its header template.
      //
      // This gap is why a real bug shipped: until ng-bootstrap 22.18.0 the datatable mounted this
      // header template inside its shadow root, where the [i]'s three stylesheets (global
      // Bootstrap, spark-icon's SVG sizing, its own component styles) all live in document.head
      // and none arrived — so the [i] rendered unstyled in every grid while every spec passed.
      // Nothing under jsdom can catch that; it needs a real browser. See
      // docs/ngbootstrap_lightdom_upgrade_PRD.md.
      const page = {
        ...samplePage,
        columns: [
          { name: 'FirstName', dataType: 'string', order: 1, description: { en: 'Given name.' } } as any,
          { name: 'LastName', dataType: 'string', order: 2 } as any,
        ],
      };
      const { c } = await setup({ executeQuery: vi.fn().mockResolvedValue(page) });

      expect(c.allColumns().map(col => col.description?.['en'])).toEqual(['Given name.', undefined]);
    });
  });

  describe('column filters (#431)', () => {
    const filterPage = {
      columns: [
        { name: 'FirstName', dataType: 'string', order: 1 } as any,
        { name: 'Secret', dataType: 'string', order: 2, canFilter: false, canSort: false } as any,
      ],
      items: [],
      totalItems: 0,
    };

    it('carries the resolved capability flags through to the columns it draws', async () => {
      const { c } = await setup({ executeQuery: vi.fn().mockResolvedValue(filterPage) });

      // Asserted on component state, not on the header cells: mp-datatable is a Lit element and
      // does not upgrade under jsdom, so nothing it renders is observable here.
      expect(c.allColumns().map((col: any) => col.canFilter)).toEqual([undefined, false]);
      expect(c.allColumns().map((col: any) => col.canSort)).toEqual([undefined, false]);
    });

    it('translates a values change into includes, and leaves the refetch to the datatable (#448)', async () => {
      const executeQuery = vi.fn().mockResolvedValue(filterPage);
      const { c, fixture } = await setup({ executeQuery });

      const tableReload = vi.spyOn((c as any).datatable(), 'reload');
      c.selection.set([{ id: 'people/1' } as any]);

      c['onFiltersChange']({ FirstName: { values: ['Alice'], inverse: false } });
      await settle(fixture);

      await c.fetchFn()!({ page: 1, perPage: 10, sortColumns: [] } as any);
      expect(executeQuery.mock.calls.at(-1)![1].columns).toEqual([{ name: 'FirstName', includes: ['Alice'] }]);
      // ng-bootstrap 22.30 goes back to page 1 and refetches on its own filtersChange, after this handler ran;
      // a reload from here would fetch the same page twice.
      expect(tableReload).not.toHaveBeenCalled();
      // A different result set (#467, D19).
      expect(c.selection()).toEqual([]);
    });

    it('translates only the columns a change touched, so a filter set beside the model stays', async () => {
      const executeQuery = vi.fn().mockResolvedValue(filterPage);
      const { c, fixture } = await setup({ executeQuery });

      // A preset (URL) filter lives in filters() only; the datatable's model knows nothing of it.
      (c as any).filters.set([{ name: 'LastName', includes: ['Smith'] }]);
      c['onFiltersChange']({ FirstName: { values: ['Alice'], inverse: false } });
      await settle(fixture);

      await c.fetchFn()!({ page: 1, perPage: 10, sortColumns: [] } as any);
      expect(executeQuery.mock.calls.at(-1)![1].columns).toEqual([
        { name: 'LastName', includes: ['Smith'] },
        { name: 'FirstName', includes: ['Alice'] },
      ]);
    });

    it('sends excludes rather than a flag when the selection is inversed', async () => {
      const executeQuery = vi.fn().mockResolvedValue(filterPage);
      const { c, fixture } = await setup({ executeQuery });

      c['onFiltersChange']({ FirstName: { values: ['Alice'], inverse: true } });
      await settle(fixture);

      await c.fetchFn()!({ page: 1, perPage: 10, sortColumns: [] } as any);

      const body = executeQuery.mock.calls.at(-1)![1];
      expect(body.columns).toEqual([{ name: 'FirstName', excludes: ['Alice'] }]);
    });

    it('drops a column from the filter set when its selection is emptied', async () => {
      const executeQuery = vi.fn().mockResolvedValue(filterPage);
      const { c, fixture } = await setup({ executeQuery });

      c['onFiltersChange']({ FirstName: { values: ['Alice'], inverse: false } });
      c['onFiltersChange']({});
      await settle(fixture);

      await c.fetchFn()!({ page: 1, perPage: 10, sortColumns: [] } as any);

      // An empty selection is the absent filter, not a filter matching nothing.
      const body = executeQuery.mock.calls.at(-1)![1];
      expect(body.columns).toEqual([]);
    });

    /**
     * Sorting on several columns from the grid (owner question, 2026-10-05). The header clicks are the
     * datatable's: a click sorts by that column alone, a shift-click appends a column, a second
     * shift-click flips it to descending. What it hands the fetch is passed on whole and in click
     * order; SparkService maps the datatable's 'ascending'/'descending' to 'asc'/'desc' (its own spec).
     */
    it('passes every sort column to the query, in click order', async () => {
      const executeQuery = vi.fn().mockResolvedValue(filterPage);
      const { c } = await setup({ executeQuery });

      // Click "LastName", then shift-click "RegisteredAt" twice.
      await c.fetchFn()!({
        page: 1,
        perPage: 10,
        sortColumns: [
          { property: 'LastName', direction: 'ascending' },
          { property: 'RegisteredAt', direction: 'descending' },
        ],
      } as any);

      const options = executeQuery.mock.calls.at(-1)![1];
      expect(options.sortColumns).toEqual([
        { property: 'LastName', direction: 'ascending' },
        { property: 'RegisteredAt', direction: 'descending' },
      ]);
    });

    it('asks the server only for the OTHER columns\' filters when listing values', async () => {
      const getDistinctValues = vi.fn().mockResolvedValue({ matching: [], remaining: [], hasMore: false });
      const { c, fixture } = await setup({
        executeQuery: vi.fn().mockResolvedValue(filterPage),
        getDistinctValues,
      });

      c['onFiltersChange']({ FirstName: { values: ['Alice'], inverse: false } });
      await settle(fixture);

      // A stable function, not a signal: it reads the filters when CALLED, which is what removes the
      // reassign-and-abort race that a per-change identity introduced.
      await c['distinctsFn']({ column: 'FirstName', search: '', filters: {}, params: undefined, signal: new AbortController().signal });

      // Its own filter is excluded: a panel must offer the values you could still pick, not only
      // the ones you already picked.
      expect(getDistinctValues).toHaveBeenCalledWith('q-all', 'FirstName', expect.objectContaining({ columns: [] }));
    });

    it('lists values under a deleted parent with parentDeleted: include, and only under a parent (#460)', async () => {
      const getDistinctValues = vi.fn().mockResolvedValue({ matching: [], remaining: [], hasMore: false });
      const request = { column: 'FirstName', search: '', filters: {}, params: undefined, signal: new AbortController().signal };

      const under = await setup(
        { executeQuery: vi.fn().mockResolvedValue(filterPage), getDistinctValues },
        { parentId: 'companies/1', parentType: 'Company', parentDeleted: true });
      await under.c['distinctsFn'](request);
      expect(getDistinctValues.mock.calls.at(-1)![2]).toEqual(expect.objectContaining({
        parentId: 'companies/1', parentType: 'Company', parentDeleted: 'include',
      }));

      TestBed.resetTestingModule();
      const top = await setup(
        { executeQuery: vi.fn().mockResolvedValue(filterPage), getDistinctValues },
        { parentDeleted: true });
      await top.c['distinctsFn'](request);
      expect(getDistinctValues.mock.calls.at(-1)![2].parentDeleted).toBeUndefined();
    });

    describe('selecting < none >', () => {
      // `Col == null` misses a field the document never wrote, so a selection containing the null
      // entry is sent as the complement: an exclusion of every real value NOT selected.
      const complete = { matching: [{ value: 'Alice' }, { value: 'Bob' }, { value: 'Carol' }, { value: null }], remaining: [], hasMore: false };

      async function filtered(distincts: any, search = '') {
        const executeQuery = vi.fn().mockResolvedValue(filterPage);
        const s = await setup({ executeQuery, getDistinctValues: vi.fn().mockResolvedValue(distincts) });
        // Protected members; reached directly, as the rest of this block does.
        const grid = s.c as any;
        await grid.distinctsFn({ column: 'FirstName', search, signal: new AbortController().signal });
        const apply = async (values: unknown[], inverse = false) => {
          grid.onFiltersChange(values.length ? { FirstName: { values, inverse } } : {});
          await settle(s.fixture);
          await s.c.fetchFn()!({ page: 1, perPage: 10, sortColumns: [] } as any);
          return executeQuery.mock.calls.at(-1)![1].columns;
        };
        return { ...s, apply };
      }

      it('sends the unselected real values as excludes when the list is complete', async () => {
        const { apply } = await filtered(complete);

        expect(await apply([null, 'Alice'])).toEqual([{ name: 'FirstName', excludes: ['Bob', 'Carol'] }]);
      });

      it('drops the filter when everything, none included, is selected', async () => {
        const { apply } = await filtered(complete);

        expect(await apply([null, 'Alice', 'Bob', 'Carol'])).toEqual([]);
      });

      it('cannot build a complement from a truncated list, so sends the selection as-is', async () => {
        const { apply } = await filtered({ ...complete, hasMore: true });

        expect(await apply([null, 'Alice'])).toEqual([{ name: 'FirstName', includes: [null, 'Alice'] }]);
      });

      it('never treats a searched (subset) list as complete', async () => {
        const { apply } = await filtered(complete, 'a');

        expect(await apply([null])).toEqual([{ name: 'FirstName', includes: [null] }]);
      });

      it('an inversed selection containing none stays a plain exclusion', async () => {
        const { apply } = await filtered(complete);

        expect(await apply([null], true)).toEqual([{ name: 'FirstName', excludes: [null] }]);
      });
    });

    it('a comparison entry, which the panel never declares, filters nothing', async () => {
      const executeQuery = vi.fn().mockResolvedValue(filterPage);
      const { c, fixture } = await setup({ executeQuery });

      c['onFiltersChange']({ FirstName: { values: [], inverse: false, operator: 'gt', operand: 3 } });
      await settle(fixture);

      await c.fetchFn()!({ page: 1, perPage: 10, sortColumns: [] } as any);
      expect(executeQuery.mock.calls.at(-1)![1].columns).toEqual([]);
    });

    it('lists no values before the query is known', async () => {
      const getDistinctValues = vi.fn();
      const { c } = await setup({ getQuery: vi.fn().mockRejectedValue({ status: 404 }), getDistinctValues });

      expect(await (c as any).distinctsFn({ column: 'FirstName', search: '', signal: new AbortController().signal })).toBeNull();
      expect(getDistinctValues).not.toHaveBeenCalled();
    });
  });

  /**
   * #319. A server `refreshQuery` (or the detail page's own refresh) carries the query's id OR its
   * alias, in whatever case the caller wrote it — the server resolves both case-insensitively. The
   * grid used to reload on ANY key's bump, so it answered every refresh in the app, its own included
   * by accident.
   */
  describe('server-issued refresh (#319)', () => {
    async function bumped(key: string | string[], inputs: Record<string, unknown> = {}) {
      const { fixture, c, service } = await setup({}, inputs);
      const reload = vi.spyOn(c, 'reload');
      const refresh = TestBed.inject(SparkQueryRefreshService);
      for (const k of [key].flat()) refresh.request(k);
      fixture.detectChanges();
      await settle(fixture);
      return { c, service, reload };
    }

    it('ignores a refresh addressed to another query', async () => {
      const { reload } = await bumped('q-unrelated');

      expect(reload).not.toHaveBeenCalled();
    });

    it('answers its input key', async () => {
      const { reload } = await bumped('q-all');

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('answers its query\'s alias while holding the id', async () => {
      const { reload } = await bumped('allpeople');

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('answers its query\'s id while holding the alias', async () => {
      const { reload } = await bumped('q-all', { queryId: 'allpeople' });

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('matches case-insensitively, as the server resolves ids and aliases', async () => {
      const { reload } = await bumped('AllPeople');

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('reloads once for several bumps of its keys in one run', async () => {
      const { reload, service } = await bumped(['q-all', 'allpeople', 'q-all']);

      expect(reload).toHaveBeenCalledTimes(1);
      // The mount fetched once; the refresh, once more.
      expect(service.executeQuery).toHaveBeenCalledTimes(2);
    });

    it('does not reload for refreshes that happened before it mounted', async () => {
      const { fixture } = await setup();
      const refresh = TestBed.inject(SparkQueryRefreshService);
      refresh.request('q-all');
      refresh.request('allpeople');
      fixture.detectChanges();
      await settle(fixture);

      // A second grid on the same, app-wide service: the earlier counters are history to it.
      const late = TestBed.createComponent(SparkQueryGridComponent);
      const reload = vi.spyOn(late.componentInstance, 'reload');
      late.componentRef.setInput('queryId', 'allpeople');
      late.detectChanges();
      await settle(late);

      expect(reload).not.toHaveBeenCalled();
    });
  });

  describe('custom actions', () => {
    const archive = { name: 'Archive', label: { en: 'Archive' }, showedOn: 'query', refreshOnCompleted: false } as any;
    const other = { ...archive, name: 'Other' };

    it('withholds the actions the result disabled, case-insensitively, re-read per page', async () => {
      const executeQuery = vi.fn().mockResolvedValue({ ...samplePage, disabledActions: ['ARCHIVE'] });
      const { c } = await setup({ executeQuery, getCustomActions: vi.fn().mockResolvedValue([archive, other]) });

      expect(c.visibleCustomActions().map(a => a.name)).toEqual(['Other']);

      executeQuery.mockResolvedValue(samplePage);
      await c.fetchFn()!({ page: 2, perPage: 10, sortColumns: [] } as any);
      expect(c.visibleCustomActions().map(a => a.name)).toEqual(['Archive', 'Other']);
    });

    it('draws the notifications the result carries above the grid, re-read per page (#735)', async () => {
      const notice = { message: { en: 'You have 5 drawings, the most allowed is 5.' }, kind: 2 };
      const executeQuery = vi.fn().mockResolvedValue({ ...samplePage, disabledActions: ['new'], notifications: [notice] });
      const { c, fixture } = await setup({ executeQuery });

      fixture.detectChanges();
      expect(c.notifications()).toEqual([notice]);
      expect((fixture.nativeElement as HTMLElement).querySelector('spark-page-notifications bs-alert')?.textContent)
        .toContain('You have 5 drawings, the most allowed is 5.');

      executeQuery.mockResolvedValue(samplePage);
      await c.fetchFn()!({ page: 2, perPage: 10, sortColumns: [] } as any);
      expect(c.notifications()).toEqual([]);
    });

    it('stops offering New when the result withholds it, leaving canCreate the bare right (#460, D13)', async () => {
      const executeQuery = vi.fn().mockResolvedValue({ ...samplePage, disabledActions: ['new'] });
      const { c } = await setup({ executeQuery });

      expect(c.canCreate()).toBe(true);
      expect(c.offersCreate()).toBe(false);

      executeQuery.mockResolvedValue(samplePage);
      await c.fetchFn()!({ page: 2, perPage: 10, sortColumns: [] } as any);
      expect(c.offersCreate()).toBe(true);
    });

    it('asks for confirmation and does nothing when it is declined', async () => {
      const confirmSpy = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
      try {
        const { c, service } = await setup({ getCustomActions: vi.fn().mockResolvedValue([archive]) });

        await c.onCustomAction({ ...archive, confirmation: { en: 'confirm.archive' } });

        expect(confirmSpy).toHaveBeenCalledWith('confirm.archive');
        expect(service.executeCustomAction).not.toHaveBeenCalled();
      } finally {
        confirmSpy.mockRestore();
      }
    });

    it('runs a confirmed action, emits, and re-runs the query when asked to refresh', async () => {
      const confirmSpy = vi.spyOn(globalThis, 'confirm').mockReturnValue(true);
      try {
        const { c, service } = await setup({ getCustomActions: vi.fn().mockResolvedValue([archive]) });
        const executed = vi.fn();
        c.customActionExecuted.subscribe(executed);
        const tableReload = vi.spyOn((c as any).datatable(), 'reload');

        await c.onCustomAction({ ...archive, confirmation: { en: 'confirm.archive' }, refreshOnCompleted: true });

        expect(service.executeCustomAction).toHaveBeenCalledTimes(1);
        expect(executed).toHaveBeenCalledTimes(1);
        // The datatable re-requests the current page; the fetch closure is reused, not swapped.
        expect(tableReload).toHaveBeenCalledTimes(1);
      } finally {
        confirmSpy.mockRestore();
      }
    });

    it('keeps the fetch when the action does not ask for a refresh', async () => {
      const { c } = await setup({ getCustomActions: vi.fn().mockResolvedValue([archive]) });
      const before = c.fetchFn();

      await c.onCustomAction(archive);

      expect(c.fetchFn()).toBe(before);
    });

    it('falls back to the translated generic text for a failure with no message', async () => {
      const { c } = await setup({ executeCustomAction: vi.fn().mockRejectedValue({}) });

      await c.onCustomAction(archive);

      expect(c.errorMessage()).toBe('common.actionFailed');
    });

    it('shows a refusal\'s envelope reason and when to try again, not the HTTP status line', async () => {
      const { c } = await setup({ executeCustomAction: vi.fn().mockRejectedValue({
        status: 429, message: 'Http failure response for /spark/actions/execute: 429',
        error: { result: { error: 'Quota used.', retryAfterSeconds: 600 }, operations: [] },
      }) });

      await c.onCustomAction(archive);

      expect(c.errorMessage()).toBe('Quota used. spark.tryAgainIn');
    });
  });

  describe('error text', () => {
    it('shows the server-sent error for a non-404 load failure', async () => {
      const { c } = await setup({ getQuery: vi.fn().mockRejectedValue({ status: 500, error: { error: 'Index is stale' } }) });

      expect(c.errorMessage()).toBe('Index is stale');
    });

    it('falls back to the error message and then to a generic text', async () => {
      const first = await setup({ getQuery: vi.fn().mockRejectedValue({ status: 0, message: 'Http failure' }) });
      expect(first.c.errorMessage()).toBe('Http failure');

      TestBed.resetTestingModule();
      const second = await setup({ getQuery: vi.fn().mockRejectedValue({ status: 500 }) });
      expect(second.c.errorMessage()).toBe('common.unexpectedError');
    });

    it('a failed page fetch reports and emits, then renders an empty page rather than throwing', async () => {
      const { c, service } = await setup();
      const emitted = vi.fn();
      c.error.subscribe(emitted);
      service.executeQuery.mockRejectedValue({ status: 500, error: { error: 'Timeout' } });

      const page = await c.fetchFn()!({ page: 3, perPage: 25, sortColumns: [] } as any);

      expect(page).toEqual({ data: [], totalRecords: 0 });
      expect(c.errorMessage()).toBe('Timeout');
      expect(c.resultCount()).toBe(0);
      expect(emitted).toHaveBeenCalledWith(expect.objectContaining({ status: 500 }));
    });

    it('a later successful page clears the error', async () => {
      const { c, service } = await setup();
      service.executeQuery.mockRejectedValueOnce({ status: 500, error: { error: 'Timeout' } });
      await c.fetchFn()!({ page: 1, perPage: 10, sortColumns: [] } as any);

      const page = await c.fetchFn()!({ page: 1, perPage: 10, sortColumns: [] } as any);

      expect(c.errorMessage()).toBeNull();
      expect(page.totalRecords).toBe(1);
      expect(page.data).toHaveLength(1);
    });
  });

  describe('entity type from the query source', () => {
    // A Database.* query need not declare entityType; the grid maps its source onto a type name.
    const typeNamed = (name: string, clrType = `Test.${name}`) =>
      ({ id: `t-${name}`, name, alias: name.toLowerCase(), clrType, attributes: [] }) as any;

    it.each([
      ['Database.Categories', 'Category'],
      ['Database.Boxes', 'Box'],
      ['Database.Children', 'Child'],
      ['Database.Cars', 'Car'],
      ['Staff', 'Staff'],
    ])('maps %s to %s', async (source, expected) => {
      const { c } = await setup({
        getQuery: vi.fn().mockResolvedValue({ ...allPeopleQuery, entityType: undefined, source }),
        getEntityTypes: vi.fn().mockResolvedValue([personType, typeNamed(expected)]),
      });

      expect(c.entityType()?.name).toBe(expected);
    });

    it('falls back to the CLR type name when no type is named after the source', async () => {
      const { c } = await setup({
        getQuery: vi.fn().mockResolvedValue({ ...allPeopleQuery, entityType: undefined, source: 'Database.Autos' }),
        getEntityTypes: vi.fn().mockResolvedValue([personType, typeNamed('Car', 'Fleet.Auto')]),
      });

      expect(c.entityType()?.name).toBe('Car');
    });

    it('warns, and asks for no actions, when the query names a type that resolves to nothing (M15)', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const { c, service } = await setup({
          getQuery: vi.fn().mockResolvedValue({ ...allPeopleQuery, name: 'GhostQuery', entityType: 'Ghost' }),
        });

        expect(c.entityType()).toBeFalsy();
        expect(service.getCustomActions).not.toHaveBeenCalled();
        const messages = warn.mock.calls.map(args => String(args[0]));
        expect(messages.some(m => m.includes(`Query 'GhostQuery'`) && m.includes(`entity type 'Ghost'`)
          && m.includes('offers no actions'))).toBe(true);
      } finally {
        warn.mockRestore();
      }
    });

    it('does not warn when the entity type resolves', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        await setup();

        expect(warn.mock.calls.some(args => String(args[0]).includes('resolves to no type'))).toBe(false);
      } finally {
        warn.mockRestore();
      }
    });

    it.each([
      ['Database.Vehicles', 'Vehicle'],
      ['Database.Roles', 'Role'],
    ])('maps %s to %s although the -es rule mis-singularizes it', async (source, expected) => {
      // `singularize` strips "es" from anything ending in it, so Vehicles becomes "Vehicl" and Roles
      // "Rol". The page resolver (spark-query-list) matches `name + 's'` and found these types; the
      // grid did not, and resolved no entity type at all — no permissions, no actions, no row links.
      const { c } = await setup({
        getQuery: vi.fn().mockResolvedValue({ ...allPeopleQuery, entityType: undefined, source }),
        getEntityTypes: vi.fn().mockResolvedValue([personType, typeNamed(expected)]),
      });

      expect(c.entityType()?.name).toBe(expected);
    });

    it('matches a declared entityType by alias, case-insensitively', async () => {
      const { c } = await setup({ getQuery: vi.fn().mockResolvedValue({ ...allPeopleQuery, entityType: 'PERSON' }) });

      expect(c.entityType()?.id).toBe('t-person');
    });
  });

  describe('renderer registry', () => {
    @Component({ selector: 'spec-stars-column', standalone: true, template: '' })
    class StarsColumn {}
    const starsLabel = (v: unknown) => `${v} stars`;
    const registry = [
      { name: 'stars', columnComponent: StarsColumn, filterLabel: starsLabel },
      { name: 'edit-only', editComponent: StarsColumn },
    ];

    it('resolves the column component and filter label of a registered renderer', async () => {
      const { c } = await setup({}, {}, registry);
      const col = { name: 'Rating', dataType: 'number', renderer: 'stars' } as any;

      expect(c.getColumnRendererComponent(col)).toBe(StarsColumn);
      expect(c.filterLabelFor(col)).toBe(starsLabel);
    });

    it('is null for a plain column, an unknown renderer, and a renderer without those slots', async () => {
      const { c } = await setup({}, {}, registry);

      for (const renderer of [undefined, 'nope', 'edit-only']) {
        const col = { name: 'Rating', dataType: 'number', renderer } as any;
        expect(c.getColumnRendererComponent(col)).toBeNull();
        expect(c.filterLabelFor(col)).toBeNull();
      }
    });
  });

});

// Contributions M5b: preset (URL) filters and add-on row actions (SPARK_QUERY_ROW_ACTIONS).
describe('SparkQueryGridComponent preset filters and add-on row actions', () => {
  beforeEach(() => TestBed.resetTestingModule());

  async function setupWith(rowActions: SparkQueryRowAction[], inputs: Record<string, unknown> = {}) {
    const service = makeService();
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SparkService, useValue: service },
        { provide: SparkLanguageService, useValue: langStub },
        { provide: SPARK_ATTRIBUTE_RENDERERS, useValue: [] },
        provideSpark(withQueryRowActions(...rowActions)),
      ],
    });
    const fixture = TestBed.createComponent(SparkQueryGridComponent);
    fixture.componentRef.setInput('queryId', 'q-all');
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, c: fixture.componentInstance, service };
  }

  it('sends the preset filters that name an attribute of the type from the first fetch, and swaps them on a change', async () => {
    const { fixture, c, service } = await setupWith([], {
      presetFilters: [{ name: 'FirstName', includes: ['Alice'] }, { name: 'utm_source', includes: ['mail'] }],
    });

    expect(service.executeQuery.mock.calls.at(-1)[1].columns).toEqual([{ name: 'FirstName', includes: ['Alice'] }]);
    expect(c.appliedPresetFilters()).toEqual([{ name: 'FirstName', includes: ['Alice'] }]);

    fixture.componentRef.setInput('presetFilters', []);
    fixture.detectChanges();
    await settle(fixture);
    expect(service.executeQuery.mock.calls.at(-1)[1].columns).toEqual([]);
    expect(c.appliedPresetFilters()).toEqual([]);
  });

  it('offers an add-on row action where it says so, and runs it on that row in the injection context', async () => {
    const ran: string[] = [];
    const offered: SparkQueryRowAction = {
      id: 'addon', labelKey: 'addon.label',
      isOffered: scope => scope.entityType.name === 'Person',
      run: async ctx => { inject(SparkLanguageService); ran.push(ctx.row.id); ctx.reload(); },
    };
    const hidden: SparkQueryRowAction = { id: 'hidden', labelKey: 'x', isOffered: () => false, run: async () => undefined };
    const { fixture, c, service } = await setupWith([offered, hidden]);

    const actions = c.rowActions();
    expect(actions.map(a => a.name)).toEqual(['addon']);

    // The row-actions column: announced as "Actions", and never resizable.
    const actionsColumn = (fixture.debugElement.query(By.directive(BsDatatableComponent)).componentInstance as BsDatatableComponent).columns()
      .find(col => col.name === c.rowActionsColumn)!;
    expect(actionsColumn.label).toBe('common.actions');
    expect(actionsColumn.resizable).toBe(false);
    expect(actions[0].kind).toBe('addon');
    expect(actions[0].definition.label).toEqual({ en: 'addon.label' });

    const fetches = service.executeQuery.mock.calls.length;
    await c.runRowAction(actions[0], { id: 'people/1' } as any);
    expect(ran).toEqual(['people/1']);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(c.errorMessage()).toBeNull();
    expect(service.executeQuery.mock.calls.length).toBeGreaterThanOrEqual(fetches);
  });

  it("shows an add-on's failure in the grid's alert", async () => {
    const failing: SparkQueryRowAction = {
      id: 'failing', labelKey: 'x', isOffered: () => true,
      run: async () => { throw { status: 400, error: { result: { errors: [{ errorMessage: { en: 'Restore it first.' } }] } } }; },
    };
    const { c } = await setupWith([failing]);
    await c.runRowAction(c.rowActions()[0], { id: 'people/1' } as any);
    expect(c.errorMessage()).toBe('Restore it first.');
  });
});

/**
 * Live grids (X4): the grid's own request is the subscription, so paging, sort, search and filters stay
 * server-side. SparkLiveService is stubbed: it hands the session every request it is given and lets the
 * test push fully applied pages (patch application is the service's, in spark-live.service.spec.ts).
 */
describe('SparkQueryGridComponent live', () => {
  beforeEach(() => TestBed.resetTestingModule());

  const liveQuery = { ...allPeopleQuery, live: true } as any;
  const rowOf = (id: string, name: string) => ({ id, breadcrumb: name, values: [{ key: 'FirstName', value: name }] } as any);
  const pageOf = (...rows: any[]) => ({ columns: sampleColumns, items: rows, totalItems: rows.length, skip: 0, take: 10 });

  async function setupLive(query: any, inputs: Record<string, unknown> = {}) {
    const events = new Subject<any>();
    const requests: any[] = [];
    const live = {
      watchQuery: vi.fn((requests$: Observable<any>) => new Observable<any>(subscriber => {
        const a = requests$.subscribe(r => { if (r) requests.push(r); });
        const b = events.subscribe(subscriber);
        return () => { a.unsubscribe(); b.unsubscribe(); };
      })),
    };
    const service = makeService({ getQuery: vi.fn().mockResolvedValue(query) });
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SparkService, useValue: service },
        { provide: SparkLiveService, useValue: live },
        { provide: SparkLanguageService, useValue: langStub },
        { provide: SPARK_ATTRIBUTE_RENDERERS, useValue: [] },
      ],
    });
    const fixture: ComponentFixture<SparkQueryGridComponent> = TestBed.createComponent(SparkQueryGridComponent);
    fixture.componentRef.setInput('queryId', 'q-all');
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    await settle(fixture);
    const c = fixture.componentInstance;
    const perPage = c.perPage();
    const fetch = (page = 1, sortColumns: any[] = []) => c.fetchFn()!({ page, perPage, sortColumns } as any);
    return { fixture, c, service, live, events, requests, perPage, fetch };
  }

  it('follows a live query over /spark/live, sending the /execute body, and never fetches over http', async () => {
    const { c, service, live, events, requests, perPage, fetch } = await setupLive(liveQuery);
    const page = fetch();

    expect(c.isLive()).toBe(true);
    expect(live.watchQuery).toHaveBeenCalledTimes(1);
    expect(requests[0]).toEqual({ queryId: 'q-all', skip: 0, take: perPage });

    events.next({ type: 'result', result: pageOf(rowOf('people/1', 'Alice')) });
    expect((await page).data.map(r => r.id)).toEqual(['people/1']);
    expect(c.resultCount()).toBe(1);
    expect(service.executeQuery).not.toHaveBeenCalled();
  });

  it('sends a page or sort change as a new request on the same subscription', async () => {
    const { live, events, requests, perPage, fetch } = await setupLive(liveQuery);
    events.next({ type: 'result', result: pageOf(rowOf('people/1', 'Alice')) });

    const second = fetch(2, [{ property: 'FirstName', direction: 'descending' }]);
    expect(requests.at(-1)).toEqual({
      queryId: 'q-all', skip: perPage, take: perPage, sortColumns: [{ property: 'FirstName', direction: 'desc' }],
    });
    events.next({ type: 'result', result: { ...pageOf(rowOf('people/9', 'Zed')), skip: perPage } });

    expect((await second).data.map(r => r.id)).toEqual(['people/9']);
    expect(live.watchQuery).toHaveBeenCalledTimes(1);
  });

  /**
   * Defect 2, at the grid: a push nobody waited for re-fetches through the datatable (page and sort kept),
   * and the fetch is served the pushed page — with the added row. The streaming page patched only rows it
   * already held, so this row never appeared.
   */
  it('renders a pushed page, added rows included, through the datatable\'s reload', async () => {
    const { c, events, fetch } = await setupLive(liveQuery);
    events.next({ type: 'result', result: pageOf(rowOf('people/1', 'Alice')) });
    await fetch();
    const reload = vi.spyOn((c as any).datatable(), 'reload');

    events.next({ type: 'result', result: pageOf(rowOf('people/1', 'Alice'), rowOf('people/2', 'Bob')) });

    expect(reload).toHaveBeenCalledTimes(1);
    expect((await fetch()).data.map(r => r.id)).toEqual(['people/1', 'people/2']);
    expect(c.resultCount()).toBe(2);
  });

  /**
   * Defect 4: an error must not leave the last page up looking current. Red before: the streaming page's
   * `error` branch only set the message (`this.errorMessage.set(message.message)`) and kept `allItems`, and a
   * server-side end (close 1000 after a failed re-authorization) completed the stream silently with every
   * stale row still bound to the grid.
   */
  it('clears the rows and shows the message on a subscription error, and does not resubscribe', async () => {
    const { c, service, live, events, fetch } = await setupLive(liveQuery);
    events.next({ type: 'result', result: pageOf(rowOf('people/1', 'Alice')) });
    expect((await fetch()).data).toHaveLength(1);
    const reload = vi.spyOn((c as any).datatable(), 'reload');

    events.next({ type: 'error', code: 'unavailable', message: 'This list is not available.' });

    expect(c.errorMessage()).toBe('spark.query.unavailable');
    expect(c.isLive()).toBe(false);
    expect(reload).toHaveBeenCalled();
    expect((await fetch()).data).toEqual([]);
    expect((await fetch(2)).data).toEqual([]);
    expect(c.resultCount()).toBe(0);
    expect(live.watchQuery).toHaveBeenCalledTimes(1);
    expect(service.executeQuery).not.toHaveBeenCalled();
  });

  /**
   * #268 M6: the (error) output fired for an /execute failure but stayed silent for the same refusal over the
   * socket, so a host that hid its chrome on (error) kept it up over an empty, failed grid. Red before: no emit.
   */
  it('emits (error) for a live error with the status /execute would have answered', async () => {
    const { c, events } = await setupLive(liveQuery);
    const emitted: any[] = [];
    c.error.subscribe(e => emitted.push(e));

    events.next({ type: 'error', code: 'unavailable', message: 'This list is not available.' });
    events.next({ type: 'error', code: 'limit', message: 'Too many subscriptions' });

    expect(emitted.map(e => [e.status, e.error?.code])).toEqual([[404, 'unavailable'], [429, 'limit']]);
    expect(emitted[1].error.error).toBe('Too many subscriptions');
  });

  it('shows the server\'s message for an error other than `unavailable`', async () => {
    const { c, events } = await setupLive(liveQuery);
    events.next({ type: 'error', code: 'invalid', message: 'Unknown sort column' });
    expect(c.errorMessage()).toBe('Unknown sort column');
  });

  it('[live]="false" keeps a live query on http', async () => {
    const { c, service, live } = await setupLive(liveQuery, { live: false });
    expect(c.isLive()).toBe(false);
    expect(live.watchQuery).not.toHaveBeenCalled();
    expect(service.executeQuery).toHaveBeenCalled();
  });

  it('[live]="true" follows a query that is not live by itself', async () => {
    const { c, service, live } = await setupLive(allPeopleQuery, { live: true });
    expect(c.isLive()).toBe(true);
    expect(live.watchQuery).toHaveBeenCalledTimes(1);
    expect(service.executeQuery).not.toHaveBeenCalled();
  });

  it('a server refresh (#319) re-renders the held page without an http fetch', async () => {
    const { fixture, c, service, events, fetch } = await setupLive(liveQuery);
    events.next({ type: 'result', result: pageOf(rowOf('people/1', 'Alice')) });
    await fetch();
    const reload = vi.spyOn(c, 'reload');

    TestBed.inject(SparkQueryRefreshService).request('q-all');
    fixture.detectChanges();
    await settle(fixture);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(service.executeQuery).not.toHaveBeenCalled();
  });

  it('leaves the subscription when it is destroyed', async () => {
    const { fixture, events } = await setupLive(liveQuery);
    expect(events.observed).toBe(true);
    fixture.destroy();
    expect(events.observed).toBe(false);
  });
});

/** A query view (#819) that shows what it was told, and remembers every instance made. */
@Component({
  selector: 'spark-test-query-view',
  template: '<div class="test-view">{{ context().query.name }} {{ context().parent?.id }}</div>',
})
class TestQueryView {
  static instances: TestQueryView[] = [];
  readonly context = input.required<SparkQueryViewContext>();
  constructor() { TestQueryView.instances.push(this); }
}

// #819 M3: SPARK_QUERY_VIEWS, a view drawn in place of the grid's selection bar and datatable.
describe('SparkQueryGridComponent query views (SPARK_QUERY_VIEWS)', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
    TestQueryView.instances = [];
  });

  /** A view of AllPeople on the query page only. */
  function pageView(overrides: Partial<SparkQueryView> = {}): SparkQueryView {
    return {
      id: 'test-view',
      component: TestQueryView,
      matches: (query, _type, host) => query.name === 'AllPeople' && host === 'page',
      ...overrides,
    };
  }

  async function setupWith(views: SparkQueryView[], inputs: Record<string, unknown> = {}, overrides: Partial<Record<string, unknown>> = {}) {
    const service = makeService(overrides);
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SparkService, useValue: service },
        { provide: SparkLanguageService, useValue: langStub },
        { provide: SPARK_ATTRIBUTE_RENDERERS, useValue: [] },
        provideSpark(withQueryViews(...views)),
      ],
    });
    const fixture = TestBed.createComponent(SparkQueryGridComponent);
    fixture.componentRef.setInput('queryId', 'q-all');
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, c: fixture.componentInstance, service, el: fixture.nativeElement as HTMLElement };
  }

  /** What the view drawn last was told. */
  function context(): SparkQueryViewContext {
    return TestQueryView.instances.at(-1)!.context();
  }

  const page = { page: 1, perPage: 500, sortColumns: [] } as any;

  it('a matching view replaces the selection bar and the datatable; the notifications stay', async () => {
    const { c, el } = await setupWith([pageView()], { viewHost: 'page' });

    expect(c.activeView()?.id).toBe('test-view');
    expect(el.querySelector('.test-view')?.textContent).toContain('AllPeople');
    expect(el.querySelector('bs-datatable')).toBeNull();
    expect(el.querySelector('.spark-selection-bar')).toBeNull();
    expect(el.querySelector('spark-page-notifications')).not.toBeNull();
  });

  it('keeps the datatable on a card when the view matches the page only, and for a query it does not match', async () => {
    const card = await setupWith([pageView()]);
    expect(card.c.activeView()).toBeNull();
    expect(card.el.querySelector('bs-datatable')).not.toBeNull();
    expect(card.el.querySelector('.test-view')).toBeNull();

    TestBed.resetTestingModule();
    const other = await setupWith([pageView({ matches: query => query.name === 'Other' })], { viewHost: 'page' });
    expect(other.c.activeView()).toBeNull();
    expect(other.el.querySelector('bs-datatable')).not.toBeNull();
  });

  it("the view's rows come from Spark's fetch, with the parent, and the page's notifications follow them", async () => {
    const notification = { message: 'Delete a drawing first.', kind: 'warning' };
    const executeQuery = vi.fn().mockResolvedValue({ ...samplePage, notifications: [notification], disabledActions: [] });
    const { c, service } = await setupWith([pageView()], { viewHost: 'page', parentId: 'folders/a', parentType: 'Folder' }, { executeQuery });

    // No datatable asks for a page: the view does.
    expect(service.executeQuery).not.toHaveBeenCalled();
    const result = await context().fetch(page);

    expect(result.data.map(r => r.id)).toEqual(['people/1']);
    expect(service.executeQuery.mock.calls[0][1]).toEqual(expect.objectContaining({ parentId: 'folders/a', parentType: 'Folder', take: 500 }));
    expect(context().parent).toEqual({ id: 'folders/a', type: 'Folder' });
    expect(c.resultCount()).toBe(1);
    expect(c.notifications()).toEqual([notification]);
  });

  it("setSelection drives the toolbar's rules, as ticked rows do", async () => {
    const open = { name: 'Open', label: { en: 'Open' }, showedOn: 'both', selectionRule: '=1', refreshOnCompleted: false } as any;
    const { c } = await setupWith([pageView()], { viewHost: 'page' }, { getCustomActions: vi.fn().mockResolvedValue([open]) });
    const action = c.toolbarActions().find(a => a.name === 'Open')!;
    expect(c.isToolbarActionEnabled(action)).toBe(false);

    context().setSelection([samplePage.items[0]]);

    expect(c.selection().map(r => r.id)).toEqual(['people/1']);
    expect(context().selection().map(r => r.id)).toEqual(['people/1']);
    expect(context().selectionMode()).toBe('multiple');
    expect(c.isToolbarActionEnabled(action)).toBe(true);
  });

  it('a reload, and an action that refreshes on completion, bump the reload token', async () => {
    const touch = { name: 'Touch', label: { en: 'Touch' }, showedOn: 'both', selectionRule: '>=1', refreshOnCompleted: true } as any;
    const { c } = await setupWith([pageView()], { viewHost: 'page' }, { getCustomActions: vi.fn().mockResolvedValue([touch]) });
    const before = context().reloadToken();

    c.reload();
    expect(context().reloadToken()).toBe(before + 1);

    context().setSelection([samplePage.items[0]]);
    await c.onCustomAction(touch);
    expect(context().reloadToken()).toBe(before + 2);
  });

  it("the context carries the columns, each cell as the grid draws it, and an error for the grid's alert", async () => {
    const { fixture, el } = await setupWith([pageView()], { viewHost: 'page' });
    await context().fetch(page);
    fixture.detectChanges();

    const [column] = context().columns();
    expect(column.name).toBe('FirstName');
    expect(context().cellValue(samplePage.items[0], column)).toBe('Alice');

    context().showError('That folder does not exist.');
    fixture.detectChanges();
    expect(el.querySelector('bs-alert')?.textContent).toContain('That folder does not exist.');
    context().showError(null);
    fixture.detectChanges();
    expect(el.querySelector('bs-alert')).toBeNull();
  });

  it('the context offers New as the grid does: not once the fetched result withholds it', async () => {
    const executeQuery = vi.fn().mockResolvedValue({ ...samplePage, disabledActions: ['New'] });
    await setupWith([pageView()], { viewHost: 'page' }, { executeQuery });

    await context().fetch(page);
    expect(context().offersCreate()).toBe(false);

    executeQuery.mockResolvedValue(samplePage);
    await context().fetch(page);
    expect(context().offersCreate()).toBe(true);
  });

  it('a preset filter that names no attribute reloads nothing; one that does, reloads', async () => {
    const { fixture } = await setupWith([pageView()], { viewHost: 'page' });
    const before = context().reloadToken();

    fixture.componentRef.setInput('presetFilters', [{ name: 'shared', includes: ['1'] }]);
    fixture.detectChanges();
    await settle(fixture);
    expect(context().reloadToken()).toBe(before);

    fixture.componentRef.setInput('presetFilters', [{ name: 'FirstName', includes: ['Alice'] }]);
    fixture.detectChanges();
    await settle(fixture);
    expect(context().reloadToken()).toBe(before + 1);
  });

  it('opens a row where its link points, with the list as the way back', async () => {
    const { c } = await setupWith([pageView()], { viewHost: 'page' });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const clicked = vi.fn();
    c.rowClicked.subscribe(clicked);
    const row = samplePage.items[0];

    expect(context().rowLink(row)).toEqual(['/po', 'person', 'people/1']);
    context().openRow(row);

    expect(navigate).toHaveBeenCalledWith(['/po', 'person', 'people/1'], expect.objectContaining({ state: expect.any(Object) }));
    expect(clicked).toHaveBeenCalledWith(row);
  });

  it('with ownsParentScope, a new parent keeps the grid and the view: only the parent and the fetch change', async () => {
    const { fixture, c, service } = await setupWith([pageView({ ownsParentScope: true })], { viewHost: 'page', parentId: 'folders/a', parentType: 'Folder' });
    const view = TestQueryView.instances.at(-1);
    const fetchBefore = context().fetch;
    context().setSelection([samplePage.items[0]]);

    fixture.componentRef.setInput('parentId', 'folders/b');
    fixture.detectChanges();
    await settle(fixture);

    expect(service.getQuery).toHaveBeenCalledOnce();
    expect(TestQueryView.instances.at(-1)).toBe(view);
    expect(context().parent).toEqual({ id: 'folders/b', type: 'Folder' });
    expect(context().fetch).not.toBe(fetchBefore);
    expect(c.selection()).toEqual([]);
    await context().fetch(page);
    expect(service.executeQuery.mock.calls.at(-1)![1].parentId).toBe('folders/b');
  });

  it('without ownsParentScope a new parent loads the grid again, as before', async () => {
    const { fixture, service } = await setupWith([pageView()], { viewHost: 'page', parentId: 'folders/a', parentType: 'Folder' });

    fixture.componentRef.setInput('parentId', 'folders/b');
    fixture.detectChanges();
    await settle(fixture);

    expect(service.getQuery).toHaveBeenCalledTimes(2);
  });
});
