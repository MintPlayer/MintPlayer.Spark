import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, PendingTasks, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, UrlTree } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import type { SortColumn } from '@mintplayer/ng-bootstrap/datatable';
import {
  BsFileManagerComponent,
  type ConflictResolver,
  type DialogResolver,
  type FileManagerClashPredicate,
  type FileManagerDialogRequest,
  type FileSystemNode,
  type NodeOpenEventDetail,
  type OperationEventDetail,
  type OperationFlags,
  type OperationKind,
  type UploadCancelEventDetail,
  type UploadEntry,
  type UploadNameResolver,
  type UploadRequestEventDetail,
  type UploadUpdate,
} from '@mintplayer/ng-bootstrap/file-manager';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import type { SparkProgress } from '@mintplayer/ng-spark/files';
import { formatFileSize, type PageNotification, type QueryResultItem } from '@mintplayer/ng-spark/models';
import { SparkPageNotificationsComponent } from '@mintplayer/ng-spark/page-notifications';
import type { SparkQueryViewContext } from '@mintplayer/ng-spark/panels';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { describeSparkError, SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { firstValueFrom, map } from 'rxjs';
import { CodeLibraryImportService, isCodeFile } from '../codes/code-library-import.service';
import type { CodeLibrary } from '../codes/code-rows';
import { drawingNameOf, DrawingUploadService, isLibrary } from '../import/drawing-upload.service';
import { refusalText, type Refusal } from '../import/refusal';
import { fillText } from '../fill-text';
import { placesOf, type DrawingPlace } from '../projects/drawing-places';
import type { LibraryChoice, LibraryQuestion, LibrarySummary } from '../import/library-replace';
import { LibraryReplaceDialogComponent } from './library-replace-dialog.component';
import {
  deletionOf,
  drawingIdOf,
  FOLDER_TYPE,
  freeFolderName,
  hiddenInside,
  type LibraryInfo,
  libraryColumns,
  libraryIcon,
  libraryMessages,
  libraryNodes,
  PCB_LISTS,
  placeColumns,
  rowOf,
  SHARED_ID,
  STARTER_ID,
  starterRow,
  type StarterInfo,
  survivingFolder,
  uploadPhaseText,
  withAttributeValues,
  withRowValue,
} from './library-nodes';

/** The caller's folders (`FolderActions.My_Folders`): an administrator's row filter would list everyone's. */
const MY_FOLDERS = 'my-folders';
/** The caller's PCB folders (`FolderActions.My_PcbFolders`, PCB PRD §5.4 L8), which the three PCB lists share. */
const MY_PCB_FOLDERS = 'my-pcb-folders';
/** A plan's list has no part library. */
const PLAN_UNSHOWN: ReadonlySet<string> = new Set(['Library']);
/** A part has no coordinate system or linework, and each PCB list holds one kind. */
const PART_UNSHOWN: ReadonlySet<string> = new Set(['Crs', 'Linework', 'Kind']);
/**
 * One request reads the whole library (D4): `QueryReadPath.MaxTake`, well above the quotas of 100 drawings and 200 folders.
 * A PCB kind may have 2,000 (PCB PRD D24): its list reads page by page.
 */
const TAKE = 1000;
/** `/spark/po/delete-many` deletes at most this many rows in one request. */
const DELETE_BATCH = 200;

/** What there is to say of a file that was uploaded, a line each, until the user closes it. */
interface UploadResult {
  readonly lines: readonly string[];
  /** Whether the user has to look at something. */
  readonly warns: boolean;
  /** The drawing it can be opened from here; null for a library. */
  readonly drawingId: string | null;
}

/** The prompt or confirmation the file manager asked for, in a `bs-modal`. */
interface LibraryDialog {
  prompt: boolean;
  title: string;
  label: string | null;
  value: string;
  /** Why the name was refused, when the file manager asks again (ng-bootstrap#481). */
  error: string | null;
  message: string | null;
  ok: string;
  resolve(result: string | boolean | null): void;
}

/**
 * My drawings as a file manager (docs/mercator_drawing_folders_PRD.md M4), drawn by the query grid in place of its
 * datatable (`SparkQueryView`). It loads the whole library at once (D4): the drawings through the grid's own fetch, so the
 * page's quota notices and withheld actions stay the grid's, the caller's folders through `My_Folders`, and the starter
 * style drawing, which "Shared with me" holds (D6).
 *
 * The open folder is the URL's parent (`?parentId=…&parentType=Folder`, D13), or `?shared=1`. Each operation shows at once,
 * then goes to the server, after which the library loads again; a refusal shows in the grid's alert. Upload and OS drops
 * take files into the open folder, one at a time, with their phases in the file manager's upload panel (D16).
 */
@Component({
  selector: 'app-library-view',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFileManagerComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    LibraryReplaceDialogComponent,
    SparkPageNotificationsComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './library-view.component.html',
  styleUrl: './library-view.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LibraryViewComponent {
  readonly context = input.required<SparkQueryViewContext>();

  protected readonly colors = Color;
  private readonly spark = inject(SparkService);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly lang = inject(SparkLanguageService);
  private readonly pendingTasks = inject(PendingTasks);
  private readonly uploader = inject(DrawingUploadService);
  private readonly codeFiles = inject(CodeLibraryImportService);

  /**
   * The PCB kind this list shows, or null for My drawings (PCB PRD §5.4 L8). The PCB lists share the PCB folder tree, have no
   * starter, and take no upload: an upload makes a drawing, which a PCB folder never holds.
   */
  private readonly pcbKind = computed(() => PCB_LISTS.get(this.context().query.name) ?? null);
  private readonly foldersQuery = computed(() => (this.pcbKind() === null ? MY_FOLDERS : MY_PCB_FOLDERS));
  private readonly drawings = signal<readonly QueryResultItem[]>([]);
  /** The folders of the caller's PCB drawings of the other PCB kinds, which this list does not show; a folder's delete takes them. */
  private readonly hidden = signal<readonly (string | null)[]>([]);
  private readonly folders = signal<readonly QueryResultItem[]>([]);
  private readonly starter = signal<StarterInfo | null>(null);
  /** Where the drawings belong (multi-board PRD D30), by their key. */
  private readonly places = signal<ReadonlyMap<string, DrawingPlace>>(new Map());
  private readonly folderDisabled = signal<readonly string[]>([]);
  protected readonly folderNotices = signal<readonly PageNotification[]>([]);

  protected readonly folderId = signal<string | null>(null);
  protected readonly selectedIds = signal<readonly string[]>([]);
  // D9: newest change first; folders come first under every sort.
  protected readonly sort = signal<readonly SortColumn[] | undefined>([{ property: 'modifiedAt', direction: 'descending' }]);
  // The tree's width (ng-bootstrap#481): a third of a 1280 px desktop leaves the list room for its columns.
  protected readonly treeSize = signal<number | string | null | undefined>(320);
  protected readonly pending = signal<Readonly<Record<string, OperationKind>>>({});
  protected readonly dialog = signal<LibraryDialog | null>(null);
  /** The question of a library upload that finds its library already there (D8), and what answers it. */
  private readonly replacing = signal<{ question: LibraryQuestion; resolve(choice: LibraryChoice): void } | null>(null);
  protected readonly replaceQuestion = computed(() => this.replacing()?.question ?? null);
  /** What the libraries did to the items (renewed, added, kept, removed, refused), and what there is to know of the surveys. */
  protected readonly uploadResults = signal<readonly UploadResult[]>([]);
  /** The file manager's upload panel: it adds each requested file, pending; the view reports how each goes. */
  protected readonly uploads = signal<readonly UploadEntry[]>([]);
  private readonly storage = signal<{ used: number; max: number } | null>(null);
  private readonly promptField = viewChild<ElementRef<HTMLInputElement>>('prompt');
  /** The prompt the field was last focused for: typing re-creates the dialog, and must not select the text again. */
  private focusedPrompt: LibraryDialog['resolve'] | null = null;

  protected readonly locale = computed(() => this.lang.language() || 'en');
  protected readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  protected readonly iconResolver = libraryIcon;
  // D3: folder names are unique among sibling folders; drawing names may repeat, and a folder may be named like one.
  protected readonly namesClash: FileManagerClashPredicate = (a, b) => a.type === 'folder' && b.type === 'folder';
  protected readonly messages = computed(() => {
    this.lang.language();
    return libraryMessages((key) => this.lang.t(key));
  });

  private readonly permissions = computed(() => this.context().permissions);
  protected readonly nodes = computed(() =>
    libraryNodes({
      drawings: this.drawings(),
      folders: this.folders(),
      starter: this.starter(),
      sharedName: this.lang.t('app.libShared'),
      permissions: this.permissions(),
    }),
  );

  // Each cell as the grid draws it, read here so a lookup's labels arriving later redraw the list.
  private readonly cells = computed(() => {
    const context = this.context();
    const columns = context.columns();
    return new Map(this.drawings().map((row) => [row.id, new Map(columns.map((c) => [c.name, context.cellValue(row, c)]))]));
  });
  protected readonly columns = computed(() => {
    const cells = this.cells();
    // The plans and the parts share Drawing's columns; each list leaves out what means nothing to it (§5.4 L8).
    const unshown = this.pcbKind() === null ? PLAN_UNSHOWN : PART_UNSHOWN;
    return [
      ...libraryColumns(
        this.context().columns().filter((column) => !unshown.has(column.name)),
        (column) => this.lang.resolve(column.label) || column.name,
        (row, column) => cells.get(row.id)?.get(column.name),
      ),
      ...placeColumns(this.places(), (key) => this.lang.t(key)),
    ];
  });

  // ─── Upload (D16) ────────────────────────────────────────────────────────────

  protected readonly uploadName: UploadNameResolver = (file) => drawingNameOf(file.name);
  private readonly canImport = this.uploader.supported();
  /** Upload makes drawings as New does, so it follows New: the right, unless the list withholds it past a quota. */
  protected readonly uploadable = computed(() => this.canImport && this.pcbKind() === null && this.context().offersCreate());
  /** The storage the drawings take, as the upload dialog said it (D29 of the main PRD). */
  protected readonly storageText = computed(() => {
    const storage = this.storage();
    return storage ? `${this.lang.t('app.uploadStorage')} ${formatFileSize(storage.used)} / ${formatFileSize(storage.max)}` : null;
  });
  /** The phases of each file under way, by its upload's id. */
  private readonly progressOf = signal<ReadonlyMap<string, SparkProgress>>(new Map());
  private readonly aborts = new Map<string, AbortController>();
  /** Requests queue behind each other: one file at a time, whatever was dropped meanwhile. */
  private uploading: Promise<void> = Promise.resolve();

  protected readonly allowOperations = computed<OperationFlags>(() => ({
    rename: true,
    delete: true,
    cut: true,
    copy: false,
    paste: true,
    upload: this.uploadable(),
    // Past the folder quota (D4) the folder list withholds New, and its notice above the list says why.
    newFolder: !this.folderDisabled().includes('New'),
  }));

  protected readonly hrefFor = computed(() => {
    const context = this.context();
    const starter = this.starter();
    return (node: FileSystemNode): string | null => {
      const row = node.id === STARTER_ID ? (starter ? starterRow(starter) : undefined) : rowOf(node);
      const link = row ? context.rowLink(row) : null;
      if (!link) return null;
      return this.router.serializeUrl(link instanceof UrlTree ? link : this.router.createUrlTree(link as unknown[]));
    };
  });

  // ─── The open folder and the URL ─────────────────────────────────────────────

  private readonly shared = toSignal(this.route.queryParamMap.pipe(map((params) => params.get('shared') === '1')), { initialValue: false });
  /** The folder the grid's parent names. */
  private readonly scope = computed(() => {
    const parent = this.context().parent;
    return parent?.type === FOLDER_TYPE ? parent.id : null;
  });
  private readonly urlFolder = computed(() => this.scope() ?? (this.shared() ? SHARED_ID : null));

  // ─── The toolbar's selection ─────────────────────────────────────────────────

  private readonly rowsById = computed(() => new Map(this.drawings().map((row) => [row.id, row])));
  /** The selected drawings; none while a folder or the starter is selected, which no action of Drawing's takes. */
  private readonly selectedRows = computed<readonly QueryResultItem[]>(() => {
    const byId = this.rowsById();
    const rows = this.selectedIds().map((id) => byId.get(id));
    return rows.every((row) => row !== undefined) ? (rows as QueryResultItem[]) : [];
  });
  private pushed: readonly QueryResultItem[] = [];

  // ─── Loading ─────────────────────────────────────────────────────────────────

  private readonly reloads = signal(0);
  private readonly gridReloads = computed(() => this.context().reloadToken());
  private loadSerial = 0;
  private serial = 0;
  /** A load ran under a folder that is gone: fetch the drawings again once the URL names another. */
  private refetchWhenScopeLeaves: string | null = null;

  constructor() {
    effect(() => {
      const id = this.urlFolder();
      untracked(() => this.openFolder(id));
    });
    effect(() => {
      this.gridReloads();
      this.reloads();
      untracked(() => void this.pendingTasks.run(() => this.load()));
    });
    effect(() => {
      const scope = this.scope();
      untracked(() => {
        if (this.refetchWhenScopeLeaves !== null && scope !== this.refetchWhenScopeLeaves) {
          this.refetchWhenScopeLeaves = null;
          this.reload();
        }
      });
    });
    effect(() => {
      const rows = this.selectedRows();
      untracked(() => {
        this.pushed = rows;
        this.context().setSelection(rows);
      });
    });
    // The grid clears the toolbar's selection when it reloads, as after an action: the list follows.
    effect(() => {
      const toolbar = this.context().selection();
      untracked(() => {
        if (toolbar.length === 0 && this.pushed.length > 0) {
          this.pushed = [];
          this.selectedIds.set([]);
        }
      });
    });
    // The modal's focus trap puts focus on its close button as it opens. A prompt takes it, its text selected, so a
    // name can be typed at once; the timeout runs after that render.
    effect(() => {
      const d = this.dialog();
      untracked(() => {
        if (!d?.prompt || d.resolve === this.focusedPrompt) return;
        this.focusedPrompt = d.resolve;
        setTimeout(() => {
          const field = this.promptField()?.nativeElement;
          field?.focus();
          field?.select();
        });
      });
    });
    // Each file's phase under way, with its figures, in its row of the upload panel.
    effect(() => {
      const phases = [...this.progressOf()].map(([id, progress]) => [id, uploadPhaseText(progress.current())] as const);
      untracked(() => {
        for (const [id, phase] of phases) this.patchUpload(id, { phase });
      });
    });
  }

  private reload(): void {
    this.reloads.update((n) => n + 1);
  }

  private async load(): Promise<void> {
    const serial = ++this.loadSerial;
    const context = this.context();
    const scope = this.scope();
    const pcbKind = this.pcbKind();
    const [folders, rows, info, hidden] = await Promise.all([
      this.spark.executeQuery(this.foldersQuery(), { take: TAKE }).catch((error: unknown) => {
        context.showError(this.failure(error, 'app.libLoadFailed'));
        return null;
      }),
      this.fetchAll(context),
      // The starter, and the storage the drawings take (D16), which every upload and delete changes. The PCB lists have neither.
      pcbKind === null ? firstValueFrom(this.http.get<LibraryInfo>('/api/mercator/drawings')).catch(() => null) : null,
      pcbKind === null ? [] : this.otherPcbFolders(pcbKind),
    ]);
    if (serial !== this.loadSerial) return;

    this.drawings.set(rows);
    this.hidden.set(hidden);
    // The list does not wait for it, and stands without it.
    void placesOf(this.http, pcbKind ?? 'Drawing')
      .catch(() => new Map<string, DrawingPlace>())
      .then((places) => serial === this.loadSerial && this.places.set(places));
    if (pcbKind !== null) {
      this.starter.set(null);
      this.storage.set(null);
    } else if (info) {
      this.starter.set(info.starter);
      this.storage.set({ used: info.storageBytes, max: info.maxStorageBytes });
    }
    if (!folders) return;
    this.folders.set(folders.items ?? []);
    this.folderDisabled.set(folders.disabledActions ?? []);
    this.folderNotices.set(folders.notifications ?? []);

    // The URL names a folder that is not the caller's any more (deleted, or in another tab): the drawings' fetch under
    // it failed. Home instead, and the drawings again once the URL says so.
    if (scope !== null && !this.folders().some((f) => f.id === scope)) {
      context.showError(null);
      if (this.scope() !== scope) {
        this.reload();
        return;
      }
      this.refetchWhenScopeLeaves = scope;
      void this.go(null, true);
    }
  }

  /**
   * Every row of the list, through the grid's own fetch: one page for My drawings, more for a PCB kind past `TAKE`. A failure
   * shows in the grid's alert and answers an empty page.
   */
  private async fetchAll(context: SparkQueryViewContext): Promise<QueryResultItem[]> {
    const rows: QueryResultItem[] = [];
    for (let page = 1; ; page++) {
      const result = await context.fetch({ parentId: null, page, perPage: TAKE, sortColumns: [], filters: {}, params: undefined, signal: new AbortController().signal });
      rows.push(...result.data);
      if (result.data.length < TAKE || rows.length >= result.totalRecords) return rows;
    }
  }

  /**
   * The folders of the caller's drawings of the other PCB kinds (PCB PRD §5.4 L8): a PCB folder's delete takes them too, and
   * the confirmation counts them. A kind the caller holds no right of answers 404, and has none.
   */
  private async otherPcbFolders(kind: string): Promise<(string | null)[]> {
    const others = [...PCB_LISTS.values()].filter((other) => other !== kind);
    const lists = await Promise.all(
      others.map((other) =>
        firstValueFrom(this.http.get<{ drawings: { folderId: string | null }[] }>(`/api/mercator/drawings?kind=${other}`)).catch(() => ({ drawings: [] })),
      ),
    );
    return lists.flatMap((list) => list.drawings.map((drawing) => drawing.folderId));
  }

  // ─── Navigation ──────────────────────────────────────────────────────────────

  /**
   * Opens `folderId` in the file manager. A folder set from outside empties its selection without telling (it emits
   * `navigate` only for the user's own moves), so the view empties its own as well.
   */
  private openFolder(folderId: string | null): void {
    if (this.folderId() === folderId) return;
    this.folderId.set(folderId);
    this.selectedIds.set([]);
  }

  /** Opens `folderId` and names it in the URL, keeping the rest of the URL (`?lang`, the fragment). */
  private go(folderId: string | null, replaceUrl = false): Promise<boolean> {
    this.openFolder(folderId);
    const folder = folderId !== null && folderId !== SHARED_ID ? folderId : null;
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { parentId: folder, parentType: folder ? FOLDER_TYPE : null, shared: folderId === SHARED_ID ? 1 : null },
      queryParamsHandling: 'merge',
      preserveFragment: true,
      replaceUrl,
    });
  }

  /** The user opened a folder: the tree, the breadcrumb, a double click. */
  protected navigateTo(folderId: string | null): void {
    void this.go(folderId);
  }

  protected open(event: NodeOpenEventDetail): void {
    const node = event.node;
    if (node.type === 'folder') return;
    const starter = this.starter();
    const row = node.id === STARTER_ID ? (starter ? starterRow(starter) : undefined) : rowOf(node);
    if (row) this.context().openRow(row);
  }

  // ─── Upload ──────────────────────────────────────────────────────────────────

  /**
   * The file manager's Upload, or files dropped from the OS, into a folder (D16). The file manager has added them to the
   * upload panel, pending; they go one at a time, behind any still under way. Afterwards (D7) a single drawing opens, unless
   * it is a survey with something to tell, which the user could not read there (survey upload PRD D7); the code files become
   * libraries first, and the surveys that came with them are drawn with them (field data PRD D2); the folder a library made opens with its style drawings selected, and otherwise the new drawings are selected.
   */
  protected upload(event: UploadRequestEventDetail): Promise<void> {
    const run = this.uploading.then(() => this.uploadAll(event));
    this.uploading = run.catch(() => undefined);
    return run;
  }

  /** Cancel on a file: the file manager has marked it cancelled; the one under way stops, and its drawing goes again. */
  protected cancelUpload(event: UploadCancelEventDetail): void {
    this.aborts.get(event.id)?.abort();
  }

  private async uploadAll(event: UploadRequestEventDetail): Promise<void> {
    const made: { file: File; keys: string[]; folderId: string | null; notes?: readonly string[] }[] = [];
    const libraries: CodeLibrary[] = [];
    const [codeFiles, others] = [event.uploads.filter(({ file }) => isCodeFile(file.name)), event.uploads.filter(({ file }) => !isCodeFile(file.name))];
    for (const entry of [...codeFiles, ...others]) {
      // Cancelled before its turn.
      if ((this.uploads().find((u) => u.id === entry.id) ?? entry).status !== 'pending') continue;
      const abort = new AbortController();
      this.aborts.set(entry.id, abort);
      this.patchUpload(entry.id, { status: 'uploading', progress: 0, phase: null });
      const running = { signal: abort.signal, progress: (progress: SparkProgress) => this.progressOf.update((all) => new Map(all).set(entry.id, progress)) };
      try {
        if (codeFiles.includes(entry)) {
          const { library, isNew } = await this.codeFiles.import(entry.file, running);
          libraries.push(library);
          this.tell({ lines: [fillText(this.lang.t(isNew ? 'app.uploadCodes' : 'app.uploadCodesKnown'), entry.file.name, library.name, library.features.length)], warns: false, drawingId: null });
          this.patchUpload(entry.id, { status: 'done', progress: 100, phase: null });
          continue;
        }
        const outcome = await this.uploader.upload(entry.file, entry.targetFolderId, {
          ...running,
          makeFolder: (name, parentId) => this.makeFolder(name, parentId),
          ask: (question) => this.askLibrary(question),
          libraries,
        });
        made.push({ file: entry.file, ...outcome });
        if (outcome.library) this.tell({ lines: this.resultLines(entry.file.name, outcome.library), warns: false, drawingId: null });
        if (outcome.notes?.length) this.tell({ lines: outcome.notes, warns: true, drawingId: drawingIdOf(outcome.keys[0]) });
        this.patchUpload(entry.id, { status: 'done', progress: 100, phase: null });
      } catch (error) {
        // The upload service fails with the reason as the message: the API's refusal, the import's own. Cancel in the library question ends it as cancelled.
        const reason = error instanceof Error && error.message ? error.message : this.failure(error, 'app.fmUploadFailed');
        const cancelled = abort.signal.aborted || (error instanceof DOMException && error.name === 'AbortError');
        this.patchUpload(entry.id, cancelled ? { status: 'cancelled', phase: null } : { status: 'error', error: reason, phase: null });
      } finally {
        this.aborts.delete(entry.id);
        this.progressOf.update((all) => {
          const rest = new Map(all);
          rest.delete(entry.id);
          return rest;
        });
      }
    }

    // Awaited here, not through `PendingTasks.run`, which answers before its task ends.
    await this.load();
    if (made.length === 0) return;
    // A code file that failed is no reason to leave: its message is here.
    const only = others.length === 1 && libraries.length === codeFiles.length ? made[0] : undefined;
    const ids = made.flatMap((m) => m.keys.map(drawingIdOf));
    if (only && !isLibrary(only.file.name) && !only.notes?.length && ids.length === 1) {
      const row = this.rowsById().get(ids[0]);
      if (row) this.context().openRow(row);
      return;
    }
    if (only?.folderId) await this.go(only.folderId);
    this.selectAfterwards([...ids, ...made.flatMap((m) => (m.folderId ? [m.folderId] : []))]);
  }

  /**
   * Selects those of `ids` in the open folder. On the next turn: a folder set from outside empties the file manager's
   * selection as it renders.
   */
  private selectAfterwards(ids: readonly string[]): void {
    setTimeout(() => {
      const folderId = this.folderId();
      const wanted = new Set(ids);
      this.selectedIds.set(this.nodes().filter((n) => wanted.has(n.id) && (n.parentId ?? null) === folderId).map((n) => n.id));
    });
  }

  /** The folder a library of several groups goes into (D7): named after it, or the first free " (n)" among its siblings. */
  private async makeFolder(name: string, parentId: string | null): Promise<string> {
    const siblings = this.nodes().filter((n) => (n.parentId ?? null) === parentId);
    const po = await this.spark.newObject(FOLDER_TYPE);
    const created = await this.spark.create(FOLDER_TYPE, withAttributeValues(po, { Name: freeFolderName(name, siblings), ParentId: parentId }));
    if (!created?.id) throw new Error(this.lang.t('app.libFailed'));
    return created.id;
  }

  /** Asks Replace, Keep both or Cancel (D8). Uploads go one at a time, so there is one question at a time. */
  private askLibrary(question: LibraryQuestion): Promise<LibraryChoice> {
    return new Promise((resolve) => this.replacing.set({ question, resolve }));
  }

  protected answerLibrary(choice: LibraryChoice): void {
    const asked = this.replacing();
    this.replacing.set(null);
    asked?.resolve(choice);
  }

  /** What a library upload did, in lines: the counts, and the items of the file Mercator refused by name. */
  private resultLines(file: string, summary: LibrarySummary): string[] {
    const t = (key: string) => this.lang.t(key);
    // A library that is all new says how many it has; the other counts are about what was there before.
    const isNew = summary.renewed + summary.kept + summary.removed === 0;
    const lines = [isNew ? fillText(t('app.uploadLibraryAdded'), file, summary.added) : fillText(t('app.uploadLibraryResult'), file, summary.renewed, summary.added, summary.kept, summary.removed)];
    if (summary.refused.length > 0) lines.push(fillText(t('app.uploadLibraryRefused'), summary.refused.length, summary.refused.join(', ')));
    return lines;
  }

  /** Files can follow each other fast, so each result stays until it is closed. */
  private tell(result: UploadResult): void {
    this.uploadResults.update((results) => [...results, result]);
  }

  protected closeResult(result: UploadResult): void {
    this.uploadResults.update((results) => results.filter((other) => other !== result));
  }

  protected openResult({ drawingId }: UploadResult): void {
    const row = drawingId === null ? undefined : this.rowsById().get(drawingId);
    if (row) this.context().openRow(row);
  }

  private patchUpload(id: string, update: UploadUpdate): void {
    this.uploads.update((list) => list.map((u) => (u.id === id ? { ...u, ...update } : u)));
  }

  // ─── Operations ──────────────────────────────────────────────────────────────

  protected async apply(op: OperationEventDetail): Promise<void> {
    const context = this.context();
    context.showError(null);
    try {
      switch (op.kind) {
        case 'new-folder':
          await this.createFolder(op.parentId, op.name);
          break;
        case 'rename':
          await this.rename(op.nodeId, op.newName);
          break;
        case 'delete':
          await this.remove(op.nodeIds);
          break;
        case 'paste':
          await this.move(op);
          break;
      }
    } catch (error) {
      context.showError(this.failure(error, 'app.libFailed'));
    } finally {
      this.pending.set({});
      this.reload();
    }
  }

  private async createFolder(parentId: string | null, name: string): Promise<void> {
    const id = `new:${++this.serial}`;
    this.folders.update((rows) => [...rows, { id, values: [{ key: 'Name', value: name }, { key: 'ParentId', value: parentId }] }]);
    this.pending.update((p) => ({ ...p, [id]: 'new-folder' }));
    const po = await this.spark.newObject(FOLDER_TYPE);
    // A PCB list's folder is in the PCB tree (PCB PRD F6, §5.4 L8): the server takes the scope on a create, if it is the parent's.
    const scope = this.pcbKind() === null ? {} : { Scope: 'Pcb' };
    await this.spark.create(FOLDER_TYPE, withAttributeValues(po, { Name: name, ParentId: parentId, ...scope }));
  }

  private async rename(id: string, name: string): Promise<void> {
    const type = this.typeOf(id);
    this.patch(id, (row) => withRowValue(row, 'Name', name));
    this.pending.update((p) => ({ ...p, [id]: 'rename' }));
    await this.saveName(type, id, name);
  }

  private async saveName(type: string, id: string, name: string): Promise<void> {
    const po = await this.spark.get(type, id);
    await this.spark.update(type, id, withAttributeValues(po, { Name: name }));
  }

  /** Q3 (b): a folder goes with everything inside it; the server deletes that in the folder's own commit. */
  private async remove(ids: readonly string[]): Promise<void> {
    const context = this.context();
    const nodes = this.nodes();
    const { chosen, below } = deletionOf(nodes, ids);
    const gone = new Set([...chosen, ...below].map((n) => n.id));
    const chosenIds = new Set(chosen.map((n) => n.id));
    const folderRows = this.folders().filter((row) => chosenIds.has(row.id));
    const drawingRows = chosen.map(rowOf).filter((row): row is QueryResultItem => !!row);

    const open = this.folderId();
    const stays = survivingFolder(nodes, open, gone);
    this.folders.update((rows) => rows.filter((row) => !gone.has(row.id)));
    this.drawings.update((rows) => rows.filter((row) => !gone.has(row.id)));
    this.selectedIds.update((selected) => selected.filter((id) => !gone.has(id)));
    if (stays !== open) void this.go(stays, true);

    for (const batch of batches(folderRows)) {
      await this.spark.deleteMany(FOLDER_TYPE, batch.map(version), { queryId: this.foldersQuery() });
    }
    for (const batch of batches(drawingRows)) {
      await this.spark.deleteMany(context.entityType.name, batch.map(version), { queryId: context.query.id });
    }
  }

  /** A cut and paste, or a drag (D5): a folder renamed to settle a clash is renamed first, then everything moves at once. */
  private async move(op: Extract<OperationEventDetail, { kind: 'paste' }>): Promise<void> {
    if (op.mode !== 'cut') return;
    const moving = op.sourceIds.filter((id) => op.conflicts?.[id]?.action !== 'skip');
    if (moving.length === 0) return;
    const target = op.targetFolderId;
    const renames = new Map(
      moving.flatMap((id) => {
        const decision = op.conflicts?.[id];
        return decision?.action === 'rename' && decision.newName ? [[id, decision.newName] as const] : [];
      }),
    );

    const into = new Set(moving);
    this.folders.update((rows) =>
      rows.map((row) => {
        if (!into.has(row.id)) return row;
        const renamed = renames.get(row.id);
        return withRowValue(renamed ? withRowValue(row, 'Name', renamed) : row, 'ParentId', target);
      }),
    );
    this.drawings.update((rows) => rows.map((row) => (into.has(row.id) ? withRowValue(row, 'FolderId', target) : row)));
    this.pending.set(Object.fromEntries(moving.map((id) => [id, 'paste' as const])));

    for (const [id, name] of renames) await this.saveName(FOLDER_TYPE, id, name);
    await firstValueFrom(this.http.post('/api/mercator/library/move', { sourceIds: moving, targetFolderId: target }));
  }

  /** A folder moved next to a folder of its name (D3) takes the first free " (n)", as D7's library folder does. */
  protected readonly conflictResolver: ConflictResolver = async (request) => ({
    action: 'rename',
    newName: freeFolderName(request.incomingName, this.nodes().filter((n) => n.parentId === request.existingNode.parentId)),
  });

  private typeOf(id: string): string {
    return this.folders().some((row) => row.id === id) ? FOLDER_TYPE : this.context().entityType.name;
  }

  private patch(id: string, change: (row: QueryResultItem) => QueryResultItem): void {
    this.folders.update((rows) => rows.map((row) => (row.id === id ? change(row) : row)));
    this.drawings.update((rows) => rows.map((row) => (row.id === id ? change(row) : row)));
  }

  /** Mercator's own endpoints answer `{ code, args, message }`, read in the user's language (D19); Spark's an envelope `describeSparkError` reads. */
  private failure(error: unknown, fallbackKey: string): string {
    const body = (error as HttpErrorResponse | null | undefined)?.error as { message?: unknown } | null | undefined;
    if (body && typeof body === 'object' && typeof body.message === 'string' && body.message) return refusalText(body as Refusal, (key, fallback) => this.lang.t(key, fallback));
    return describeSparkError(error, this.lang, this.lang.t(fallbackKey));
  }

  // ─── Dialogs ─────────────────────────────────────────────────────────────────

  protected readonly dialogResolver: DialogResolver = (request) =>
    new Promise((resolve) => {
      this.closeDialog(null);
      this.dialog.set(this.dialogFor(request, resolve));
    });

  private dialogFor(request: FileManagerDialogRequest, resolve: (result: string | boolean | null) => void): LibraryDialog {
    const t = (key: string) => this.lang.t(key);
    if (request.kind === 'confirm') {
      return { prompt: false, title: t('app.fmDelete'), label: null, value: '', error: null, message: this.withStyleNote(this.deleteMessage(request.nodeIds), request.nodeIds), ok: t('common.delete'), resolve };
    }
    const creating = request.intent === 'new-folder';
    return {
      prompt: true,
      title: creating ? t('app.fmNewFolder') : t('app.fmRename'),
      label: request.label,
      value: request.defaultValue ?? '',
      error: request.error ?? null,
      message: null,
      ok: creating ? t('common.create') : t('app.fmRename'),
      resolve,
    };
  }

  /** Q3 (b): the confirmation counts what goes with the chosen folders. */
  private deleteMessage(ids: readonly string[]): string {
    const t = (key: string) => this.lang.t(key);
    const { chosen, below } = deletionOf(this.nodes(), ids);
    const first = chosen.length === 1 ? fillText(t('app.libDeleteOne'), chosen[0].name) : fillText(t('app.libDeleteMany'), chosen.length);
    // A PCB list counts the other PCB kinds in the folders too: the delete takes them, though the list does not show them.
    const hidden = hiddenInside(this.nodes(), ids, this.hidden());
    if (below.length === 0 && hidden === 0) return first;
    const folders = below.filter((n) => n.type === 'folder').length;
    const count = (n: number, one: string, many: string) => (n === 1 ? t(one) : fillText(t(many), n));
    const inside = fillText(
      t('app.libDeleteInside'),
      count(folders, 'app.libFolderCountOne', 'app.libFolderCount'),
      count(below.length - folders + hidden, 'app.libDrawingCountOne', 'app.libDrawingCount'),
    );
    return `${first} ${inside}`;
  }

  /** D12: a style drawing among what is deleted, chosen or inside a chosen folder, says what placed symbols do afterwards. */
  private withStyleNote(message: string, ids: readonly string[]): string {
    const { chosen, below } = deletionOf(this.nodes(), ids);
    const style = [...chosen, ...below].some((node) => node.iconKey === 'style');
    return style ? `${message} ${this.lang.t('app.libDeleteKeepsSymbols')}` : message;
  }

  protected typed(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.dialog.update((d) => (d ? { ...d, value } : d));
  }

  protected confirmDialog(): void {
    const d = this.dialog();
    if (d) this.closeDialog(d.prompt ? d.value : true);
  }

  /** Answers the open dialog: the text or null for a prompt, whether to go on for a confirmation. */
  protected closeDialog(result: string | boolean | null): void {
    const d = this.dialog();
    if (!d) return;
    this.dialog.set(null);
    d.resolve(d.prompt ? (typeof result === 'string' ? result : null) : result === true);
  }
}

function version(row: QueryResultItem): { id: string; etag: string } {
  return { id: row.id, etag: row.etag ?? '' };
}

function batches<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += DELETE_BATCH) out.push(items.slice(i, i + DELETE_BATCH));
  return out;
}
