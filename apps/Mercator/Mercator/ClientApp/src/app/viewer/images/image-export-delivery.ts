import type { ImageExportFile } from './image-export-types';

// How the files of an export reach the user (docs/mercator_image_icon_export_PRD.md D19): several files as one zip, straight into a folder
// where the browser can write to one (the File System Access API: Chromium on a desktop), with the folder remembered per drawing and
// export, and each file on its own. Nothing here is sent to a server.

/** A blob's bytes: `Blob.arrayBuffer` where there is one, else a `FileReader` (an older DOM). */
export async function bytesOf(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Several files as one zip. The library loads only when a zip is made. */
export async function zipOf(files: readonly ImageExportFile[]): Promise<Blob> {
  const { zipFiles } = await import('@mintplayer/image-formats');
  const entries = await Promise.all(files.map(async (file) => ({ name: file.name, data: await bytesOf(file.blob) })));
  return new Blob([zipFiles(entries) as BlobPart], { type: 'application/zip' });
}

// ------------------------------------------------------------------------------------------------ a folder

/** The part of a `FileSystemDirectoryHandle` the export uses, so that a test gives its own. */
export interface DirectoryLike {
  readonly name: string;
  getFileHandle(name: string, options: { create: boolean }): Promise<{ createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }> }>;
  queryPermission?(descriptor: { mode: 'readwrite' }): Promise<string>;
  requestPermission?(descriptor: { mode: 'readwrite' }): Promise<string>;
}

/** Whether this browser can write into a folder the user picks. The button is hidden where it cannot. */
export const folderSupported = (scope: { showDirectoryPicker?: unknown } = globalThis as { showDirectoryPicker?: unknown }): boolean => typeof scope.showDirectoryPicker === 'function';

/** The user picks a folder. Throws an `AbortError` when they close the picker. */
export async function chooseFolder(scope: { showDirectoryPicker?: (options: { mode: 'readwrite'; id?: string }) => Promise<DirectoryLike> } = globalThis as never): Promise<DirectoryLike> {
  if (typeof scope.showDirectoryPicker !== 'function') throw new Error('This browser cannot save into a folder.');
  return scope.showDirectoryPicker({ mode: 'readwrite', id: 'mercator-icons' });
}

/** The key a folder is remembered under: one per drawing and export, so each export updates its own folder in place. */
export const folderKey = (drawingKey: string, exportId: string): string => `${drawingKey}|${exportId}`;

/** Where handles are kept between visits. A handle is not JSON: it goes into IndexedDB, which stores it by structured clone. */
export interface HandleStore {
  get(key: string): Promise<DirectoryLike | null>;
  set(key: string, handle: DirectoryLike): Promise<void>;
  delete(key: string): Promise<void>;
}

const DB_NAME = 'mercator-export-folders';
const STORE = 'handles';

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = work(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** The handles in the browser's IndexedDB; every call that fails answers as if nothing was kept (a private window has none). */
export function indexedDbHandleStore(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): HandleStore {
  return {
    async get(key) {
      if (factory === undefined) return null;
      try {
        return ((await run(await openDb(factory), 'readonly', (s) => s.get(key))) as DirectoryLike | undefined) ?? null;
      } catch {
        return null;
      }
    },
    async set(key, handle) {
      if (factory === undefined) return;
      try {
        await run(await openDb(factory), 'readwrite', (s) => s.put(handle, key));
      } catch {
        // The folder is simply not remembered.
      }
    },
    async delete(key) {
      if (factory === undefined) return;
      try {
        await run(await openDb(factory), 'readwrite', (s) => s.delete(key));
      } catch {
        // Nothing was kept.
      }
    },
  };
}

/** The remembered folder's permission is asked again when the browser has taken it back (every new visit). False when the user says no. */
export async function ensureWritable(folder: DirectoryLike): Promise<boolean> {
  const descriptor = { mode: 'readwrite' } as const;
  if (folder.queryPermission === undefined) return true;
  if ((await folder.queryPermission(descriptor)) === 'granted') return true;
  return folder.requestPermission !== undefined && (await folder.requestPermission(descriptor)) === 'granted';
}

export class FolderPermissionError extends Error {
  constructor() {
    super('The folder was not allowed to be written to.');
    this.name = 'FolderPermissionError';
  }
}

/** Writes the files into the folder, over the ones of the same name: exporting again updates them in place. */
export async function saveIntoFolder(folder: DirectoryLike, files: readonly ImageExportFile[]): Promise<void> {
  if (!(await ensureWritable(folder))) throw new FolderPermissionError();
  for (const file of files) {
    const handle = await folder.getFileHandle(file.name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(file.blob);
    await writable.close();
  }
}

/** A file on its own: the browser downloads it. */
export function downloadFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
