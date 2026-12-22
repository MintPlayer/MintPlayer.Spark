import type { ByteFile } from '../file';

// Where the tiles are kept, and what is between a file and its tiles (docs/mercator_point_clouds_PRD.md D3).

export interface CloudWriter {
  /** Puts the bytes at the end, and gives where they begin. */
  append(bytes: Uint8Array): number;
  close(): void;
}

/** A folder for one cloud. A file is written by one worker, and read by others only after it was closed. */
export interface CloudDisk {
  create(name: string): Promise<CloudWriter>;
  open(name: string): Promise<ByteFile>;
  remove(name: string): Promise<void>;
}

/** What a worker has and a page hasn't, so the page's types don't know it. */
interface SyncHandle {
  write(bytes: Uint8Array, options: { readonly at: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

/** The browser's private storage. Writing works in a worker only. */
export const folderDisk = (folder: FileSystemDirectoryHandle): CloudDisk => ({
  create: async (name) => {
    const file = (await folder.getFileHandle(name, { create: true })) as unknown as { createSyncAccessHandle(): Promise<SyncHandle> };
    const handle = await file.createSyncAccessHandle();
    handle.truncate(0);
    let end = 0;
    return {
      append: (bytes) => {
        const at = end;
        while (end < at + bytes.length) {
          const written = handle.write(bytes.subarray(end - at), { at: end });
          // A full disk throws, or writes nothing.
          if (written === 0) throw new DOMException('The storage is full.', 'QuotaExceededError');
          end += written;
        }
        return at;
      },
      close: () => {
        handle.flush();
        handle.close();
      },
    };
  },
  open: async (name) => {
    const file = await (await folder.getFileHandle(name)).getFile();
    return { size: file.size, read: async (at, length) => new Uint8Array(await file.slice(at, at + length).arrayBuffer()) };
  },
  remove: (name) => folder.removeEntry(name),
});
