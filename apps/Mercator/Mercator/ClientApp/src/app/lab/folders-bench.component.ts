import { HttpClient } from '@angular/common/http';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, inject, Injector, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import type { SortColumn } from '@mintplayer/ng-bootstrap/datatable';
import {
  BsFileManagerComponent,
  type ConflictResolver,
  type DialogResolver,
  type FileManagerClashPredicate,
  type FileManagerColumn,
  type FileManagerCommandEventDetail,
  type FileManagerCustomCommand,
  type FileSystemNode,
  type NodeOpenEventDetail,
  type OperationEventDetail,
  type UploadEntry,
  type UploadRequestEventDetail,
} from '@mintplayer/ng-bootstrap/file-manager';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTreeviewComponent, type TreeNode, type TreeNodeSelectEventDetail } from '@mintplayer/ng-bootstrap/treeview';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { drawingNameOf, isLibrary } from '../import/upload-drawing';

/** Which upload flow the bench offers (PRD #819 §4): A folder first, B file first, C the open folder shown and changeable. */
type Flow = 'a' | 'b' | 'c';

/** One upload attempt, from pressing Upload to the upload starting: what S4 counts. */
interface Attempt {
  flow: Flow;
  file: string;
  clicks: number;
  dialogs: number;
  into: string;
}

/** A drawing as `GET /api/mercator/drawings` lists it. */
interface ListedDrawing {
  key: string;
  name: string;
  kind: string;
  crs: string | null;
  entityCount: number;
  contentBytes: number;
  modifiedAt: string;
}

const TOWNS = ['Gent', 'Brugge', 'Antwerpen', 'Leuven', 'Mechelen', 'Kortrijk', 'Aalst', 'Hasselt', 'Oostende', 'Genk', 'Lier', 'Geel', 'Eeklo', 'Tienen', 'Ninove', 'Lokeren', 'Turnhout', 'Roeselare', 'Dendermonde', 'Sint-Niklaas'];
const SHARED_ID = 'shared';
const NOTHING: FileSystemNode['allowOperations'] = { rename: false, delete: false, cut: false, copy: false, paste: false, newFolder: false, upload: false };

// Lucide's file and palette glyphs, as the resolver hands them to the list and the cards.
const DRAWING_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m8 18 3-6 2 3 3-5"/></svg>';
const STYLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>';

/** A seeded random source, so `?seed=` gives the same tree again. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `name`, or `name (2)`, `name (3)`, … : the first that no folder among `siblings` has, ignoring case (D3, D7). */
function freeFolderName(name: string, siblings: readonly FileSystemNode[]): string {
  const taken = new Set(siblings.filter((n) => n.type === 'folder').map((n) => n.name.toLocaleLowerCase()));
  if (!taken.has(name.toLocaleLowerCase())) return name;
  let i = 2;
  while (taken.has(`${name} (${i})`.toLocaleLowerCase())) i++;
  return `${name} (${i})`;
}

/** Every node below `id`, by a walk over parent ids. */
function descendantsOf(nodes: readonly FileSystemNode[], id: string): FileSystemNode[] {
  const below: FileSystemNode[] = [];
  const queue = [id];
  while (queue.length > 0) {
    const parent = queue.pop()!;
    for (const n of nodes) {
      if (n.parentId === parent) {
        below.push(n);
        queue.push(n.id);
      }
    }
  }
  return below;
}

/** `count` folders at most `depth` deep: one chain to the full depth first, the rest spread at random. */
function makeFolders(count: number, depth: number, next: () => number): FileSystemNode[] {
  const placed: { node: FileSystemNode; level: number }[] = [];
  const add = (parentId: string | null, level: number, base: string) => {
    const siblings = placed.filter((p) => p.node.parentId === parentId).map((p) => p.node);
    const day = 1 + Math.floor(next() * 300);
    placed.push({
      node: { id: `folder-${placed.length + 1}`, parentId, name: freeFolderName(base, siblings), type: 'folder', modifiedAt: new Date(Date.UTC(2026, 0, day)).toISOString() },
      level,
    });
  };
  for (let level = 1; level <= depth && placed.length < count; level++) add(placed.at(-1)?.node.id ?? null, level, `Level ${level}`);
  while (placed.length < count) {
    const open = placed.filter((p) => p.level < depth);
    const parent = next() < 0.15 ? null : open[Math.floor(next() * open.length)];
    const base = next() < 0.5 ? TOWNS[Math.floor(next() * TOWNS.length)] : `${2020 + Math.floor(next() * 7)}`;
    add(parent?.node.id ?? null, parent ? parent.level + 1 : 1, base);
  }
  return placed.map((p) => p.node);
}

