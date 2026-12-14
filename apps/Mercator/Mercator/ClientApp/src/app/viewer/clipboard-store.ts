import type { ClipboardPayload } from '@mintplayer/mercator-cad';

// The shape clipboard's IndexedDB (docs/mercator_shortcuts_PRD.md D29): the worker writes the payload, the page reads its
// small `meta` record to enable Paste. One database for every tab of the origin.

export const CLIPBOARD_DATABASE = 'mercator-clipboard';
export const CLIPBOARD_STORE = 'clip';
export const CLIPBOARD_KEY = 'current';
export const CLIPBOARD_META_KEY = 'meta';
/** The `BroadcastChannel` that says what the clipboard holds now; null: nothing any more. */
export const CLIPBOARD_CHANNEL = 'mercator-clipboard';

/** What the page needs to know of the clipboard: its id, how many shapes, and the drawing they came from. */
export interface ClipboardInfo {
  readonly id: string;
  readonly count: number;
  readonly drawingKey: string;
}

/** The payload as stored: with the copy's base point, when COPYBASE gave one. */
export interface StoredClipboard extends ClipboardPayload {
  readonly base: readonly [number, number] | null;
}

export const infoOf = (payload: ClipboardPayload): ClipboardInfo => ({ id: payload.id, count: payload.count, drawingKey: payload.source.drawingKey });

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(CLIPBOARD_DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(CLIPBOARD_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function read<T>(key: string): Promise<T | null> {
  if (typeof indexedDB === 'undefined') return null;
  const database = await open();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const request = database.transaction(CLIPBOARD_STORE, 'readonly').objectStore(CLIPBOARD_STORE).get(key);
      request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

/** The clipboard's metadata; null when nothing was copied or IndexedDB is unavailable. */
export const readClipboardInfo = (): Promise<ClipboardInfo | null> => read<ClipboardInfo>(CLIPBOARD_META_KEY);

/** The whole payload, for a paste. */
export const readClipboard = (): Promise<StoredClipboard | null> => read<StoredClipboard>(CLIPBOARD_KEY);

/** Replaces the clipboard: the payload and its metadata in one transaction. */
/**
 * Empties the database: the clipboard, and an import on its way into an open drawing (`import-store.ts`). It empties the
 * store and keeps the database, because deleting one waits for every tab that has it open.
 */
export async function clearClipboard(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const database = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(CLIPBOARD_STORE, 'readwrite');
      transaction.objectStore(CLIPBOARD_STORE).clear();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export async function writeClipboard(payload: StoredClipboard): Promise<void> {
  const database = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(CLIPBOARD_STORE, 'readwrite');
      const store = transaction.objectStore(CLIPBOARD_STORE);
      store.put(payload, CLIPBOARD_KEY);
      store.put(infoOf(payload), CLIPBOARD_META_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}
