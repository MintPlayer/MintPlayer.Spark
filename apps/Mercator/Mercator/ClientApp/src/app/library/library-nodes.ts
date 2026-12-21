import type { FileManagerColumn, FileManagerMessages, FileSystemNode, OperationFlags } from '@mintplayer/ng-bootstrap/file-manager';
import type { SparkProgressPhase } from '@mintplayer/ng-spark/files';
import { formatFileSize, type EntityPermissions, type PersistentObject, type QueryColumn, type QueryResultItem } from '@mintplayer/ng-spark/models';
import { fillText } from '../fill-text';
import { linkedNames, projectNames, type DrawingPlace } from '../projects/drawing-places';

// The pure half of the file manager on My drawings (docs/mercator_drawing_folders_PRD.md M4): the nodes from Spark's
// rows, the columns from the query's, the messages, and what a delete takes with it.

/** The virtual, read-only folder at the top that holds the starter style drawing (D6). No document has its id. */
export const SHARED_ID = 'shared';
/** The starter style drawing's node. */
export const STARTER_ID = 'starter';
/** The parent type the URL names for an open folder: `?parentId=folders/…&parentType=Folder`. */
export const FOLDER_TYPE = 'Folder';
/** The PCB lists (docs/mercator_pcb_PRD.md D1, §5.4 L8): they share the PCB folder tree, and each shows its own kind in it. */
export const PCB_LISTS: ReadonlyMap<string, string> = new Map([
  ['My_PcbDesigns', 'PcbDesign'],
  ['My_PcbSymbols', 'PcbSymbol'],
  ['My_PcbFootprints', 'PcbFootprint'],
]);
/** Nothing may happen to or inside a node: the shared folder and the starter. */
export const NOTHING: OperationFlags = { rename: false, delete: false, cut: false, copy: false, paste: false, newFolder: false, upload: false };

// Lucide's file and palette glyphs, as the resolver hands them to the list and the cards.
export const DRAWING_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m8 18 3-6 2 3 3-5"/></svg>';
export const STYLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>';

/** The glyph of a node's `iconKey`; undefined keeps the file manager's own folder and file. */
export const libraryIcon = (key: string): string | undefined => (key === 'style' ? STYLE_SVG : key === 'drawing' ? DRAWING_SVG : undefined);

/** The starter style drawing, as `GET /api/mercator/drawings` describes it. */
export interface StarterInfo {
  key: string;
  name: string;
  kind: string;
}

/** What `GET /api/mercator/drawings` answers that the view reads: the starter, and the storage the drawings take (D16). */
export interface LibraryInfo {
  starter: StarterInfo;
  storageBytes: number;
  maxStorageBytes: number;
}

/** A drawing's id, as its row has it, from the key the API answers. */
export const drawingIdOf = (key: string): string => `drawings/${key}`;

/** The starter as a row of the drawing query, for the grid's link to it: `/d/drawings%2F{key}`, as a drawing's own. */
export function starterRow(starter: StarterInfo): QueryResultItem {
  const id = drawingIdOf(starter.key);
  return { id, href: `/d/${encodeURIComponent(id)}`, values: [] };
}

/**
 * A phase of an upload, as the file manager's upload panel shows it (D16): its label and its figures, as `<spark-progress>`
 * gives them ("Reading 1 MB / 4 MB"). Null before the first phase starts.
 */
export function uploadPhaseText(phase: SparkProgressPhase | null): string | null {
  if (phase === null) return null;
  const format = phase.unit === 'bytes' ? (n: number) => formatFileSize(n) : (n: number) => n.toLocaleString();
  const figures = phase.unit === 'none' ? '' : phase.total === null ? format(phase.done) : `${format(phase.done)} / ${format(phase.total)}`;
  return figures ? `${phase.label} ${figures}` : phase.label;
}

/** A row's raw value of the attribute `key`. */
export function rowValue(row: QueryResultItem, key: string): unknown {
  return row.values.find((v) => v.key === key)?.value;
}