/** A drawing's node: its key is the id (`/d/{key}` opens it), its columns in `meta`. */
function drawingNode(d: ListedDrawing, parentId: string | null): FileSystemNode {
  return {
    id: d.key,
    parentId,
    name: d.name,
    type: 'file',
    size: d.contentBytes,
    modifiedAt: d.modifiedAt,
    iconKey: d.kind === 'StyleDrawing' ? 'style' : 'drawing',
    meta: { kind: d.kind, crs: d.crs, entities: d.entityCount },
  };
}

/**
 * Spikes S1 and S4 of docs/mercator_drawing_folders_PRD.md: `<bs-file-manager>` over a drawing library at D4's scale, and
 * the three upload flows to try. In dev builds only (D31).
 *
 * - `?folders=200&depth=6&drawings=100&seed=1` sizes the generated library; `?real=1` lists the signed-in user's own
 *   drawings instead (spread over the generated folders, since no folder exists on the server yet).
 * - `?flow=a|b|c` picks the upload flow (§4). Nothing is uploaded: a `.lib` is read in the browser for its groups, and
 *   each upload's progress is played back. Each attempt's clicks and dialogs are counted from Upload to the start.
 * - Every operation applies to the bench's own nodes, nothing reaches the server. The first render's time, the counts
 *   and the attempts are on `window.__foldersBench` for automation.
 */
