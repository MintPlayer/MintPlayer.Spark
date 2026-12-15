import { describe, expect, it } from 'vitest';
import { PdfImageError, PdfWriter, partsToBytes } from './index';
import { encodePng } from './testing/fixtures';
import { checkStructure } from './testing/structure';
import { openPdf, operatorCounts } from './testing/pdfjs';

describe('the other image kinds', () => {
  it('writes bilevel, stencil, CCITT G4 and raw grey with alpha as the PDF wants them', async () => {
    const writer = new PdfWriter({});
    const bilevel = await writer.addImage({ kind: 'bilevel', width: 10, height: 2, data: Uint8Array.from([0xff, 0xc0, 0x00, 0x40]) });
    const stencil = await writer.addImage({ kind: 'stencil', width: 8, height: 1, data: Uint8Array.from([0xf0]) });
    const stencilZeros = await writer.addImage({ kind: 'stencil', width: 8, height: 1, data: Uint8Array.from([0xf0]), paintOnes: false });
    const fax = await writer.addImage({ kind: 'ccitt', width: 1728, height: 20, data: Uint8Array.from([1, 2, 3, 4, 5]), blackIs1: true });
    const faxMask = await writer.addImage({ kind: 'ccitt', width: 64, height: 4, data: Uint8Array.from([9, 9]), stencil: true });
    const graya = await writer.addImage({ kind: 'raw', width: 2, height: 1, format: 'graya', data: Uint8Array.from([10, 255, 20, 100]), interpolate: true });
    const rgba = await writer.addImage({ kind: 'raw', width: 1, height: 1, format: 'rgba', data: Uint8Array.from([1, 2, 3, 255]) });
    expect(bilevel.stencil).toBe(false);
    expect(stencil.stencil).toBe(true);
    expect(faxMask.stencil).toBe(true);
    const page = writer.beginPage({ width: 100, height: 100 });
    page.setFillColor([200, 0, 0]);
    for (const [i, image] of [bilevel, stencil, stencilZeros, fax, faxMask, graya, rgba].entries()) {
      page.drawImageRect(image, i * 10, 0, 9, 9);
    }
    await page.end();
    const bytes = await partsToBytes(await writer.finish());
    expect(checkStructure(bytes).problems).toEqual([]);
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toContain('/Width 10 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode');
    expect(text).toContain('/ImageMask true /BitsPerComponent 1 /Decode [1 0]');
    expect(text).toContain('/ImageMask true /BitsPerComponent 1 /Filter');
    expect(text).toContain('/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 1728 /Rows 20 /BlackIs1 true >>');
    expect(text).toContain('/Interpolate true');
    // grey+alpha and rgba each get a soft mask only when the alpha is not all 255
    expect((text.match(/\/SMask \d+ 0 R/g) ?? []).length).toBe(1);
    const counts = await operatorCounts(await openPdf(bytes), 1);
    expect(counts['paintImageXObject'] ?? 0).toBeGreaterThanOrEqual(1);
  });

  it('refuses data that is too short, a PNG that is not one, and a cut-off PNG', async () => {
    const writer = new PdfWriter({});
    await expect(writer.addImage({ kind: 'raw', width: 4, height: 4, format: 'rgb', data: new Uint8Array(10) })).rejects.toThrow(PdfImageError);
    await expect(writer.addImage({ kind: 'bilevel', width: 9, height: 2, data: new Uint8Array(3) })).rejects.toThrow(/need 4/);
    await expect(writer.addImage({ kind: 'png', data: new Uint8Array(100) })).rejects.toThrow(/not a PNG/);
    const png = encodePng({ width: 4, height: 4, depth: 8, colourType: 6, sample: () => 5 });
    await expect(writer.addImage({ kind: 'png', data: png.subarray(0, png.length - 30) })).rejects.toThrow(/cut off|no image data|damaged/);
    // a refused image does not spoil the file
    await writer.beginPage({ width: 10, height: 10 }).end();
    expect(checkStructure(await partsToBytes(await writer.finish())).problems).toEqual([]);
  });

  it('writes an image added twice at once only once, in the order it was asked', async () => {
    const writer = new PdfWriter({});
    const data = new Uint8Array(30).fill(7);
    const [a, b, c] = await Promise.all([
      writer.addImage({ kind: 'raw', width: 10, height: 1, format: 'rgb', data }),
      writer.addImage({ kind: 'raw', width: 10, height: 1, format: 'rgb', data: Uint8Array.from(data) }),
      writer.addImage({ kind: 'raw', width: 5, height: 2, format: 'rgb', data }),
    ]);
    expect(a.num).toBe(b.num);
    expect(c.num).not.toBe(a.num);
    expect(a.num).toBeLessThan(c.num);
  });
});
