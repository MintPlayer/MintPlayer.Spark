import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { PdfImportError, PdfWriter, partsToBytes } from './index';
import { checkStructure } from './testing/structure';
import { loadPdfJs, openPdf, operatorCounts, pageText } from './testing/pdfjs';

/** A source file made by our own writer: invented lines, two layers, a page turned, a page with a crop box, and a text. */
async function sourceFile(): Promise<Uint8Array> {
  const writer = new PdfWriter({ title: 'Source' });
  const roads = writer.addLayer({ name: 'Roads' });
  const hidden = writer.addLayer({ name: 'Hidden', visible: false });
  const first = writer.beginPage({ width: 200, height: 100 });
  first.useLayer(roads);
  first.setStrokeColor([255, 0, 0]);
  first.moveTo(0, 0);
  first.lineTo(200, 100);
  first.stroke();
  first.useLayer(hidden);
  first.setStrokeColor([0, 0, 255]);
  first.moveTo(0, 100);
  first.lineTo(200, 0);
  first.stroke();
  first.useLayer(null);
  first.invisibleText('Source text', [10, 0, 0, 10, 10, 10], 80);
  await first.end();
  const second = writer.beginPage({ width: 50, height: 50 });
  second.rect(1, 1, 48, 48);
  second.stroke();
  await second.end();
  const turned = writer.beginPage({ width: 200, height: 100, rotate: 90 });
  turned.moveTo(0, 0);
  turned.lineTo(200, 100);
  turned.stroke();
  await turned.end();
  const cropped = writer.beginPage({ width: 200, height: 100, cropBox: [20, 10, 120, 60] });
  cropped.rect(0, 0, 200, 100);
  cropped.stroke();
  await cropped.end();
  return partsToBytes(await writer.finish());
}

async function place(source: Uint8Array, options: Parameters<PdfWriter['addPdfPage']>[1] = {}): Promise<{ bytes: Uint8Array; width: number; height: number; layers: number }> {
  const writer = new PdfWriter({});
  const underlay = await writer.addPdfPage(source, options);
  const page = writer.beginPage({ width: 400, height: 400 });
  page.drawForm(underlay, [1, 0, 0, 1, 100, 100]);
  page.setStrokeColor([0, 128, 0]);
  page.moveTo(0, 0);
  page.lineTo(400, 400);
  page.stroke();
  await page.end();
  return { bytes: await partsToBytes(await writer.finish()), width: underlay.width, height: underlay.height, layers: underlay.layers.length };
}

async function formArgs(bytes: Uint8Array): Promise<{ matrix: number[]; bbox: number[] }> {
  const doc = await openPdf(bytes);
  const list = await (await doc.getPage(1)).getOperatorList();
  const pdfjs = await loadPdfJs();
  const index = list.fnArray.indexOf(pdfjs.OPS.paintFormXObjectBegin);
  const args = list.argsArray[index] as [number[], number[]];
  return { matrix: args[0], bbox: args[1] };
}