@Component({
  selector: 'app-folders-bench',
  imports: [BsButtonTypeDirective, BsFileManagerComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsTreeviewComponent],
  templateUrl: './folders-bench.component.html',
  styleUrl: './folders-bench.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class FoldersBenchComponent {
  protected readonly colors = Color;
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly lang = inject(SparkLanguageService);
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly number = (name: string, fallback: number) => Number(this.params.get(name) ?? fallback) || fallback;

  protected readonly flows: { key: Flow; label: string; title: string }[] = [
    { key: 'a', label: 'A', title: 'Folder first: Upload goes into the open folder' },
    { key: 'b', label: 'B', title: 'File first: pick the file, then choose its folder' },
    { key: 'c', label: 'C', title: 'The open folder, shown in the dialog and changeable' },
  ];
  protected readonly flow = signal<Flow>((['a', 'b', 'c'] as const).find((f) => f === this.params.get('flow')) ?? 'c');
  protected readonly nodes = signal<FileSystemNode[]>([]);
  protected readonly folderId = signal<string | null>(null);
  protected readonly selectedIds = signal<readonly string[]>([]);
  // D9: newest change first; folders come first under every sort.
  protected readonly sort = signal<readonly SortColumn[] | undefined>([{ property: 'modifiedAt', direction: 'descending' }]);
  protected readonly uploads = signal<readonly UploadEntry[]>([]);
  protected readonly status = signal('Generating…');
  protected readonly firstRender = signal<{ rendered: number; painted: number; elements: number } | null>(null);
  protected readonly attempts = signal<Attempt[]>([]);
  protected readonly notice = signal<string | null>(null);

  protected readonly locale = computed(() => this.lang.language() || 'en');
  protected readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  protected readonly accept = '.dwg,.dxf,.pyt,.lib';
  protected readonly allowOperations = { rename: true, delete: true, cut: true, copy: false, paste: true, newFolder: true, upload: true };
  protected readonly uploadNameOf = (file: File) => drawingNameOf(file.name);
  // D3: folder names are unique among sibling folders; drawing names may repeat, and a folder may be named like one.
  protected readonly namesClash: FileManagerClashPredicate = (a, b) => a.type === 'folder' && b.type === 'folder';
  protected readonly hrefFor = (node: FileSystemNode) => (node.type === 'file' ? `/d/${node.id}` : null);
  protected readonly iconResolver = (key: string) => (key === 'style' ? STYLE_SVG : key === 'drawing' ? DRAWING_SVG : undefined);
  protected readonly columns: FileManagerColumn[] = [
    'name',
    { name: 'kind', label: 'Kind', value: (n) => (n.type === 'folder' ? null : n.meta?.['kind'] === 'StyleDrawing' ? 'Style' : 'Drawing') },
    { name: 'crs', label: 'CRS' },
    { name: 'entities', label: 'Entities' },
    'size',
    'modifiedAt',
  ];
  // Flows B and C upload through a command of their own; A through the file manager's Upload (and OS drops). The command
  // follows the open folder's `upload` right as the built-in Upload does, so it is off in "Shared with me" (D6).
  protected readonly commands = computed<FileManagerCustomCommand[]>(() =>
    this.flow() === 'a'
      ? []
      : [{ key: 'upload', label: 'Upload…', iconKey: 'upload', placement: 'toolbar', enabled: (_selection, context) => context.allows('upload') }],
  );
  // The tree's width (ng-bootstrap#481): a third of the 1280 px desktop leaves the list room for its six columns. A divider
  // move writes the px back.
  protected readonly treeSize = signal<number | string | null | undefined>(320);

  // The dialogs of flows B and C.
  protected readonly dialogOpen = signal(false);
  protected readonly dialogFile = signal<File | null>(null);
  protected readonly dialogTarget = signal<string | null>(null);
  protected readonly dialogPicking = signal(false);
  protected readonly dialogExpanded = signal<readonly string[]>([]);
  protected readonly folderTree = computed(() => this.treeOf(null));
  protected readonly dialogTargetPath = computed(() => this.pathText(this.dialogTarget()));
  // B chooses the folder in the dialog every time; C only after Change….
  protected readonly treeShown = computed(() => this.flow() === 'b' || this.dialogPicking());
  protected readonly dialogTreeSelected = computed<readonly string[]>(() => {
    const target = this.dialogTarget();
    return target === null ? [] : [target];
  });

  private attempt: { flow: Flow; clicks: number; dialogs: number } | null = null;
  private uploadSerial = 0;
  private folderSerial = 0;

  constructor() {
    // The user's clicks only: the file manager opens its picker by clicking a hidden file input from script.
    const countClick = (ev: Event) => {
      if (this.attempt && ev.isTrusted) this.attempt.clicks++;
    };
    // Capture on the document: the modal renders at the end of <body>, outside this page.
    const startA = (ev: Event) => {
      if (this.flow() === 'a' && (ev.target as Element | null)?.closest?.('[data-fm-command="upload"]')) this.begin('a');
    };
    afterNextRender(() => {
      // countClick before startA: the Upload press itself is counted once, by begin().
      document.addEventListener('click', countClick, true);
      document.addEventListener('click', startA, true);
      this.load().catch((error: unknown) => this.status.set(`Could not load: ${error instanceof Error ? error.message : String(error)}`));
    });
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('click', startA, true);
      document.removeEventListener('click', countClick, true);
    });
  }

  // ─── The library ─────────────────────────────────────────────────────────────

  private async load(): Promise<void> {
    const next = random(this.number('seed', 1));
    const folders = makeFolders(this.number('folders', 200), this.number('depth', 6), next);
    const parentOf = () => (next() < 0.3 ? null : folders[Math.floor(next() * folders.length)].id);
    let drawings: FileSystemNode[];
    let starter: FileSystemNode;
    if (this.params.get('real') === '1') {
      const listed = await firstValueFrom(this.http.get<{ drawings: ListedDrawing[]; starter: { key: string; name: string } }>('/api/mercator/drawings'));
      drawings = listed.drawings.map((d) => drawingNode(d, parentOf()));
      starter = drawingNode({ key: listed.starter.key, name: listed.starter.name, kind: 'StyleDrawing', crs: null, entityCount: 0, contentBytes: 0, modifiedAt: '' }, SHARED_ID);
    } else {
      drawings = Array.from({ length: this.number('drawings', 100) }, (_, i) => {
        const town = TOWNS[Math.floor(next() * TOWNS.length)];
        const style = next() < 0.2;
        return drawingNode(
          {
            key: `lab${(i + 1).toString().padStart(3, '0')}`,
            name: style ? `${town} styles` : `${town} ${100 + Math.floor(next() * 900)}`,
            kind: style ? 'StyleDrawing' : 'Drawing',
            crs: next() < 0.8 ? 'EPSG:31370' : 'EPSG:3812',
            entityCount: Math.floor(next() * 250_000),
            contentBytes: Math.floor(next() * 5_000_000),
            modifiedAt: new Date(Date.UTC(2026, 0, 1 + Math.floor(next() * 340), Math.floor(next() * 24), Math.floor(next() * 60))).toISOString(),
          },
          parentOf(),
        );
      });
      starter = drawingNode({ key: 'starter', name: 'Mercator styles', kind: 'StyleDrawing', crs: null, entityCount: 0, contentBytes: 0, modifiedAt: '' }, SHARED_ID);
    }
    // D6: a virtual, read-only folder at the top for the shared starter; nothing in it moves, and nothing goes in.
    const shared: FileSystemNode = { id: SHARED_ID, parentId: null, name: 'Shared with me', type: 'folder', allowOperations: NOTHING };
    const all = [shared, ...folders, { ...starter, allowOperations: NOTHING }, ...drawings];

    const start = performance.now();
    this.nodes.set(all);
    afterNextRender(
      () => {
        const rendered = performance.now() - start;
        requestAnimationFrame(() => {
          const painted = performance.now() - start;
          this.firstRender.set({ rendered: Math.round(rendered), painted: Math.round(painted), elements: document.querySelectorAll('bs-file-manager *').length });
          this.status.set(`${folders.length} folders, ${drawings.length} drawings`);
          this.publish();
        });
      },
      { injector: this.injector },
    );
  }

  private publish(): void {
    (window as unknown as { __foldersBench: unknown }).__foldersBench = {
      firstRender: this.firstRender(),
      nodes: this.nodes().length,
      attempts: this.attempts(),
    };
  }

  private children(parentId: string | null): FileSystemNode[] {
    return this.nodes().filter((n) => n.parentId === parentId);
  }

  private treeOf(parentId: string | null): TreeNode[] {
    return this.children(parentId)
      .filter((n) => n.type === 'folder' && n.id !== SHARED_ID)
      .sort((a, b) => a.name.localeCompare(b.name, this.locale(), { numeric: true }))
      .map((n) => ({ id: n.id, label: n.name, children: this.treeOf(n.id) }));
  }

  private pathText(folderId: string | null): string {
    const names: string[] = [];
    for (let id = folderId; id !== null; ) {
      const node = this.nodes().find((n) => n.id === id);
      if (!node) break;
      names.unshift(node.name);
      id = node.parentId;
    }
    return ['Home', ...names].join(' › ');
  }

  // ─── Operations (all in memory) ──────────────────────────────────────────────

  protected readonly dialogResolver: DialogResolver = async (request) => {
    // A prompt asked again after a refused name carries the reason (ng-bootstrap#481), as does the icons view's rename.
    if (request.kind === 'prompt') return window.prompt(request.error ? `${request.error}\n\n${request.label}` : request.label, request.defaultValue ?? '');
    // Q3 (b): the confirmation names what goes with a folder.
    const chosen = request.nodeIds.map((id) => this.nodes().find((n) => n.id === id)).filter((n): n is FileSystemNode => !!n);
    const below = chosen.filter((n) => n.type === 'folder').flatMap((n) => descendantsOf(this.nodes(), n.id));
    const folders = below.filter((n) => n.type === 'folder').length;
    const drawings = below.filter((n) => n.type === 'file').length;
    const what = chosen.length === 1 ? `"${chosen[0].name}"` : `${chosen.length} items`;
    return window.confirm(below.length > 0 ? `Delete ${what}, with ${folders} folders and ${drawings} drawings in it?` : `Delete ${what}?`);
  };

  // A folder moved next to a folder of its name (D3) takes the first free " (n)", as D7's library folder does. Only
  // folders reach this: namesClash lets drawings' names repeat.
  protected readonly conflictResolver: ConflictResolver = async (request) => ({
    action: 'rename',
    newName: freeFolderName(request.incomingName, this.children(request.existingNode.parentId)),
  });

  protected apply(op: OperationEventDetail): void {
    const nodes = this.nodes();
    switch (op.kind) {
      case 'rename':
        this.nodes.set(nodes.map((n) => (n.id === op.nodeId ? { ...n, name: op.newName } : n)));
        return;
      case 'new-folder':
        this.nodes.set([...nodes, { id: `new-folder-${++this.folderSerial}`, parentId: op.parentId, name: op.name, type: 'folder', modifiedAt: new Date().toISOString() }]);
        return;
      case 'delete': {
        const gone = new Set(op.nodeIds.flatMap((id) => [id, ...descendantsOf(nodes, id).map((n) => n.id)]));
        this.nodes.set(nodes.filter((n) => !gone.has(n.id)));
        return;
      }
      case 'paste': {
        // A cut (or a drag) moves; copy is off. A clash was settled by conflictResolver, a skipped source is left.
        const moving = new Set(op.sourceIds.filter((id) => op.conflicts?.[id]?.action !== 'skip'));
        this.nodes.set(
          nodes.map((n) => (moving.has(n.id) ? { ...n, parentId: op.targetFolderId, name: op.conflicts?.[n.id]?.newName ?? n.name } : n)),
        );
        return;
      }
    }
  }

  protected open(event: NodeOpenEventDetail): void {
    // Generated drawings have no content to open: say where the real one would go (D10).
    if (this.params.get('real') !== '1') {
      this.notice.set(`Would open /d/${event.node.id}`);
      return;
    }
    void this.router.navigate(['/d', event.node.id]);
  }

  // ─── Upload flows (S4) ───────────────────────────────────────────────────────

  /** An attempt starts at the press on Upload, its first click. Opening the target folder beforehand is not counted. */
  private begin(flow: Flow): void {
    this.attempt = { flow, clicks: 1, dialogs: 0 };
  }

  private finish(file: File, into: string | null): void {
    const attempt = this.attempt;
    this.attempt = null;
    if (attempt) {
      this.attempts.update((list) => [...list, { flow: attempt.flow, file: file.name, clicks: attempt.clicks, dialogs: attempt.dialogs, into: this.pathText(into) }]);
      this.publish();
    }
  }

  /** Flow A: the file manager's own Upload, into the open folder (or the folder a file was dropped on). */
  protected uploadA(request: UploadRequestEventDetail): void {
    if (this.attempt) this.attempt.dialogs++; // the OS picker; a drop has no attempt
    // The component tracks the entries already; make sure the played-back progress finds them here too.
    this.uploads.update((list) => [...list, ...request.uploads.filter((entry) => !list.some((u) => u.id === entry.id))]);
    request.uploads.forEach((entry) => {
      this.finish(entry.file, request.targetFolderId);
      void this.play(entry, request.targetFolderId);
    });
  }

  protected onCommand(event: FileManagerCommandEventDetail): void {
    if (event.key !== 'upload') return;
    this.begin(this.flow());
    this.dialogTarget.set(event.folderId);
    this.dialogExpanded.set(this.ancestorsOf(event.folderId));
    this.dialogFile.set(null);
    this.dialogPicking.set(false);
    if (this.flow() === 'b') {
      // B: the file first, then where it goes.
      this.pickFile((file) => {
        this.dialogFile.set(file);
        this.openDialog();
      });
    } else {
      // C: the dialog first, naming the open folder; the file is picked inside it.
      this.openDialog();
    }
  }

  private openDialog(): void {
    if (this.attempt) this.attempt.dialogs++;
    this.dialogOpen.set(true);
  }

  protected pickFile(then: (file: File) => void = (file) => this.dialogFile.set(file)): void {
    if (this.attempt) this.attempt.dialogs++;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = this.accept;
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) then(file);
    });
    input.click();
  }

  protected changeTarget(): void {
    this.dialogPicking.set(true);
  }

  protected chooseTarget(event: TreeNodeSelectEventDetail): void {
    this.dialogTarget.set(event.node.id);
  }

  protected newFolderInDialog(): void {
    if (this.attempt) this.attempt.dialogs++;
    const parentId = this.dialogTarget();
    const typed = window.prompt('Folder name', 'New folder')?.trim();
    if (!typed) return;
    const id = `new-folder-${++this.folderSerial}`;
    this.nodes.update((nodes) => [...nodes, { id, parentId, name: freeFolderName(typed, nodes.filter((n) => n.parentId === parentId)), type: 'folder', modifiedAt: new Date().toISOString() }]);
    this.dialogExpanded.update((ids) => (parentId ? [...ids, parentId] : ids));
    this.dialogTarget.set(id);
  }

  protected confirmDialog(): void {
    const file = this.dialogFile();
    if (!file) return;
    const target = this.dialogTarget();
    this.dialogOpen.set(false);
    this.finish(file, target);
    const entry: UploadEntry = { id: `bench-${++this.uploadSerial}`, file, name: drawingNameOf(file.name), targetFolderId: target, progress: 0, status: 'pending' };
    this.uploads.update((list) => [...list, entry]);
    void this.play(entry, target);
  }

  protected cancelDialog(): void {
    this.dialogOpen.set(false);
    this.attempt = null;
  }

  private ancestorsOf(folderId: string | null): string[] {
    const ids: string[] = [];
    for (let id = folderId; id !== null; ) {
      const node = this.nodes().find((n) => n.id === id);
      if (!node) break;
      if (node.parentId) ids.unshift(node.parentId);
      id = node.parentId;
    }
    return ids;
  }

  // ─── Played-back uploads ─────────────────────────────────────────────────────

  private update(id: string, change: Partial<UploadEntry>): boolean {
    const current = this.uploads().find((u) => u.id === id);
    if (!current || current.status === 'cancelled') return false;
    this.uploads.update((list) => list.map((u) => (u.id === id ? { ...u, ...change } : u)));
    return true;
  }

  protected cancel(id: string): void {
    this.uploads.update((list) => list.map((u) => (u.id === id ? { ...u, status: 'cancelled' } : u)));
  }

  /**
   * Plays an upload back: the transfer, then a `.lib`'s groups one by one (read from the file for real), then the new
   * nodes. D7: a library of more than one group lands in a new folder named after the file, which then opens with the
   * new style drawings selected.
   */
  private async play(entry: UploadEntry, target: string | null): Promise<void> {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    for (let p = 10; p <= 100; p += 15) {
      if (!this.update(entry.id, { status: 'uploading', progress: Math.min(p, 100) })) return;
      await wait(120);
    }
    const name = drawingNameOf(entry.file.name);
    const stamp = new Date().toISOString();
    if (!isLibrary(entry.file.name)) {
      if (!this.update(entry.id, { phase: 'Converting…' })) return;
      await wait(600);
      const id = `upload-${entry.id}`;
      this.nodes.update((nodes) => [...nodes, { id, parentId: target, name, type: 'file', size: entry.file.size, modifiedAt: stamp, iconKey: 'drawing', meta: { kind: 'Drawing', crs: 'EPSG:31370', entities: 0 } }]);
      this.update(entry.id, { status: 'done', progress: 100, phase: null });
      return;
    }
    const { importPythagorasLib, seedsByGroup } = await import('@mintplayer/mercator-snap');
    let groups: string[];
    try {
      groups = [...seedsByGroup(importPythagorasLib(new Uint8Array(await entry.file.arrayBuffer())).seeds, name).keys()];
    } catch (error) {
      this.update(entry.id, { status: 'error', error: error instanceof Error ? error.message : String(error), phase: null });
      return;
    }
    let parentId = target;
    if (groups.length > 1) {
      parentId = `lib-folder-${entry.id}`;
      const folderId = parentId;
      this.nodes.update((nodes) => [...nodes, { id: folderId, parentId: target, name: freeFolderName(name, nodes.filter((n) => n.parentId === target)), type: 'folder', modifiedAt: stamp }]);
    }
    const made: string[] = [];
    for (const [i, group] of groups.entries()) {
      if (!this.update(entry.id, { phase: `Group ${i + 1} of ${groups.length}` })) return;
      await wait(150);
      const id = `upload-${entry.id}-${i}`;
      made.push(id);
      this.nodes.update((nodes) => [...nodes, { id, parentId, name: group, type: 'file', size: 0, modifiedAt: stamp, iconKey: 'style', meta: { kind: 'StyleDrawing', crs: null, entities: 0 } }]);
    }
    this.update(entry.id, { status: 'done', progress: 100, phase: null });
    if (groups.length > 1) {
      this.folderId.set(parentId);
      this.selectedIds.set(made);
    }
  }

  protected setFlow(flow: Flow): void {
    this.flow.set(flow);
    void this.router.navigate([], { queryParams: { flow }, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
