import { createFontSet } from '@mintplayer/mercator-text';
import { describe, expect, it } from 'vitest';
import type { AccountAssetList } from './file-types';
import { fetchPenTable, listPenTables } from './account-pen-tables';
import { sampleOf } from './font-sample';
import { forgetUserFontBytes, accountUserFonts } from './user-fonts';
import { uploadParts } from './upload-parts';
import { readRepoBytes } from '../../repo-files-test-kit';

const liberation = (): Uint8Array => readRepoBytes('apps', 'Mercator', 'Mercator', 'ClientApp', 'public', 'fonts', 'liberation', 'LiberationSans-Regular.ttf');

const list = (assets: AccountAssetList['assets']): AccountAssetList => ({ assets, storageBytes: 1, maxStorageBytes: 100 });
const asset = (id: string, name: string, kind: AccountAssetList['assets'][number]['kind'], sha: string) => ({
  id,
  name,
  kind,
  bytes: 10,
  sha256: sha,
  createdAt: '2026-12-14T00:00:00Z',
  download: `/api/mercator/assets/${id}`,
});

function server(assets: AccountAssetList['assets'], bytes: Record<string, Uint8Array>): { fn: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === '/api/mercator/assets') return new Response(JSON.stringify(list(assets)), { status: 200 });
    const id = url.split('/').pop()!;
    return bytes[id] === undefined ? new Response(null, { status: 404 }) : new Response(bytes[id] as BlobPart, { status: 200 });
  }) as typeof fetch;
  return { fn, calls };
}

describe('the account\'s fonts for the worker', () => {
  it('gives the fonts and SHX files, not the pen tables, under their file names', async () => {
    forgetUserFontBytes();
    const s = server([asset('a1', 'verdana.ttf', 'font', 's1'), asset('a2', 'txt2.shx', 'shx', 's2'), asset('a3', 'plot.ctb', 'ctb', 's3')], { a1: new Uint8Array([1, 2, 3]), a2: new Uint8Array([4]) });
    const fonts = await accountUserFonts(s.fn).list();
    expect(fonts.map((f) => f.name)).toEqual(['verdana.ttf', 'txt2.shx']);
    expect([...fonts[0].bytes]).toEqual([1, 2, 3]);
    expect(s.calls).toEqual(['/api/mercator/assets', '/api/mercator/assets/a1', '/api/mercator/assets/a2']);
  });

  it('fetches a font once for the session, however many drawings are opened', async () => {
    forgetUserFontBytes();
    const s = server([asset('a1', 'verdana.ttf', 'font', 'same-sha')], { a1: new Uint8Array([1]) });
    const source = accountUserFonts(s.fn);
    await source.list();
    await source.list();
    expect(s.calls.filter((c) => c.endsWith('/a1'))).toHaveLength(1);
  });

  it('leaves a font out that cannot be fetched, and gives none to someone who is not signed in', async () => {
    forgetUserFontBytes();
    const broken = server([asset('a1', 'gone.ttf', 'font', 'x1'), asset('a2', 'here.ttf', 'font', 'x2')], { a2: new Uint8Array([9]) });
    expect((await accountUserFonts(broken.fn).list()).map((f) => f.name)).toEqual(['here.ttf']);
    const denied = (async () => new Response(null, { status: 401 })) as unknown as typeof fetch;
    expect(await accountUserFonts(denied).list()).toEqual([]);
    const offline = (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch;
    expect(await accountUserFonts(offline).list()).toEqual([]);
  });

  it('is found by the text library under the file name a drawing asks for', async () => {
    forgetUserFontBytes();
    const s = server([asset('a1', 'verdana.ttf', 'font', 'v1')], { a1: liberation() });
    const fonts = await accountUserFonts(s.fn).list();
    const set = createFontSet(async () => new Uint8Array(0), fonts);
    // The font of the file, not the stand-in: its id is made of the file's bytes.
    expect(set.font({ name: 'verdana.ttf' }).id.startsWith('user:')).toBe(true);
    expect(set.font({ name: 'unknown.ttf' }).id.startsWith('user:')).toBe(false);
  });
});

describe('the account\'s pen tables', () => {
  it('lists CTB and STB only and fetches one when asked', async () => {
    const s = server([asset('a1', 'verdana.ttf', 'font', 's1'), asset('a3', 'plot.ctb', 'ctb', 's3'), asset('a4', 'plot.stb', 'stb', 's4')], { a3: new Uint8Array([7, 7]) });
    const tables = await listPenTables(s.fn);
    expect(tables.map((t) => `${t.name}:${t.kind}`)).toEqual(['plot.ctb:ctb', 'plot.stb:stb']);
    expect([...(await fetchPenTable(tables[0], s.fn))!]).toEqual([7, 7]);
    expect(await fetchPenTable(tables[1], s.fn)).toBeNull();
  });
});

describe('a sample of a font\'s letters', () => {
  it('draws the letters with the font itself as filled outlines', () => {
    const sample = sampleOf('LiberationSans-Regular.ttf', liberation());
    expect(sample).not.toBeNull();
    expect(sample?.kind).toBe('outline');
    expect(sample?.path.startsWith('M')).toBe(true);
    expect(sample?.width).toBeGreaterThan(500);
    // Y is turned: the letters stand above the baseline, so their y is smaller than it.
    const ys = [...(sample?.path ?? '').matchAll(/[ML]-?[\d.]+ (-?[\d.]+)/g)].map((m) => Number(m[1]));
    expect(Math.min(...ys)).toBeLessThan(sample!.baseline);
  });

  it('gives null for a file that is not a font', () => {
    expect(sampleOf('broken.ttf', new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(sampleOf('broken.shx', new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
});

describe('the parts of an upload', () => {
  it('cuts the file into parts named 1, 2, ... in order, the last one shorter', () => {
    const parts = uploadParts(new Blob([new Uint8Array(10)]), 4);
    expect(parts.map((p) => p.name)).toEqual(['1', '2', '3']);
    expect(parts.map((p) => p.blob.size)).toEqual([4, 4, 2]);
  });

  it('sends an empty file as one empty part, so the server can say what is wrong with it', () => {
    const parts = uploadParts(new Blob([]), 4);
    expect(parts).toHaveLength(1);
    expect(parts[0].blob.size).toBe(0);
  });
});
