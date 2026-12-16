import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { bytesOf, chooseFolder, ensureWritable, folderKey, folderSupported, FolderPermissionError, saveIntoFolder, zipOf, type DirectoryLike } from './image-export-delivery';

// How the files reach the user (docs/mercator_image_icon_export_PRD.md D19): one zip, a folder that is asked for again when the browser took
// its permission back, and nothing offered where the browser has no folder API.

const file = (name: string, text: string) => ({ name, blob: new Blob([text]) });

function folder(permission: string, answer = 'granted') {
  const written = new Map<string, string>();
  const directory: DirectoryLike & { written: Map<string, string>; asked: number } = {
    name: 'icons',
    written,
    asked: 0,
    queryPermission: async () => permission,
    requestPermission: async () => {
      directory.asked++;
      return answer;
    },
    getFileHandle: async (name) => ({
      createWritable: async () => {
        let content = '';
        return {
          write: async (data: Blob) => void (content = new TextDecoder().decode(await bytesOf(data))),
          close: async () => void written.set(name, content),
        };
      },
    }),
  };
  return directory;
}

describe('a zip', () => {
  it('holds every file under its own name', async () => {
    const zip = await zipOf([file('app-16.png', 'a'), file('app-32.png', 'bb')]);
    const entries = unzipSync(await bytesOf(zip));
    expect(Object.keys(entries)).toEqual(['app-16.png', 'app-32.png']);
    expect(new TextDecoder().decode(entries['app-32.png'])).toBe('bb');
  });
});

describe('a folder', () => {
  it('is offered only where the browser can pick one', () => {
    expect(folderSupported({})).toBe(false);
    expect(folderSupported({ showDirectoryPicker: () => undefined })).toBe(true);
    return expect(chooseFolder({})).rejects.toThrow();
  });

  it('is remembered per drawing and export', () => {
    expect(folderKey('d1', 'e1')).not.toBe(folderKey('d1', 'e2'));
    expect(folderKey('d1', 'e1')).not.toBe(folderKey('d2', 'e1'));
  });

  it('is written to over the files of the same name, without asking when the permission stands', async () => {
    const target = folder('granted');
    await saveIntoFolder(target, [file('a.png', 'one'), file('b.png', 'two')]);
    expect([...target.written.entries()]).toEqual([['a.png', 'one'], ['b.png', 'two']]);
    expect(target.asked).toBe(0);
  });

  it('asks again when the browser took the permission back, and writes when the user allows', async () => {
    const target = folder('prompt', 'granted');
    await saveIntoFolder(target, [file('a.png', 'one')]);
    expect(target.asked).toBe(1);
    expect(target.written.size).toBe(1);
  });

  it('writes nothing when the user says no', async () => {
    const target = folder('prompt', 'denied');
    expect(await ensureWritable(target)).toBe(false);
    await expect(saveIntoFolder(target, [file('a.png', 'one')])).rejects.toBeInstanceOf(FolderPermissionError);
    expect(target.written.size).toBe(0);
  });
});
