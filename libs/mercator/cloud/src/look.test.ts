import { describe, expect, it } from 'vitest';
import type { ByteFile } from './file';
import { digestOf, lookInto, type NamedFile } from './look';
import { fixture, memoryFile, textFile } from './testing';

const named = (name: string, bytes: Uint8Array): NamedFile => ({ name, file: memoryFile(bytes) });
const LIST = textFile('152000.10 168000.20 40.5\n152001.10 168000.20 40.6\n152002.10 168001.20 40.7\n');

describe('lookInto', () => {
  it('gives the same cloud for the same files, whatever they are called and in whatever order they come', async () => {
    const [a, b, c] = [named('a.las', fixture('simple.las')), named('b.e57', fixture('two-scans.e57')), named('c.xyz', LIST)];
    const one = await lookInto([a, b, c]);
    const other = await lookInto([{ ...c, name: 'renamed.txt' }, a, b, { ...a, name: 'copy of a.las' }]);
    expect(one.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(other.fingerprint).toBe(one.fingerprint);
    // Of a file that was chosen twice there is one, and each part keeps its number.
    expect(other.files.map(({ parts }) => parts.map(({ kind, points }) => [kind, points]))).toEqual(one.files.map(({ parts }) => parts.map(({ kind, points }) => [kind, points])));
    expect(one.files.map(({ name, parts }) => [name, parts.length]).sort()).toEqual([['a.las', 1], ['b.e57', 2], ['c.xyz', 1]]);
    expect((await lookInto([a, b])).fingerprint).not.toBe(one.fingerprint);
  });

  it('takes the note beside a cloud, in the letters that Windows wrote it in', async () => {
    const note = 'Unité d’exportation: Mètre\r\n\r\n  WKT: PROJCS["x"]\r\n';
    const utf16 = new Uint8Array(new Uint16Array([0xfeff, ...[...note].map((letter) => letter.charCodeAt(0))]).buffer);
    const old = Uint8Array.from([...'Unit'].map((letter) => letter.charCodeAt(0)).concat([0xe9], [...': M'].map((letter) => letter.charCodeAt(0)), [0xe8], [...'tre'].map((letter) => letter.charCodeAt(0))));
    const { notes, files, refused } = await lookInto([named('a.las', fixture('simple.las')), named('a.las.txt', utf16), named('b.las.txt', old), named('c.las.txt', textFile(note))]);
    expect(notes).toHaveLength(3);
    expect(new Set(notes.map(({ unit }) => unit))).toEqual(new Set([1]));
    expect([files.length, refused]).toEqual([1, []]);
  });

  it('says which files it can\'t open, and why', async () => {
    const moved: ByteFile = { size: 10, read: () => Promise.reject(new DOMException('It is gone.', 'NotFoundError')) };
    const found = await lookInto([named('photo.jpg', Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])), named('nothing.xyz', new Uint8Array()), named('cut.las', fixture('simple.las').slice(0, 100)), { name: 'moved.las', file: moved }]);
    expect(found.refused).toEqual([
      { name: 'cut.las', problem: 'damaged' },
      { name: 'moved.las', problem: 'gone' },
      { name: 'nothing.xyz', problem: 'empty' },
      { name: 'photo.jpg', problem: 'kind' },
    ]);
    expect([found.files, found.fingerprint]).toEqual([[], '']);
    await expect(lookInto([{ name: 'x.las', file: { size: 10, read: () => Promise.reject(new Error('A fault of ours.')) } }])).rejects.toThrow('A fault of ours.');
  });
});

describe('digestOf', () => {
  it('reads a little of a large file, and sees where it differs', async () => {
    const [bytes, reads] = [new Uint8Array(5_000_000), [] as number[]];
    const file: ByteFile = {
      size: bytes.length,
      read: async (at, length) => {
        reads.push(length);
        return bytes.slice(at, at + length);
      },
    };
    const before = await digestOf(file);
    expect(reads.reduce((sum, length) => sum + length, 0)).toBe(8 * 32768);
    bytes[bytes.length - 1] = 1;
    expect(await digestOf(file)).not.toBe(before);
    // As long as another one, or not: the size is in it.
    expect(await digestOf(memoryFile(new Uint8Array(100)))).not.toBe(await digestOf(memoryFile(new Uint8Array(101))));
  });
});
