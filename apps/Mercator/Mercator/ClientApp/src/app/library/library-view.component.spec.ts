import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { signal, type Signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { DialogResolver, FileManagerColumn, FileManagerColumnDef, FileSystemNode, NodeOpenEventDetail, OperationEventDetail, OperationFlags } from '@mintplayer/ng-bootstrap/file-manager';
import type { EntityType, PageNotification, PersistentObject, QueryColumn, QueryResultItem, SparkQuery } from '@mintplayer/ng-spark/models';
import type { SparkQueryViewContext } from '@mintplayer/ng-spark/panels';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTHING, rowValue, SHARED_ID, STARTER_ID } from './library-nodes';
import { LibraryViewComponent } from './library-view.component';

/** What the spec reads and drives of the view; the template's bindings in the app. */
interface View {
  nodes: Signal<FileSystemNode[]>;
  folderId: WritableSignal<string | null>;
  selectedIds: WritableSignal<readonly string[]>;
  allowOperations: Signal<OperationFlags>;
  folderNotices: Signal<readonly PageNotification[]>;
  columns: Signal<FileManagerColumn[]>;
  hrefFor: Signal<(node: FileSystemNode) => string | null>;
  dialog: Signal<{ message: string | null } | null>;
  dialogResolver: DialogResolver;
  closeDialog(result: string | boolean | null): void;
  apply(op: OperationEventDetail): Promise<void>;
  navigateTo(folderId: string | null): void;
  open(event: NodeOpenEventDetail): void;
}