/** `row` with the attribute `key` set to `value`. */
export function withRowValue(row: QueryResultItem, key: string, value: unknown): QueryResultItem {
  const has = row.values.some((v) => v.key === key);
  return { ...row, values: has ? row.values.map((v) => (v.key === key ? { ...v, value } : v)) : [...row.values, { key, value }] };
}

/** The row a node was made from; none for a folder, the shared folder or the starter. */
export function rowOf(node: FileSystemNode): QueryResultItem | undefined {
  return node.meta?.['row'] as QueryResultItem | undefined;
}

export interface LibraryInput {
  drawings: readonly QueryResultItem[];
  folders: readonly QueryResultItem[];
  starter: StarterInfo | null;
  /** "Shared with me", translated. */
  sharedName: string;
  /** Drawing's rights: rename and move need Edit, delete needs Delete. Null while they load. */
  permissions: EntityPermissions | null;
}

/**
 * The file manager's nodes: "Shared with me" with the starter in it (D6), the caller's folders, and the drawings, each in
 * its folder (`FolderId`, `ParentId`). A row whose folder is not in the list shows at the top.
 */
export function libraryNodes(input: LibraryInput): FileSystemNode[] {
  const folderIds = new Set(input.folders.map((f) => f.id));
  const placed = (id: unknown): string | null => (typeof id === 'string' && folderIds.has(id) ? id : null);
  const nameOf = (row: QueryResultItem): string => String(rowValue(row, 'Name') ?? '');
  const canEdit = !!input.permissions?.canEdit;
  const drawingFlags: Partial<OperationFlags> = { rename: canEdit, cut: canEdit, delete: !!input.permissions?.canDelete };

  const nodes: FileSystemNode[] = [];
  if (input.starter) {
    nodes.push({ id: SHARED_ID, parentId: null, name: input.sharedName, type: 'folder', allowOperations: NOTHING });
    nodes.push({ id: STARTER_ID, parentId: SHARED_ID, name: input.starter.name, type: 'file', iconKey: 'style', allowOperations: NOTHING });
  }
  for (const row of input.folders) {
    nodes.push({ id: row.id, parentId: placed(rowValue(row, 'ParentId')), name: nameOf(row), type: 'folder' });
  }
  for (const row of input.drawings) {
    nodes.push({
      id: row.id,
      parentId: placed(rowValue(row, 'FolderId')),
      name: nameOf(row),
      type: 'file',
      modifiedAt: isoOf(rowValue(row, 'ModifiedAt')),
      iconKey: rowValue(row, 'Kind') === 'StyleDrawing' ? 'style' : 'drawing',
      allowOperations: drawingFlags,
      meta: { row },
    });
  }
  return nodes;
}

function isoOf(value: unknown): string | undefined {
  if (typeof value === 'string' && value) return value;
  if (value instanceof Date) return value.toISOString();
  return undefined;
}

/** The query columns the file manager draws as its own: `Name` and `ModifiedAt`. `FolderId` is where a row is, no column. */
const BUILT_IN: Record<string, 'name' | 'modifiedAt' | null> = { Name: 'name', ModifiedAt: 'modifiedAt', FolderId: null };

/**
 * The list's columns, in the query's order: the query's own (`ShowedOn.Query`), each cell as the grid draws it
 * (`cellOf`: a lookup's label, a reference's breadcrumb). Folders leave them empty.
 */
export function libraryColumns(
  columns: readonly QueryColumn[],
  labelOf: (column: QueryColumn) => string,
  cellOf: (row: QueryResultItem, column: QueryColumn) => unknown,
): FileManagerColumn[] {
  const result: FileManagerColumn[] = [];
  for (const column of [...columns].sort((a, b) => a.order - b.order)) {
    if (column.name in BUILT_IN) {
      const builtIn = BUILT_IN[column.name];
      if (builtIn) result.push(builtIn);
      continue;
    }
    const cell = (node: FileSystemNode): unknown => {
      const row = rowOf(node);
      return row ? cellOf(row, column) : null;
    };
    result.push({
      name: column.name,
      label: labelOf(column),
      value: (node) => sortValue(cell(node)),
      format: (node, locale) => (node.type === 'folder' ? '' : cellText(cell(node), locale)),
    });
  }
  if (!result.includes('name')) result.unshift('name');
  return result;
}

