import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { signal, type Signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type {
  DialogResolver,
  FileManagerColumn,
  FileManagerColumnDef,
  FileSystemNode,
  NodeOpenEventDetail,
  OperationEventDetail,
  OperationFlags,
  UploadCancelEventDetail,
  UploadEntry,
  UploadRequestEventDetail,
} from '@mintplayer/ng-bootstrap/file-manager';
import { SparkProgress } from '@mintplayer/ng-spark/files';
import { formatFileSize, type EntityType, type PageNotification, type PersistentObject, type QueryColumn, type QueryResultItem, type SparkQuery } from '@mintplayer/ng-spark/models';
import type { SparkQueryViewContext } from '@mintplayer/ng-spark/panels';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CodeLibraryImportService } from '../codes/code-library-import.service';
import { DrawingUploadService, type UploadOptions, type UploadOutcome } from '../import/drawing-upload.service';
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
  uploads: WritableSignal<readonly UploadEntry[]>;
  uploadResults: Signal<readonly { lines: readonly string[]; warns: boolean; drawingId: string | null }[]>;
  closeResult(result: { lines: readonly string[]; warns: boolean; drawingId: string | null }): void;
  openResult(result: { lines: readonly string[]; warns: boolean; drawingId: string | null }): void;
  uploadable: Signal<boolean>;
  storageText: Signal<string | null>;
  upload(event: UploadRequestEventDetail): Promise<void>;
  cancelUpload(event: UploadCancelEventDetail): void;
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
    'app.uploadStorage': 'Storage:',
    'app.uploadLibraryAdded': '{0}: {1} added',
    'app.uploadLibraryResult': '{0}: {1} renewed, {2} added, {3} kept, {4} removed',
    'app.uploadLibraryRefused': 'refused {0}: {1}',
    'app.uploadCodes': '{0}: new {1} {2}',
    'app.uploadCodesKnown': '{0}: known {1} {2}',
  };
  const MB = 1024 * 1024;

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
  let uploader: { supported: ReturnType<typeof vi.fn>; upload: ReturnType<typeof vi.fn> };
  let codeFiles: { import: ReturnType<typeof vi.fn> };
  let offersCreate: WritableSignal<boolean>;
  let selection: WritableSignal<QueryResultItem[]>;
  let reloadToken: WritableSignal<number>;
  let context: SparkQueryViewContext;
  let fixture: ComponentFixture<LibraryViewComponent>;
  let view: View;

  type Fetched = { data: QueryResultItem[]; totalRecords: number };
  const makeContext = (
    parent: SparkQueryViewContext['parent'],
    query = { id: 'q-drawings', name: 'My_Drawings', source: 'Custom.My_Drawings', sortColumns: [] } as SparkQuery,
    fetched: (request: { page: number }) => Fetched = () => ({ data: drawings, totalRecords: drawings.length }),
  ): SparkQueryViewContext => ({
    query,
    entityType: { id: 't-drawing', name: 'Drawing' } as EntityType,
    permissions: { canQuery: true, canRead: true, canCreate: true, canEdit: true, canDelete: true },
    offersCreate,
    parent,
    deleted: null,
    selectionMode: signal('multiple'),
    selection,
    setSelection: vi.fn((rows: readonly QueryResultItem[]) => selection.set([...rows])),
    fetch: vi.fn(async (request: { page: number }) => fetched(request)),
    reloadToken,
    columns: signal([column('Kind', 12), column('Name', 1), column('Crs', 3), column('EntityCount', 6), column('ModifiedAt', 11), column('FolderId', 13), column('Library', 14)]),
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

  const mount = async (
    parent: SparkQueryViewContext['parent'] = null,
    url = '/',
    template = '',
    query?: SparkQuery,
    fetched?: (request: { page: number }) => Fetched,
  ): Promise<void> => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: HttpClient, useValue: http },
        { provide: SparkService, useValue: spark },
        { provide: DrawingUploadService, useValue: uploader },
        { provide: CodeLibraryImportService, useValue: codeFiles },
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => texts[key] ?? key, resolve: (ts?: Record<string, string>) => ts?.['en'] ?? '' } },
      ],
    });
    // The file manager is a web component; the spec drives the view's own logic, not its rendering.
    TestBed.overrideComponent(LibraryViewComponent, { set: { template, imports: [] } });
    await TestBed.inject(Router).navigateByUrl(url);
    context = makeContext(parent, query, fetched);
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
    // GET /api/mercator/drawings: the starter, and the storage the drawings take.
    http = { get: vi.fn(() => of({ drawings: [], starter, storageBytes: 12 * MB, maxStorageBytes: 500 * MB, maxDrawings: 100 })), post: vi.fn(() => of(null)) };
    uploader = { supported: vi.fn(() => true), upload: vi.fn() };
    codeFiles = { import: vi.fn() };
    offersCreate = signal(true);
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

  it("draws the query's columns: Name and ModifiedAt as the file manager's own, FolderId and a part's Library as none, each cell as the grid draws it", async () => {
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

  it('names the projects and the linked drawings of a drawing, in columns that stand there only for a list that has some (multi-board PRD D30)', async () => {
    const links = [{ holderKey: 'd1', holderName: 'Gent 1', sourceKey: 'x', sourceName: 'Amplifier' }];
    http.get.mockImplementation((url: string) =>
      of(url === '/api/mercator/projects/around?kind=Drawing' ? { drawings: [{ key: 'd1', projects: [{ key: 'p', name: 'Job' }], links }] } : { drawings: [], starter, storageBytes: 0, maxStorageBytes: MB }),
    );
    await mount();

    const columns = view.columns().filter((c): c is FileManagerColumnDef => typeof c !== 'string');
    const [project, linked] = ['Project', 'LinkedTo'].map((name) => columns.find((c) => c.name === name)!);
    expect([project.label, linked.label]).toEqual(['app.libProject', 'app.libLinkedTo']);
    expect([project, linked].map((c) => c.value!(node('drawings/d1')!))).toEqual(['Job', 'Amplifier']);
    expect([project, linked].map((c) => c.format!(node('drawings/d3')!, 'en'))).toEqual(['—', '—']);
    expect(project.format!(node('folders/f1')!, 'en')).toBe('');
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

  it('serves a PCB list in the PCB tree: its folders, every page, no starter or upload, and a delete counts the kinds it hides', async () => {
    // PCB PRD §5.4 L8: the three PCB lists share the PCB folders, and each shows its own kind in them.
    const symbols = Array.from({ length: 1000 }, (_, n) => row(`drawings/s${n}`, { Name: `Symbol ${n}`, FolderId: n === 0 ? 'folders/f2' : null, Kind: 'PcbSymbol' }));
    const more = [row('drawings/s1000', { Name: 'Symbol 1000', FolderId: null, Kind: 'PcbSymbol' })];
    http.get = vi.fn((url: string) =>
      url === '/api/mercator/drawings?kind=PcbFootprint'
        ? of({ drawings: [{ folderId: 'folders/f2' }, { folderId: 'folders/f1' }, { folderId: null }] })
        : throwError(() => new HttpErrorResponse({ status: 404 })),
    );
    spark.newObject = vi.fn(async (type: string) => po(type, '', { Name: null, ParentId: null, Scope: null }));
    await mount(null, '/', '', { id: 'q-symbols', name: 'My_PcbSymbols', source: 'Custom.My_PcbSymbols', sortColumns: [] } as SparkQuery, (request) =>
      request.page === 1 ? { data: symbols, totalRecords: 1001 } : { data: more, totalRecords: 1001 },
    );

    expect(spark.executeQuery).toHaveBeenLastCalledWith('my-pcb-folders', { take: 1000 });
    expect((context.fetch as ReturnType<typeof vi.fn>).mock.calls.map(([request]) => request.page)).toEqual([1, 2]);
    expect(node('drawings/s1000')?.parentId).toBeNull();
    expect(node(SHARED_ID)).toBeUndefined();
    expect(node(STARTER_ID)).toBeUndefined();
    expect(http.get.mock.calls.map(([url]) => url)).toEqual(['/api/mercator/drawings?kind=PcbDesign', '/api/mercator/drawings?kind=PcbFootprint', '/api/mercator/projects/around?kind=PcbSymbol']);
    expect(view.allowOperations().upload).toBe(false);
    // A part has no coordinate system or linework, and the list holds one kind; its library is a column (the plans' list has none).
    expect(view.columns().map((c) => (typeof c === 'string' ? c : c.name))).toEqual(['name', 'EntityCount', 'modifiedAt', 'Library']);

    // Two footprints are in the folders, out of sight: the delete takes them, and says so.
    void view.dialogResolver({ kind: 'confirm', intent: 'delete', message: '', nodeIds: ['folders/f1'] });
    expect(view.dialog()?.message).toBe('Delete "One"? Inside: 1 folder and 3 drawings.');
    view.closeDialog(false);
    await view.apply({ kind: 'delete', nodeIds: ['folders/f1'] });
    expect(spark.deleteMany.mock.calls[0]).toEqual(['Folder', [{ id: 'folders/f1', etag: 'etag-folders/f1' }], { queryId: 'my-pcb-folders' }]);

    // A new folder goes into the PCB tree.
    await view.apply({ kind: 'new-folder', parentId: null, name: 'Amplifiers' });
    const created = spark.create.mock.calls[0][1] as PersistentObject;
    expect(Object.fromEntries(created.attributes.map((a) => [a.name, a.value]))).toEqual({ Name: 'Amplifiers', ParentId: null, Scope: 'Pcb' });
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

  // ─── Upload (D16, D7) ──────────────────────────────────────────────────────────

  /** What the file manager adds to `uploads`, then asks for: the files, pending, into a folder. */
  const request = (folderId: string | null, ...names: string[]): UploadRequestEventDetail => {
    const uploads: UploadEntry[] = names.map((name, i) => ({
      id: `u${i + 1}`,
      file: new File(['0'], name),
      name,
      targetFolderId: folderId,
      progress: 0,
      status: 'pending',
    }));
    view.uploads.set(uploads);
    return { files: uploads.map((u) => u.file), targetFolderId: folderId, uploads, conflictResolutions: [] };
  };
  const status = (id: string) => view.uploads().find((u) => u.id === id);
  /** An upload that makes drawing `key` in `folderId`, as the server would list it afterwards (a new array, as a fetch answers). */
  const makes = (key: string, folderId: string | null, kind = 'Drawing'): UploadOutcome => {
    drawings = [...drawings, row(`drawings/${key}`, { Name: key, FolderId: folderId, Kind: kind, ModifiedAt: '2026-12-10T10:00:00Z' })];
    return { keys: [key], folderId: null };
  };
  /** Waits for what the view does after the uploads: it selects on the next turn, after the file manager's folder change. */
  const afterwards = async (): Promise<void> => {
    await settle();
    await new Promise((resolve) => setTimeout(resolve));
    await settle();
  };

  it('offers Upload only while the list offers New', async () => {
    await mount();
    expect(view.uploadable()).toBe(true);
    expect(view.allowOperations().upload).toBe(true);

    offersCreate.set(false);
    expect(view.uploadable()).toBe(false);
    expect(view.allowOperations().upload).toBe(false);
  });

  it('offers no Upload on a browser that cannot import', async () => {
    uploader.supported.mockReturnValue(false);
    await mount();
    expect(view.uploadable()).toBe(false);
  });

  it('uploads the files into the folder one at a time, then selects the new drawings there', async () => {
    await mount({ id: 'folders/f1', type: 'Folder' }, '/?parentId=folders%2Ff1&parentType=Folder');
    let running = 0;
    let most = 0;
    uploader.upload.mockImplementation(async (file: File, folderId: string | null) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve));
      running--;
      return makes(file.name === 'a.dxf' ? 'ka' : 'kb', folderId);
    });

    await view.upload(request('folders/f1', 'a.dxf', 'b.dxf'));
    await afterwards();

    expect(uploader.upload.mock.calls.map((call) => [(call[0] as File).name, call[1]])).toEqual([
      ['a.dxf', 'folders/f1'],
      ['b.dxf', 'folders/f1'],
    ]);
    expect(most).toBe(1);
    expect(view.uploads().map((u) => u.status)).toEqual(['done', 'done']);
    expect(context.fetch).toHaveBeenCalledTimes(2);
    expect(view.selectedIds()).toEqual(['drawings/ka', 'drawings/kb']);
    expect(context.openRow).not.toHaveBeenCalled();
  });

  it('opens the drawing of a single DWG, DXF or PYT, as Upload did', async () => {
    await mount();
    uploader.upload.mockImplementation(async (_file: File, folderId: string | null) => makes('kn', folderId));

    await view.upload(request(null, 'Gent 1.dwg'));
    await afterwards();

    expect(context.openRow).toHaveBeenCalledWith(expect.objectContaining({ id: 'drawings/kn' }));
  });

  it("opens the folder a library made, with its style drawings selected, and names the folder freely among its siblings", async () => {
    await mount({ id: 'folders/f1', type: 'Folder' }, '/?parentId=folders%2Ff1&parentType=Folder');
    spark.create.mockImplementation(async (_type: string, data: PersistentObject) => {
      folders = [...folders, row('folders/new', { Name: data.attributes.find((a) => a.name === 'Name')?.value, ParentId: 'folders/f1' })];
      return { ...data, id: 'folders/new' };
    });
    uploader.upload.mockImplementation(async (_file: File, _folderId: string | null, options: UploadOptions) => {
      // "Two" is taken in folders/f1.
      const folderId = await options.makeFolder('Two', 'folders/f1');
      makes('k1', folderId, 'StyleDrawing');
      makes('k2', folderId, 'StyleDrawing');
      return { keys: ['k1', 'k2'], folderId };
    });

    await view.upload(request('folders/f1', 'Two.lib'));
    await afterwards();

    const made = spark.create.mock.calls[0][1] as PersistentObject;
    expect(Object.fromEntries(made.attributes.map((a) => [a.name, a.value]))).toEqual({ Name: 'Two (2)', ParentId: 'folders/f1' });
    expect(TestBed.inject(Router).url).toContain('parentId=folders%2Fnew');
    expect(view.folderId()).toBe('folders/new');
    expect(view.selectedIds()).toEqual(['drawings/k1', 'drawings/k2']);
    expect(context.openRow).not.toHaveBeenCalled();
  });

  it('says what a library brought: how many when it is all new, else also what was there before and what was refused', async () => {
    await mount();
    const brought = (library: NonNullable<UploadOutcome['library']>) => uploader.upload.mockImplementation(async (_file: File, folderId: string | null) => ({ ...makes('kl', folderId, 'StyleDrawing'), library }));

    brought({ renewed: 0, added: 12, kept: 0, removed: 0, refused: [] });
    await view.upload(request(null, 'Two.lib'));
    expect(view.uploadResults()).toEqual([{ lines: ['Two.lib: 12 added'], warns: false, drawingId: null }]);

    brought({ renewed: 11, added: 2, kept: 1, removed: 0, refused: ['One/Tree'] });
    await view.upload(request(null, 'Two.lib'));
    expect(view.uploadResults().map(({ lines }) => lines)).toEqual([['Two.lib: 12 added'], ['Two.lib: 11 renewed, 2 added, 1 kept, 0 removed', 'refused 1: One/Tree']]);

    view.closeResult(view.uploadResults()[0]);
    expect(view.uploadResults()).toHaveLength(1);
    view.closeResult(view.uploadResults()[0]);
    expect(view.uploadResults()).toEqual([]);
    await afterwards();
  });

  // docs/mercator_field_data_PRD.md D2: a survey and its code file are uploaded together, in any order.
  describe('a survey with its code file', () => {
    const library = { id: 'codelibraries/1', name: 'Office', features: [{}, {}] };

    it('makes the code file a library first, draws the survey with it, and opens the drawing', async () => {
      await mount();
      codeFiles.import.mockResolvedValue({ id: library.id, library, isNew: true });
      uploader.upload.mockImplementation(async (_file: File, folderId: string | null) => ({ ...makes('ks', folderId), notes: [] }));

      await view.upload(request(null, 'a.job', 'Office.fxl'));

      expect(codeFiles.import.mock.calls.map(([file]) => (file as File).name)).toEqual(['Office.fxl']);
      expect(uploader.upload.mock.calls.map(([file, , options]) => [(file as File).name, (options as UploadOptions).libraries])).toEqual([['a.job', [library]]]);
      expect(view.uploads().map((u) => u.status)).toEqual(['done', 'done']);
      expect(view.uploadResults()).toMatchObject([{ lines: ['Office.fxl: new Office 2'], warns: false }]);
      expect(context.openRow).toHaveBeenCalledTimes(1);
    });

    it('draws the survey also when the code file fails, and stays here with the reason', async () => {
      await mount();
      codeFiles.import.mockRejectedValue(new Error('No codes.'));
      uploader.upload.mockImplementation(async (_file: File, folderId: string | null) => ({ ...makes('ks', folderId), notes: [] }));

      await view.upload(request(null, 'Office.fxl', 'a.job'));

      expect(view.uploads().map((u) => u.status)).toEqual(['error', 'done']);
      expect((uploader.upload.mock.calls[0][2] as UploadOptions).libraries).toEqual([]);
      expect(context.openRow).not.toHaveBeenCalled();
    });

    it('says that a code file by itself was a library already', async () => {
      await mount();
      codeFiles.import.mockResolvedValue({ id: library.id, library, isNew: false });
      await view.upload(request(null, 'Office.CDF'));
      expect(view.uploadResults()).toMatchObject([{ lines: ['Office.CDF: known Office 2'] }]);
      expect(uploader.upload).not.toHaveBeenCalled();
    });
  });

  it('stays here with a single survey that has something to tell, and opens its drawing from there (survey upload PRD D7)', async () => {
    await mount();
    uploader.upload.mockImplementation(async (_file: File, folderId: string | null) => ({ ...makes('ks', folderId), notes: ['a.job: 3 points', 'near 1: S1 (14 mm)'] }));

    await view.upload(request(null, 'a.job'));
    await afterwards();

    expect(context.openRow).not.toHaveBeenCalled();
    expect(view.selectedIds()).toEqual(['drawings/ks']);
    expect(view.uploadResults()).toEqual([{ lines: ['a.job: 3 points', 'near 1: S1 (14 mm)'], warns: true, drawingId: 'drawings/ks' }]);
    view.openResult(view.uploadResults()[0]);
    expect(context.openRow).toHaveBeenCalledWith(expect.objectContaining({ id: 'drawings/ks' }));
  });

  it('opens the drawing of a single survey with nothing to tell, as it does any drawing', async () => {
    await mount();
    uploader.upload.mockImplementation(async (_file: File, folderId: string | null) => ({ ...makes('ks', folderId), notes: [] }));

    await view.upload(request(null, 'a.job'));
    await afterwards();

    expect(view.uploadResults()).toEqual([]);
    expect(context.openRow).toHaveBeenCalledWith(expect.objectContaining({ id: 'drawings/ks' }));
  });

  it("shows why a file failed, and goes on with the next", async () => {
    await mount();
    uploader.upload
      .mockRejectedValueOnce(new Error('You have 100 drawings, the most allowed is 100. Delete one first.'))
      .mockImplementationOnce(async (_file: File, folderId: string | null) => makes('kb', folderId));

    await view.upload(request(null, 'a.dxf', 'b.dxf'));
    await afterwards();

    expect(status('u1')).toEqual(expect.objectContaining({ status: 'error', error: 'You have 100 drawings, the most allowed is 100. Delete one first.' }));
    expect(status('u2')?.status).toBe('done');
  });

  it('stops the file under way on Cancel, and skips one cancelled before its turn', async () => {
    await mount();
    let signal: AbortSignal | undefined;
    uploader.upload.mockImplementation(
      (_file: File, _folderId: string | null, options: UploadOptions) =>
        new Promise((_resolve, reject) => {
          signal = options.signal;
          options.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );

    const uploading = view.upload(request(null, 'a.dxf', 'b.dxf'));
    await settle();
    // What the file manager does on Cancel: marks the entries cancelled, then says so.
    view.uploads.update((list) => list.map((u) => ({ ...u, status: 'cancelled' as const })));
    view.cancelUpload({ id: 'u1', upload: status('u1')! });
    await uploading;

    expect(signal?.aborted).toBe(true);
    expect(view.uploads().map((u) => u.status)).toEqual(['cancelled', 'cancelled']);
    expect(uploader.upload).toHaveBeenCalledTimes(1);
  });

  it("shows the phase under way in the file's row, with its figures", async () => {
    await mount();
    let progress: SparkProgress | undefined;
    let finish!: () => void;
    uploader.upload.mockImplementation(async (_file: File, folderId: string | null, options: UploadOptions) => {
      progress = new SparkProgress([{ key: 'head', label: 'Reading', unit: 'bytes', total: 4 * MB }]);
      options.progress(progress);
      progress.report('head', 1 * MB);
      await new Promise<void>((resolve) => (finish = resolve));
      return makes('ka', folderId);
    });

    const uploading = view.upload(request(null, 'a.dxf'));
    await settle();
    expect(status('u1')).toEqual(expect.objectContaining({ status: 'uploading', phase: `Reading ${formatFileSize(1 * MB)} / ${formatFileSize(4 * MB)}` }));

    finish();
    await uploading;
    expect(status('u1')).toEqual(expect.objectContaining({ status: 'done', phase: null }));
  });

  it('says how much storage the drawings take, below the list', async () => {
    await mount();
    expect(http.get).toHaveBeenCalledWith('/api/mercator/drawings');
    expect(view.storageText()).toBe(`Storage: ${formatFileSize(12 * MB)} / ${formatFileSize(500 * MB)}`);
  });
});
