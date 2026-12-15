import { ATLAS_SIZE } from '@mintplayer/mercator-render';
import type { ReplacedFont } from '@mintplayer/mercator-text';
import { describe, expect, it } from 'vitest';
import { AtlasMirror, AtlasPoster } from './atlas-pages';
import { fontLabel, ReplacedFontsNotice, replacedLines } from './replaced-fonts';

const page = (fill: number): Uint8Array => new Uint8Array(ATLAS_SIZE * ATLAS_SIZE).fill(fill);

describe('the atlas in pages (annotation PRD D2)', () => {
  it('posts only the pages whose version moved, and nothing when the atlas did not', () => {
    const poster = new AtlasPoster();
    const atlas = { pages: [page(1), page(2)], pageVersions: [1, 1], version: 2 };
    const first = poster.update(atlas);
    expect(first?.pages.map((p) => p.index)).toEqual([0, 1]);
    expect(poster.update(atlas)).toBeNull();
    atlas.pageVersions[1] = 2;
    atlas.pages[1] = page(9);
    atlas.version = 3;
    const next = poster.update(atlas);
    expect(next?.pages.map((p) => p.index)).toEqual([1]);
    expect(next?.pages[0].pixels[0]).toBe(9);
    // A copy goes to the page: a later write in the worker does not reach it.
    atlas.pages[1][0] = 0;
    expect(next?.pages[0].pixels[0]).toBe(9);
  });

  it('posts everything again after a reset (a drawing was opened)', () => {
    const poster = new AtlasPoster();
    const atlas = { pages: [page(1)], pageVersions: [1], version: 1 };
    poster.update(atlas);
    poster.reset();
    expect(poster.update(atlas)?.pages).toHaveLength(1);
  });

  it('is mirrored by the page, which grows with the worker', () => {
    const mirror = new AtlasMirror(20);
    mirror.apply({ pages: [{ index: 0, version: 1, pixels: page(5) }, { index: 2, version: 3, pixels: page(7) }], version: 4 });
    expect(mirror.pages).toHaveLength(3);
    expect(mirror.pageVersions).toEqual([1, 0, 3]);
    expect(mirror.pixels[0]).toBe(5);
    expect(mirror.pages[2][10]).toBe(7);
    expect(mirror.version).toBe(4);
  });
});

describe('the replaced fonts (annotation PRD D2)', () => {
  const same: ReplacedFont = { asked: 'C:\\fonts\\Calibri.ttf', used: 'carlito.ttf', sameWidths: true };
  const other: ReplacedFont = { asked: 'romans.shx', used: 'arial.ttf', sameWidths: false };

  it('names a font without its folder and its extension', () => {
    expect(fontLabel('C:\\fonts\\Calibri.ttf')).toBe('Calibri');
    expect(fontLabel('txt.shx')).toBe('txt');
  });

  it('says whether the widths are the same', () => {
    expect(replacedLines([same, other])).toEqual([
      { key: 'app.fontsReplacedSame', values: ['Calibri', 'carlito'] },
      { key: 'app.fontsReplacedOther', values: ['romans', 'arial'] },
    ]);
  });

  it('is told once per drawing, and can be read again', () => {
    const notice = new ReplacedFontsNotice();
    expect(notice.heard([])).toBe(false);
    expect(notice.heard([same])).toBe(true);
    expect(notice.heard([same, other])).toBe(false);
    expect(notice.count).toBe(2);
    notice.reset();
    expect(notice.count).toBe(0);
    expect(notice.heard([other])).toBe(true);
  });
});
