import { describe, expect, it } from 'vitest';
import type { DrawingFileInfo } from '../files/file-types';
import { copyFilesForPaste } from './paste-files';

// The files of pasted pictures (annotation PRD D17): one copy of each, none inside the same drawing, and a failure leaves the others alone.

const info = (id: string): DrawingFileInfo => ({ id, name: `${id}.png`, kind: 'image', contentType: 'image/png', bytes: 1, sha256: id, width: 1, height: 1, createdAt: '', download: '', source: null });

function service(refuse: readonly string[] = []) {
  const calls: [string, string, string][] = [];
  return {
    calls,
    copy: async (target: string, source: string, id: string): Promise<DrawingFileInfo> => {
      calls.push([target, source, id]);
      if (refuse.includes(id)) throw new Error('quota');
      return info(`${id}-copy`);
    },
  };
}

describe('the files of pasted pictures', () => {
  it('copies each file once, however many pictures show it', async () => {
    const files = service();
    const pasted = await copyFilesForPaste(files, 'target', 'source', ['a', 'b', 'a']);
    expect(files.calls).toEqual([['target', 'source', 'a'], ['target', 'source', 'b']]);
    expect(pasted.files.get('a')?.id).toBe('a-copy');
    expect(pasted.failed).toEqual([]);
  });

  it('copies nothing into the drawing the shapes came from', async () => {
    const files = service();
    const pasted = await copyFilesForPaste(files, 'same', 'same', ['a']);
    expect(files.calls).toEqual([]);
    expect(pasted.files.size).toBe(0);
  });

  it('goes on after a file that cannot be copied, and names it', async () => {
    const files = service(['a']);
    const pasted = await copyFilesForPaste(files, 't', 's', ['a', 'b']);
    expect(pasted.failed).toEqual(['a']);
    expect([...pasted.files.keys()]).toEqual(['b']);
  });
});