/**
 * The columns "Project" and "Linked to" (docs/mercator_multi_board_PRD.md D30). They stand there when a drawing of the list belongs somewhere: a
 * surveyor without projects has no use for two empty columns.
 */
export function placeColumns(places: ReadonlyMap<string, DrawingPlace>, textOf: (key: string) => string): FileManagerColumn[] {
  const column = (name: string, label: string, cellOf: (place: DrawingPlace | undefined) => string): FileManagerColumn[] => {
    if (![...places.values()].some((place) => cellOf(place) !== '')) return [];
    const cell = (node: FileSystemNode): string => cellOf(places.get(node.id.slice(node.id.lastIndexOf('/') + 1)));
    return [{ name, label, value: (node) => sortValue(cell(node)), format: (node, locale) => (node.type === 'folder' ? '' : cellText(cell(node), locale)) }];
  };
  return [...column('Project', textOf('app.libProject'), projectNames), ...column('LinkedTo', textOf('app.libLinkedTo'), linkedNames)];
}

function sortValue(value: unknown): string | number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  return String(value);
}

function cellText(value: unknown, locale: string): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number') return new Intl.NumberFormat(locale).format(value);
  if (value instanceof Date) return value.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return String(value);
}

/** `name`, or `name (2)`, `name (3)`, … : the first that no folder among `siblings` has, ignoring case (D3, D7). */
export function freeFolderName(name: string, siblings: readonly FileSystemNode[]): string {
  const taken = new Set(siblings.filter((n) => n.type === 'folder').map((n) => n.name.toLocaleLowerCase()));
  if (!taken.has(name.toLocaleLowerCase())) return name;
  let i = 2;
  while (taken.has(`${name} (${i})`.toLocaleLowerCase())) i++;
  return `${name} (${i})`;
}

/** Every node below `id`, by a walk over parent ids. */
export function descendantsOf(nodes: readonly FileSystemNode[], id: string): FileSystemNode[] {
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

/** The nodes of `ids` that are not inside another of them: deleting or moving those takes the rest along. */
export function topmost(nodes: readonly FileSystemNode[], ids: readonly string[]): FileSystemNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const chosen = new Set(ids);
  const inside = (node: FileSystemNode): boolean => {
    const seen = new Set<string>();
    for (let p = node.parentId; p !== null && !seen.has(p); p = byId.get(p)?.parentId ?? null) {
      if (chosen.has(p)) return true;
      seen.add(p);
    }
    return false;
  };
  return [...chosen].map((id) => byId.get(id)).filter((n): n is FileSystemNode => !!n && !inside(n));
}

/** What a delete of `ids` deletes (Q3 (b)): the topmost chosen, and the folders and drawings inside the chosen folders. */
export function deletionOf(nodes: readonly FileSystemNode[], ids: readonly string[]): { chosen: FileSystemNode[]; below: FileSystemNode[] } {
  const chosen = topmost(nodes, ids);
  const below = chosen.filter((n) => n.type === 'folder').flatMap((n) => descendantsOf(nodes, n.id));
  return { chosen, below };
}

/**
 * How many of `hidden`, the folders of the drawings the list does not show, a delete of `ids` takes with it (PCB PRD §5.4 L8):
 * a PCB list shows its own kind, and a folder goes with every drawing in it.
 */
export function hiddenInside(nodes: readonly FileSystemNode[], ids: readonly string[], hidden: readonly (string | null)[]): number {
  const { chosen, below } = deletionOf(nodes, ids);
  const gone = new Set([...chosen, ...below].filter((n) => n.type === 'folder').map((n) => n.id));
  return hidden.filter((folderId) => folderId !== null && gone.has(folderId)).length;
}

