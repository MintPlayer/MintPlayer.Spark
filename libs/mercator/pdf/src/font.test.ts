import { describe, expect, it } from 'vitest';
import { PdfFontError, PdfFontLicenceError, PdfWriter, TrueTypeFont, partsToBytes } from './index';
import { buildTestFont, TEST_GLYPHS } from './testing/fixtures';
import { checkStructure } from './testing/structure';
import { openPdf, pageText } from './testing/pdfjs';

describe('TrueTypeFont', () => {
  it('reads the tables and finds glyphs through a format 12 cmap', () => {
    const font = new TrueTypeFont(buildTestFont());
    expect(font.numGlyphs).toBe(40);
    expect(font.unitsPerEm).toBe(1000);
    expect(font.postScriptName).toBe('TestSans-Regular');
    expect(font.capHeight).toBe(700);
    for (const g of Object.values(TEST_GLYPHS)) {
      expect(font.glyphForCodePoint(g.codePoint)).toBe(g.gid);
    }
    expect(font.glyphForCodePoint(0x5a)).toBe(0);
    expect(font.advance(1)).toBe(250);
    // a glyph past the long metrics repeats the last advance
    expect(font.advance(39)).toBe(font.advance(35));
  });

  it('finds glyphs through a format 4 cmap alone', () => {
    const font = new TrueTypeFont(buildTestFont({ cmapFormats: 4 }));
    expect(font.glyphForCodePoint(0x41)).toBe(2);
    expect(font.glyphForCodePoint(0x20ac)).toBe(7);
    expect(font.glyphForCodePoint(0x1f600)).toBe(0);
    expect(font.glyphForCodePoint(0x42)).toBe(3);
    expect(font.glyphForCodePoint(0x43)).toBe(0);
  });

  it('refuses fonts that may not be embedded, with a clear error', () => {
    expect(() => new TrueTypeFont(buildTestFont({ fsType: 0x0002 })).assertEmbeddable()).toThrow(PdfFontLicenceError);
    expect(() => new TrueTypeFont(buildTestFont({ fsType: 0x0002 })).assertEmbeddable()).toThrow(/TestSans-Regular.*may not be embedded.*restricted/);
    expect(() => new TrueTypeFont(buildTestFont({ fsType: 0x0100 })).assertEmbeddable()).toThrow(/may not be subset/);
    expect(() => new TrueTypeFont(buildTestFont({ fsType: 0x0200 })).assertEmbeddable()).toThrow(/bitmaps/);
    // preview/print (4) and editable (8) embedding are allowed
    expect(() => new TrueTypeFont(buildTestFont({ fsType: 0x0004 })).assertEmbeddable()).not.toThrow();
    expect(() => new TrueTypeFont(buildTestFont({ fsType: 0x0008 })).assertEmbeddable()).not.toThrow();
    const writer = new PdfWriter({});
    expect(() => writer.embedFont(buildTestFont({ fsType: 0x0002 }))).toThrow(PdfFontLicenceError);
  });

  it('says what is wrong with files that are not TrueType', () => {
    const otf = Uint8Array.from([0x4f, 0x54, 0x54, 0x4f, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(() => new TrueTypeFont(otf)).toThrow(/CFF/);
    expect(() => new TrueTypeFont(Uint8Array.from([0x77, 0x4f, 0x46, 0x46, 0, 0, 0, 0, 0, 0, 0, 0]))).toThrow(/WOFF/);
    expect(() => new TrueTypeFont(new Uint8Array(4))).toThrow(PdfFontError);
    expect(() => new TrueTypeFont(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toThrow(/not a TrueType/);
    const cut = buildTestFont().subarray(0, 100);
    expect(() => new TrueTypeFont(cut)).toThrow(/damaged/);
  });
});

describe('subsetting', () => {
  const original = new TrueTypeFont(buildTestFont());

  it('keeps the glyph ids, empties the others and keeps the parts of a composite', () => {
    const subset = new TrueTypeFont(original.subset([3, 4]));
    // 0 (notdef), 3, 4, and the parts 5 and 6 of glyph 4; the tables stop after the highest id
    expect(subset.numGlyphs).toBe(7);
    expect(subset.glyphBytes(1).length).toBe(0);
    expect(subset.glyphBytes(2).length).toBe(0);
    expect(subset.glyphBytes(5).length).toBeGreaterThan(0);
    expect(subset.glyphBytes(6).length).toBeGreaterThan(0);
    expect(subset.glyphBytes(0).length).toBeGreaterThan(0);
    // ids and advances are the original's
    for (const gid of [0, 3, 4, 5, 6]) {
      expect(subset.advance(gid)).toBe(original.advance(gid));
    }
    expect(subset.advance(2)).toBe(0);
  });

  it('drops hinting programs, in simple and in composite glyphs', () => {
    const subset = new TrueTypeFont(original.subset([3, 4]));
    const before = original.glyphBytes(3);
    const after = subset.glyphBytes(3);
    // glyph 3 had 5 instruction bytes
    expect(before.length - after.length).toBeGreaterThanOrEqual(4);
    const view = new DataView(after.buffer, after.byteOffset, after.byteLength);
    const contours = view.getInt16(0);
    expect(view.getUint16(10 + contours * 2)).toBe(0);
    // glyph 4 is a composite whose last part had the instruction flag
    const composite = subset.glyphBytes(4);
    const cv = new DataView(composite.buffer, composite.byteOffset, composite.byteLength);
    expect(cv.getInt16(0)).toBe(-1);
    expect(cv.getUint16(10) & 0x0020).toBe(0x0020);
    expect(cv.getUint16(10 + 8) & 0x0100).toBe(0);
    expect(cv.getUint16(10 + 8 + 2)).toBe(6);
  });

  it('keeps ids far up, and is small for few glyphs', () => {
    const big = new TrueTypeFont(buildTestFont({ glyphCount: 600 }));
    const subset = big.subset([2, 590]);
    const parsed = new TrueTypeFont(subset);
    expect(parsed.numGlyphs).toBe(591);
    expect(parsed.glyphBytes(590).length).toBeGreaterThan(0);
    expect(parsed.glyphBytes(300).length).toBe(0);
    expect(subset.length).toBeLessThan(big.bytes.length / 2);
  });

  it('writes correct checksums: the whole file sums to the magic number', () => {
    const bytes = original.subset([2]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let sum = 0;
    for (let i = 0; i + 4 <= bytes.length; i += 4) {
      sum = (sum + view.getUint32(i)) >>> 0;
    }
    expect(sum).toBe(0xb1b0afba);
  });

  it('refuses a glyph id the font does not have', () => {
    expect(() => original.subset([999])).toThrow(/not in the font/);
  });
});

describe('text with an embedded font', () => {
  it('is selectable and searchable: the text of a page comes back, accents, euro and a non-BMP character included', async () => {
    const writer = new PdfWriter({});
    const font = writer.embedFont(buildTestFont());
    const page = writer.beginPage({ width: 300, height: 200 });
    page.setFillColor([0, 0, 0]);
    page.text(font, 20, 'AB \u00e9\u20ac\u{1f600}', { matrix: [1, 0, 0, 1, 10, 100] });
    page.text(font, 10, [{ gid: 2, text: 'A', adjust: 100 }, { gid: 3, text: 'B' }], { matrix: [1, 0, 0, 1, 10, 50], horizontalScale: 50 });
    await page.end();
    const bytes = await partsToBytes(await writer.finish());
    expect(checkStructure(bytes).problems).toEqual([]);
    const doc = await openPdf(bytes);
    const texts = await pageText(doc, 1);
    expect(texts.join('')).toContain('AB \u00e9\u20ac\u{1f600}');
    expect(texts.join('')).toContain('AB');
  });

  it('writes the font as a subset with widths and a ToUnicode map', async () => {
    const writer = new PdfWriter({});
    const font = writer.embedFont(buildTestFont({ glyphCount: 600 }));
    const page = writer.beginPage({ width: 100, height: 100 });
    page.text(font, 10, 'A');
    await page.end();
    const bytes = await partsToBytes(await writer.finish());
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toMatch(/\/BaseFont \/[A-Z]{6}\+TestSans-Regular/);
    expect(text).toContain('/Encoding /Identity-H');
    expect(text).toContain('/CIDToGIDMap /Identity');
    expect(text).toMatch(/\/W \[2 \[602\]\]/);
    expect(text).toContain('/FontFile2');
  });
});