/** The file manager on My drawings (docs/mercator_drawing_folders_PRD.md M4), over a stubbed grid and Spark. */
describe('LibraryViewComponent', () => {
  const row = (id: string, values: Record<string, unknown>): QueryResultItem => ({
    id,
    etag: `etag-${id}`,
    href: `/d/${encodeURIComponent(id)}`,
    values: Object.entries(values).map(([key, value]) => ({ key, value })),
  });
  const po = (type: string, id: string, values: Record<string, unknown>): PersistentObject => ({
    id,
    name: '',
    objectTypeId: type,
    etag: `etag-${id}`,
    attributes: Object.entries(values).map(([name, value], order) => ({ id: name, name, value, dataType: 'string', isRequired: false, isReadOnly: false, order, rules: [] })),
  });
  const column = (name: string, order: number): QueryColumn => ({ name, order, dataType: 'string', label: { en: name } });
  const starter = { key: '00000000-0000-4000-8000-000000000d46', name: 'Mercator styles', kind: 'StyleDrawing' };
  const texts: Record<string, string> = {
    'app.libShared': 'Shared with me',
    'app.libDeleteOne': 'Delete "{0}"?',
    'app.libDeleteMany': 'Delete {0} items?',
    'app.libDeleteInside': 'Inside: {0} and {1}.',
    'app.libFolderCountOne': '1 folder',
    'app.libFolderCount': '{0} folders',
    'app.libDrawingCountOne': '1 drawing',
    'app.libDrawingCount': '{0} drawings',
  };

  let folders: QueryResultItem[];
  let drawings: QueryResultItem[];
  let folderResult: { disabledActions?: string[]; notifications?: PageNotification[] };
  let spark: {
    executeQuery: ReturnType<typeof vi.fn>;
    newObject: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    deleteMany: ReturnType<typeof vi.fn>;
  };
  let http: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
  let selection: WritableSignal<QueryResultItem[]>;
  let reloadToken: WritableSignal<number>;
  let context: SparkQueryViewContext;
  let fixture: ComponentFixture<LibraryViewComponent>;
  let view: View;

  const makeContext = (parent: SparkQueryViewContext['parent']): SparkQueryViewContext => ({
    query: { id: 'q-drawings', name: 'My_Drawings', source: 'Custom.My_Drawings', sortColumns: [] } as SparkQuery,
    entityType: { id: 't-drawing', name: 'Drawing' } as EntityType,
    permissions: { canQuery: true, canRead: true, canCreate: true, canEdit: true, canDelete: true },
    parent,
    deleted: null,
    selectionMode: signal('multiple'),
    selection,
    setSelection: vi.fn((rows: readonly QueryResultItem[]) => selection.set([...rows])),
    fetch: vi.fn(async () => ({ data: drawings, totalRecords: drawings.length })),
    reloadToken,
    columns: signal([column('Kind', 12), column('Name', 1), column('Crs', 3), column('EntityCount', 6), column('ModifiedAt', 11), column('FolderId', 13)]),
    cellValue: (r: QueryResultItem, c: QueryColumn) => (c.name === 'Kind' ? (rowValue(r, 'Kind') === 'StyleDrawing' ? 'Style drawing' : 'Drawing') : rowValue(r, c.name)),
    showError: vi.fn(),
    rowLink: (r: QueryResultItem) => (r.href ? TestBed.inject(Router).parseUrl(r.href) : null),
    openRow: vi.fn(),
  });

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  const mount = async (parent: SparkQueryViewContext['parent'] = null, url = '/', template = ''): Promise<void> => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: HttpClient, useValue: http },
        { provide: SparkService, useValue: spark },
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => texts[key] ?? key, resolve: (ts?: Record<string, string>) => ts?.['en'] ?? '' } },
      ],
    });
    // The file manager is a web component; the spec drives the view's own logic, not its rendering.
    TestBed.overrideComponent(LibraryViewComponent, { set: { template, imports: [] } });
    await TestBed.inject(Router).navigateByUrl(url);
    context = makeContext(parent);
    fixture = TestBed.createComponent(LibraryViewComponent);
    fixture.componentRef.setInput('context', context);
    view = fixture.componentInstance as unknown as View;
    await settle();
  };

  const node = (id: string): FileSystemNode | undefined => view.nodes().find((n) => n.id === id);

  beforeEach(() => {
    TestBed.resetTestingModule();
    folders = [row('folders/f1', { Name: 'One', ParentId: null }), row('folders/f2', { Name: 'Two', ParentId: 'folders/f1' })];
    drawings = [
      row('drawings/d1', { Name: 'Gent 1', FolderId: 'folders/f2', Kind: 'Drawing', ModifiedAt: '2026-12-01T10:00:00Z', Crs: 'EPSG:31370', EntityCount: 12 }),
      row('drawings/d2', { Name: 'Lost', FolderId: 'folders/gone', Kind: 'StyleDrawing', ModifiedAt: '2026-12-02T10:00:00Z' }),
      row('drawings/d3', { Name: 'Top', FolderId: null, Kind: 'Drawing', ModifiedAt: '2026-12-03T10:00:00Z' }),
    ];
    folderResult = {};
    spark = {
      executeQuery: vi.fn(async () => ({ columns: [], items: folders, totalItems: folders.length, skip: 0, take: 1000, ...folderResult })),
      newObject: vi.fn(async (type: string) => po(type, '', { Name: null, ParentId: null })),
      create: vi.fn(async (_type: string, data: PersistentObject) => data),
      get: vi.fn(async (type: string, id: string) => po(type, id, { Name: 'old' })),
      update: vi.fn(async (_type: string, _id: string, data: PersistentObject) => data),
      deleteMany: vi.fn(async () => undefined),
    };
    http = { get: vi.fn(() => of(starter)), post: vi.fn(() => of(null)) };
    selection = signal<QueryResultItem[]>([]);
    reloadToken = signal(0);
  });

  it('places each drawing in its folder, the starter in Shared with me, and a drawing of a missing folder at the top', async () => {
    await mount();

    expect(spark.executeQuery).toHaveBeenCalledWith('my-folders', { take: 1000 });
    expect(context.fetch).toHaveBeenCalledWith(expect.objectContaining({ page: 1, perPage: 1000 }));
    expect(node(SHARED_ID)).toMatchObject({ parentId: null, name: 'Shared with me', type: 'folder', allowOperations: NOTHING });
    expect(node(STARTER_ID)).toMatchObject({ parentId: SHARED_ID, name: 'Mercator styles', type: 'file', iconKey: 'style', allowOperations: NOTHING });
    expect(node('folders/f2')).toMatchObject({ parentId: 'folders/f1', name: 'Two', type: 'folder' });
    expect(node('drawings/d1')).toMatchObject({ parentId: 'folders/f2', name: 'Gent 1', type: 'file', iconKey: 'drawing', modifiedAt: '2026-12-01T10:00:00Z' });
    expect(node('drawings/d2')).toMatchObject({ parentId: null, iconKey: 'style' });
    expect(node('drawings/d3')?.parentId).toBeNull();
  });

  it("draws the query's columns: Name and ModifiedAt as the file manager's own, FolderId as none, each cell as the grid draws it", async () => {
    await mount();

    const columns = view.columns();
    expect(columns.map((c) => (typeof c === 'string' ? c : c.name))).toEqual(['name', 'Crs', 'EntityCount', 'modifiedAt', 'Kind']);
    const kind = columns[4] as FileManagerColumnDef;
    expect(kind.label).toBe('Kind');
    expect(kind.value!(node('drawings/d2')!)).toBe('Style drawing');
    const count = columns[2] as FileManagerColumnDef;
    expect(count.value!(node('drawings/d1')!)).toBe(12);
    expect(count.format!(node('drawings/d1')!, 'en')).toBe('12');
    expect(count.format!(node('folders/f1')!, 'en')).toBe('');
  });

  it('opens the folder the URL names', async () => {
    await mount({ id: 'folders/f2', type: 'Folder' });

    expect(view.folderId()).toBe('folders/f2');
  });

  it('opens Shared with me for ?shared=1', async () => {
    await mount(null, '/?shared=1');

    expect(view.folderId()).toBe(SHARED_ID);
  });

  it('opens Home for a folder that is gone, and fetches the drawings again once the URL no longer names it', async () => {
    const router = () => TestBed.inject(Router);
    await mount({ id: 'folders/gone', type: 'Folder' });

    expect(view.folderId()).toBeNull();
    expect(router().url).toBe('/');
    expect(context.showError).toHaveBeenCalledWith(null);
    expect(context.fetch).toHaveBeenCalledTimes(1);

    // The grid hands the view its new scope, as the query page does after the URL changed.
    const home = { ...context, parent: null };
    fixture.componentRef.setInput('context', home);
    await settle();

    expect(home.fetch).toHaveBeenCalledTimes(2);
  });

  it("puts the user's folder changes in the URL", async () => {
    await mount();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

    view.navigateTo('folders/f1');
    view.navigateTo(SHARED_ID);
    view.navigateTo(null);

    const params = navigate.mock.calls.map((call) => call[1]?.queryParams);
    expect(params).toEqual([
      { parentId: 'folders/f1', parentType: 'Folder', shared: null },
      { parentId: null, parentType: null, shared: 1 },
      { parentId: null, parentType: null, shared: null },
    ]);
    expect(navigate.mock.calls.every((call) => call[1]?.queryParamsHandling === 'merge' && call[1]?.preserveFragment === true)).toBe(true);
  });

  it('hands the toolbar the selected drawings, and nothing while a folder is selected', async () => {
    await mount();

    view.selectedIds.set(['drawings/d1', 'drawings/d3']);
    await settle();
    expect(selection().map((r) => r.id)).toEqual(['drawings/d1', 'drawings/d3']);

    view.selectedIds.set(['drawings/d1', 'folders/f1']);
    await settle();
    expect(selection()).toEqual([]);
  });

  it('clears its selection when the grid clears the toolbar’s, as after an action', async () => {
    await mount();
    view.selectedIds.set(['drawings/d1']);
    await settle();

    selection.set([]);
    await settle();

    expect(view.selectedIds()).toEqual([]);
  });

  it('empties its selection when the URL opens another folder, as the file manager empties its own', async () => {
    await mount();
    view.selectedIds.set(['drawings/d3']);
    await settle();

    fixture.componentRef.setInput('context', { ...context, parent: { id: 'folders/f1', type: 'Folder' } });
    await settle();

    expect(view.folderId()).toBe('folders/f1');
    expect(view.selectedIds()).toEqual([]);
  });

  it('offers no New folder past the folder quota, and says why', async () => {
    folderResult = { disabledActions: ['New'], notifications: [{ message: { en: 'You have 2 folders.' }, kind: 'Warning' } as unknown as PageNotification] };
    await mount();

    expect(view.allowOperations().newFolder).toBe(false);
    expect(view.folderNotices()).toHaveLength(1);
  });

  it('loads the library again when the grid reloads', async () => {
    await mount();

    reloadToken.set(1);
    await settle();

    expect(context.fetch).toHaveBeenCalledTimes(2);
    expect(spark.executeQuery).toHaveBeenCalledTimes(2);
  });

  it('creates a new folder where it was asked, then loads the library again', async () => {
    await mount();

    await view.apply({ kind: 'new-folder', parentId: 'folders/f1', name: 'Survey' });

    expect(spark.newObject).toHaveBeenCalledWith('Folder');
    const created = spark.create.mock.calls[0][1] as PersistentObject;
    expect(spark.create.mock.calls[0][0]).toBe('Folder');
    expect(Object.fromEntries(created.attributes.map((a) => [a.name, a.value]))).toEqual({ Name: 'Survey', ParentId: 'folders/f1' });
    await settle();
    expect(context.fetch).toHaveBeenCalledTimes(2);
  });

  it("puts the caret in a prompt's field, its name selected, after the modal has focused its close button", async () => {
    await mount(null, '/', '@if (dialog()?.prompt) { <button type="button">×</button><input #prompt data-library-prompt [value]="dialog()!.value" /> }');
    document.body.appendChild(fixture.nativeElement);

    void view.dialogResolver({ kind: 'prompt', intent: 'new-folder', label: 'Folder name', defaultValue: 'New folder' });
    await settle();
    // What the modal's focus trap does as it opens: the first focusable element, its close button.
    (fixture.nativeElement as HTMLElement).querySelector('button')!.focus();
    await new Promise((resolve) => setTimeout(resolve));

    const field = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[data-library-prompt]')!;
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'New folder'.length]);
    fixture.nativeElement.remove();
  });

  it('renames a folder and a drawing through Spark, each under its own type', async () => {
    await mount();

    await view.apply({ kind: 'rename', nodeId: 'folders/f1', previousName: 'One', newName: 'Uno' });
    await view.apply({ kind: 'rename', nodeId: 'drawings/d3', previousName: 'Top', newName: 'Boven' });

    expect(spark.get.mock.calls).toEqual([['Folder', 'folders/f1'], ['Drawing', 'drawings/d3']]);
    expect(spark.update.mock.calls.map((call) => [call[0], call[1], (call[2] as PersistentObject).attributes.find((a) => a.name === 'Name')?.value])).toEqual([
      ['Folder', 'folders/f1', 'Uno'],
      ['Drawing', 'drawings/d3', 'Boven'],
    ]);
  });

  it('asks before a delete with what goes with it, and deletes the chosen that are not inside another', async () => {
    await mount();

    const answer = view.dialogResolver({ kind: 'confirm', intent: 'delete', message: '', nodeIds: ['folders/f1', 'drawings/d1', 'drawings/d3'] });
    expect(view.dialog()?.message).toBe('Delete 2 items? Inside: 1 folder and 1 drawing.');
    view.closeDialog(true);
    expect(await answer).toBe(true);

    const done = view.apply({ kind: 'delete', nodeIds: ['folders/f1', 'drawings/d1', 'drawings/d3'] });
    // Gone at once, before the server answers.
    expect(['folders/f1', 'folders/f2', 'drawings/d1', 'drawings/d3'].map(node)).toEqual([undefined, undefined, undefined, undefined]);
    await done;

    expect(spark.deleteMany.mock.calls).toEqual([
      ['Folder', [{ id: 'folders/f1', etag: 'etag-folders/f1' }], { queryId: 'my-folders' }],
      ['Drawing', [{ id: 'drawings/d3', etag: 'etag-drawings/d3' }], { queryId: 'q-drawings' }],
    ]);
  });

  it('opens the nearest folder that stays when the open folder is deleted', async () => {
    await mount({ id: 'folders/f2', type: 'Folder' });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

    await view.apply({ kind: 'delete', nodeIds: ['folders/f2'] });

    expect(view.folderId()).toBe('folders/f1');
    expect(navigate.mock.calls[0][1]?.queryParams).toEqual({ parentId: 'folders/f1', parentType: 'Folder', shared: null });
  });

  it('renames a clashing folder first, then moves everything in one request', async () => {
    await mount();

    await view.apply({
      kind: 'paste',
      mode: 'cut',
      sourceIds: ['folders/f2', 'drawings/d3'],
      targetFolderId: null,
      conflicts: { 'folders/f2': { action: 'rename', newName: 'Two (2)' } },
    });

    expect(spark.update.mock.calls[0][1]).toBe('folders/f2');
    expect((spark.update.mock.calls[0][2] as PersistentObject).attributes.find((a) => a.name === 'Name')?.value).toBe('Two (2)');
    expect(http.post).toHaveBeenCalledWith('/api/mercator/library/move', { sourceIds: ['folders/f2', 'drawings/d3'], targetFolderId: null });
    expect(spark.update.mock.invocationCallOrder[0]).toBeLessThan(http.post.mock.invocationCallOrder[0]);
  });

  it("shows the server's reason when an operation fails, and loads what is saved", async () => {
    await mount();
    http.post.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'folder.name', message: 'A folder named "Two" already exists there.' } })),
    );

    await view.apply({ kind: 'paste', mode: 'cut', sourceIds: ['folders/f2'], targetFolderId: null });
    await settle();

    expect(context.showError).toHaveBeenCalledWith('A folder named "Two" already exists there.');
    expect(context.fetch).toHaveBeenCalledTimes(2);
  });

  it('opens a drawing as its row, and links the starter to its own page', async () => {
    await mount();

    view.open({ node: node('drawings/d3')! });
    expect(context.openRow).toHaveBeenCalledWith(drawings[2]);

    expect(view.hrefFor()(node(STARTER_ID)!)).toBe('/d/drawings%2F00000000-0000-4000-8000-000000000d46');
    expect(view.hrefFor()(node('drawings/d1')!)).toBe('/d/drawings%2Fd1');
    expect(view.hrefFor()(node('folders/f1')!)).toBeNull();
  });
});