/** The open folder after deleting `gone`: `folderId` itself if it stays, else its nearest folder above that does (null: Home). */
export function survivingFolder(nodes: readonly FileSystemNode[], folderId: string | null, gone: ReadonlySet<string>): string | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let id = folderId;
  const seen = new Set<string>();
  while (id !== null && gone.has(id) && !seen.has(id)) {
    seen.add(id);
    id = byId.get(id)?.parentId ?? null;
  }
  return id;
}

/** `po` with the attributes `values` names set to their values, for a create or an update. */
export function withAttributeValues(po: PersistentObject, values: Record<string, unknown>): PersistentObject {
  return { ...po, attributes: po.attributes.map((a) => (a.name in values ? { ...a, value: values[a.name] } : a)) };
}

/** The file manager's text in the page's language, from the `app.fm*` keys. */
export function libraryMessages(t: (key: string) => string): Partial<FileManagerMessages> {
  const fill = (key: string, ...args: unknown[]): string => fillText(t(key), ...args);
  const plural = (one: string, many: string) => (n: number) => fill(n === 1 ? one : many, n);
  return {
    home: t('app.fmHome'),
    newFolder: t('app.fmNewFolder'),
    rename: t('app.fmRename'),
    delete: t('app.fmDelete'),
    cut: t('app.fmCut'),
    copy: t('app.fmCopy'),
    paste: t('app.fmPaste'),
    upload: t('app.fmUpload'),
    searchPlaceholder: t('app.fmSearch'),
    listView: t('app.fmListView'),
    iconsView: t('app.fmIconsView'),
    name: t('app.fmName'),
    size: t('app.fmSize'),
    modified: t('app.fmModified'),
    type: t('app.fmType'),
    location: t('app.fmLocation'),
    folder: t('app.fmFolder'),
    file: t('app.fmFile'),
    loading: t('app.fmLoading'),
    noFilesOrFolders: t('app.fmEmpty'),
    dropFilesToUpload: t('app.fmDropToUpload'),
    fileDropZone: t('app.fmDropZone'),
    folderNamePrompt: t('app.fmFolderName'),
    defaultNewFolderName: t('app.fmNewFolder'),
    cannotPasteIntoSource: t('app.fmCannotPasteIntoSource'),
    nameTaken: (name) => fill('app.fmNameTaken', name),
    rejectedFile: (name) => fill('app.fmRejectedFile', name),
    itemCount: plural('app.fmItemCountOne', 'app.fmItemCount'),
    folders: t('app.fmFolders'),
    uploads: t('app.fmUploads'),
    uploadsSummary: (done, total) => fill('app.fmUploadsSummary', done, total),
    dismissFinished: t('app.fmDismissFinished'),
    cancelUpload: (name) => fill('app.fmCancelUpload', name),
    dismissUpload: (name) => fill('app.fmDismissUpload', name),
    uploadPending: t('app.fmUploadPending'),
    uploadUploading: t('app.fmUploadUploading'),
    uploadDone: t('app.fmUploadDone'),
    uploadFailed: t('app.fmUploadFailed'),
    uploadCancelled: t('app.fmUploadCancelled'),
    announceDeleted: plural('app.fmDeletedOne', 'app.fmDeleted'),
    announcePasted: plural('app.fmMovedOne', 'app.fmMoved'),
    announceNewFolder: (name) => fill('app.fmFolderCreated', name),
    announceRenamed: (from, to) => fill('app.fmRenamed', from, to),
    announceUploadDone: (name) => fill('app.fmUploadDoneOf', name),
    announceUploadFailed: (name) => fill('app.fmUploadFailedOf', name),
    announceUploadCancelled: (name) => fill('app.fmUploadCancelledOf', name),
    announceSearchResults: plural('app.fmResultsOne', 'app.fmResults'),
    renameLabel: (name) => fill('app.fmRenameLabel', name),
    ariaToolbar: t('app.fmToolbar'),
    ariaFileOperations: t('app.fmOperations'),
    ariaViewMode: t('app.fmViewMode'),
    ariaBreadcrumb: t('app.fmBreadcrumb'),
    ariaFileList: t('app.fmList'),
    ariaFileManager: t('app.fmLibrary'),
    ariaFolderTree: t('app.fmFolders'),
  };
}
