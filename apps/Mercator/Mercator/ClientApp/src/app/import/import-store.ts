import type { ClipboardPayload } from '@mintplayer/mercator-cad';
import { CLIPBOARD_DATABASE, CLIPBOARD_STORE } from '../viewer/clipboard-store';

// Where an import into an open drawing leaves its payload for the viewer's worker (styles PRD D45): the shape clipboard's
// database, under a key of its own, so the user's clipboard is not replaced. Both workers read and write it.

const IMPORT_KEY = 'import';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(CLIPBOARD_DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(CLIPBOARD_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(CLIPBOARD_STORE, mode);
      const request = act(transaction.objectStore(CLIPBOARD_STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export async function writeImport(payload: ClipboardPayload): Promise<void> {
  await run('readwrite', (store) => store.put(payload, IMPORT_KEY));
}

/** The payload an import left, or null when none (or another's id: a newer import replaced it). */
export async function readImport(id: string): Promise<ClipboardPayload | null> {
  const payload = await run<ClipboardPayload | undefined>('readonly', (store) => store.get(IMPORT_KEY));
  return payload !== undefined && payload.id === id ? payload : null;
}

export async function clearImport(): Promise<void> {
  await run('readwrite', (store) => store.delete(IMPORT_KEY));
}