describe('PDF underlay', () => {
  it('takes a page over as a form, with its lines and text, and keeps ours on top', async () => {
    const source = await sourceFile();
    const result = await place(source);
    expect(result.width).toBe(200);
    expect(result.height).toBe(100);
    expect(checkStructure(result.bytes).problems).toEqual([]);
    const doc = await openPdf(result.bytes);
    const counts = await operatorCounts(doc, 1);
    expect(counts['paintFormXObjectBegin']).toBe(1);
    expect(counts['constructPath']).toBeGreaterThanOrEqual(2);
    // the source's invisible text is still text, found inside the form
    expect((await pageText(doc, 1)).join('')).toContain('Source text');
  });

  it('keeps the layers of the source as layers, with a prefix and its default state', async () => {
    const result = await place(await sourceFile());
    expect(result.layers).toBe(2);
    const doc = await openPdf(result.bytes);
    const config = await doc.getOptionalContentConfig();
    const groups = [...config].map(([, g]) => ({ name: g.name, visible: g.visible }));
    expect(groups).toEqual([
      { name: 'PDF: Roads', visible: true },
      { name: 'PDF: Hidden', visible: false },
    ]);
    // their own marker key does not stay behind
    expect(Buffer.from(result.bytes).toString('latin1')).not.toContain('MercatorLayerVisible');
    // and they are listed together under one label
    expect(Buffer.from(result.bytes).toString('latin1')).toMatch(/\/Order \[\[\(PDF\) \d+ 0 R \d+ 0 R\]\]/);
  });

  it('can leave the layers out', async () => {
    const result = await place(await sourceFile(), { layerPrefix: false });
    expect(result.layers).toBe(0);
    const config = await (await openPdf(result.bytes)).getOptionalContentConfig();
    expect([...config]).toHaveLength(0);
  });

  it('chooses the page, and says when it does not exist', async () => {
    const source = await sourceFile();
    const second = await place(source, { pageIndex: 1 });
    expect([second.width, second.height]).toEqual([50, 50]);
    await expect(place(source, { pageIndex: 9 })).rejects.toThrow(/page 9 does not exist/);
    await expect(place(source, { pageIndex: 9 })).rejects.toMatchObject({ reason: 'page' });
  });

  it('turns a page by its /Rotate so it stands upright', async () => {
    const source = await sourceFile();
    const turned = await place(source, { pageIndex: 2 });
    expect([turned.width, turned.height]).toEqual([100, 200]);
    const { matrix, bbox } = await formArgs(turned.bytes);
    // the top right corner of the 200 x 100 box goes to the bottom right of the 100 x 200 page
    const [a, b, c, d, e, f] = matrix as [number, number, number, number, number, number];
    expect(a * 200 + c * 100 + e).toBeCloseTo(100, 3);
    expect(b * 200 + d * 100 + f).toBeCloseTo(0, 3);
    expect(Array.from(bbox)).toEqual([0, 0, 200, 100]);
    const unturned = await place(source, { pageIndex: 2, applyRotation: false });
    expect([unturned.width, unturned.height]).toEqual([200, 100]);
  });

  it('uses the crop box, or the media box when asked', async () => {
    const source = await sourceFile();
    const cropped = await place(source, { pageIndex: 3 });
    expect([cropped.width, cropped.height]).toEqual([100, 50]);
    const { matrix, bbox } = await formArgs(cropped.bytes);
    expect(Array.from(bbox)).toEqual([20, 10, 120, 60]);
    // the box's lower left corner lands at the origin of the form
    expect(matrix[4]).toBe(-20);
    expect(matrix[5]).toBe(-10);
    const media = await place(source, { pageIndex: 3, box: 'media' });
    expect([media.width, media.height]).toEqual([200, 100]);
  });

  it('opens an encrypted file with its password, and says when it is wrong or missing', async () => {
    const source = await PDFDocument.load(await sourceFile());
    source.encrypt({ userPassword: 'pw', ownerPassword: 'owner', permissions: { printing: true } });
    const encrypted = await source.save();
    const ok = await place(encrypted, { password: 'pw' });
    expect(ok.width).toBe(200);
    expect(checkStructure(ok.bytes).problems).toEqual([]);
    await expect(place(encrypted)).rejects.toMatchObject({ reason: 'password' });
    await expect(place(encrypted)).rejects.toThrow(/needs a password/);
    await expect(place(encrypted, { password: 'nope' })).rejects.toMatchObject({ reason: 'password' });
  });

  it('gives a clear error for files that are not PDF or are damaged', async () => {
    const garbage = new Uint8Array(500).map((_, i) => (i * 37) & 255);
    await expect(place(garbage)).rejects.toBeInstanceOf(PdfImportError);
    await expect(place(garbage)).rejects.toMatchObject({ reason: 'damaged' });
    await expect(place(new Uint8Array(0))).rejects.toThrow(/cannot be read/);
    await expect(place(new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n'))).rejects.toBeInstanceOf(PdfImportError);
    // a cut-off file is repaired or refused, but never fails with an error that is not ours
    const whole = await sourceFile();
    const outcome = await place(whole.subarray(0, Math.floor(whole.length * 0.6))).then(
      () => 'taken',
      (error: unknown) => (error instanceof PdfImportError ? 'refused' : 'wrong error'),
    );
    expect(['taken', 'refused']).toContain(outcome);
  });

  it('takes a blank page as an empty form of its size', async () => {
    const blank = await PDFDocument.create();
    blank.addPage([300, 200]);
    const result = await place(await blank.save());
    expect([result.width, result.height]).toEqual([300, 200]);
    expect(checkStructure(result.bytes).problems).toEqual([]);
    await openPdf(result.bytes);
  });

  it('gives back the object numbers it did not use, so the file has no long run of free entries', async () => {
    const result = await place(await sourceFile());
    const report = checkStructure(result.bytes);
    expect(report.problems).toEqual([]);
    const text = Buffer.from(result.bytes).toString('latin1');
    const size = Number(/\/Type \/XRef \/Size (\d+)/.exec(text)?.[1]);
    // 4 fixed + the xref + form, page, content, layers, resources: far fewer than the source's object count plus the reserve
    expect(size - report.objects).toBeLessThan(12);
  });

  it('keeps @cantoo/pdf-lib out of every file but underlay.ts (it is loaded by a dynamic import)', () => {
    const directory = fileURLToPath(new URL('.', import.meta.url));
    const offenders: string[] = [];
    for (const name of readdirSync(directory)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts') || name === 'underlay.ts') {
        continue;
      }
      if (/from '@cantoo|import\('@cantoo/.test(readFileSync(directory + name, 'utf8'))) {
        offenders.push(name);
      }
    }
    expect(offenders).toEqual([]);
    // and the writer reaches underlay.ts only through import()
    const writer = readFileSync(directory + 'writer.ts', 'utf8');
    expect(writer).toContain("await import('./underlay')");
    expect(writer).not.toMatch(/^import [^t].* from '\.\/underlay'/m);
  });
});
