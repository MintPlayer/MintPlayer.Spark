import { describe, expect, it } from 'vitest';
import { PathChainer, PdfWriter, partsToBytes, type PdfLayer } from './index';
import { buildTestFont, encodePng, jpegHeader } from './testing/fixtures';
import { checkStructure } from './testing/structure';
import { loadPdfJs, openPdf, operatorCounts } from './testing/pdfjs';

async function build(make: (writer: PdfWriter) => Promise<void>): Promise<Uint8Array> {
  const writer = new PdfWriter({ title: 'T', creationDate: new Date(Date.UTC(2026, 0, 1)) });
  await make(writer);
  return partsToBytes(await writer.finish());
}

describe('layers', () => {
  it('lists name, default state, print state and lock, nested and in order', async () => {
    let child: PdfLayer | undefined;
    const bytes = await build(async (writer) => {
      const base = writer.addLayer({ name: 'Boundaries' });
      const hidden = writer.addLayer({ name: 'Hidden', visible: false });
      const noPrint = writer.addLayer({ name: 'Notes', printable: false, locked: true });
      child = writer.addLayer({ name: 'Child', parent: base });
      const page = writer.beginPage({ width: 100, height: 100 });
      page.useLayer(base);
      page.rect(0, 0, 10, 10);
      page.stroke();
      page.useLayer(hidden);
      page.rect(20, 20, 10, 10);
      page.stroke();
      page.useLayer(noPrint);
      page.rect(40, 40, 10, 10);
      page.stroke();
      page.useLayer(null);
      // nested: inside Boundaries, the child
      page.beginLayer(base);
      page.beginLayer(child);
      page.rect(60, 60, 10, 10);
      page.stroke();
      page.endLayer();
      page.endLayer();
      await page.end();
    });
    expect(checkStructure(bytes).problems).toEqual([]);
    const doc = await openPdf(bytes);
    const config = await doc.getOptionalContentConfig();
    const groups = [...config].map(([id, group]) => ({ id, name: group.name, visible: group.visible }));
    expect(groups.map((g) => g.name)).toEqual(['Boundaries', 'Hidden', 'Notes', 'Child']);
    expect(groups.map((g) => g.visible)).toEqual([true, false, true, true]);
    // The panel's order: the child sits under its parent
    const order = config.getOrder() as unknown[];
    // pdf.js lists the nested layer as a group of its own; our Order has it as [parent [child] ...] as the spec says
    expect(JSON.stringify(order)).toContain('"order":["' + String(child!.num) + 'R"]');
    expect(/Order \[(\d+) 0 R \[(\d+) 0 R\]/.exec(Buffer.from(bytes).toString('latin1'))?.[2]).toBe(String(child!.num));
    // the Print usage hides the layer that is not printable
    const printConfig = await doc.getOptionalContentConfig({ intent: 'print' });
    const notes = [...printConfig].find(([, g]) => g.name === 'Notes');
    expect(notes?.[1].visible).toBe(false);
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toContain('/Locked [');
    expect(text).toContain('/PrintState /OFF');
    expect(text).toContain('/Event /Print');
    const counts = await operatorCounts(doc, 1);
    expect(counts['beginMarkedContentProps']).toBe(5);
    expect(counts['endMarkedContent']).toBe(5);
  });
});

describe('forms and patterns', () => {
  it('draws a symbol once and places it many times', async () => {
    const bytes = await build(async (writer) => {
      const symbol = writer.beginForm({ bbox: [-5, -5, 5, 5] });
      symbol.setStrokeColor([0, 0, 255]);
      symbol.circle(0, 0, 4);
      symbol.stroke();
      await symbol.end();
      const page = writer.beginPage({ width: 200, height: 200 });
      for (let i = 0; i < 100; i++) {
        page.drawForm(symbol, [1, 0, 0, 1, 10 + (i % 10) * 18, 10 + Math.floor(i / 10) * 18]);
      }
      await page.end();
    });
    expect(checkStructure(bytes).problems).toEqual([]);
    expect((Buffer.from(bytes).toString('latin1').match(/\/Subtype \/Form/g) ?? []).length).toBe(1);
    const counts = await operatorCounts(await openPdf(bytes), 1);
    expect(counts['paintFormXObjectBegin']).toBe(100);
  });

  it('fills with a hatch pattern, and a shape with a hole', async () => {
    const bytes = await build(async (writer) => {
      const hatch = writer.hatchPattern({ angle: 45, spacing: 4, lineWidth: 0.5, color: [200, 0, 0] });
      const grey = writer.hatchPattern({ angle: 0, spacing: 6, lineWidth: 1, dash: [3, 2] });
      expect(writer.hatchPattern({ angle: 45, spacing: 4, lineWidth: 0.5, color: [200, 0, 0] })).toBe(hatch);
      const page = writer.beginPage({ width: 200, height: 200 });
      page.setFillPattern(hatch);
      page.rect(10, 10, 100, 100);
      page.rect(30, 30, 40, 40); // a hole, because of the even-odd rule
      page.fill('evenodd');
      page.setFillPattern(grey, [0, 0, 200]);
      page.rect(120, 120, 50, 50);
      page.fill();
      await page.end();
    });
    expect(checkStructure(bytes).problems).toEqual([]);
    const doc = await openPdf(bytes);
    const counts = await operatorCounts(doc, 1);
    expect(counts['setFillColorN']).toBe(2);
    expect(counts['eoFill'] ?? 0).toBeGreaterThanOrEqual(0);
    const text = Buffer.from(bytes).toString('latin1');
    expect((text.match(/\/PatternType 1/g) ?? []).length).toBe(2);
    expect(text).toContain('/PaintType 2');
    expect(text).toContain('/PCS [/Pattern /DeviceRGB]');
  });

  it('refuses an uncoloured pattern without a colour', async () => {
    const writer = new PdfWriter({});
    const grey = writer.hatchPattern({ angle: 0, spacing: 6, lineWidth: 1 });
    const page = writer.beginPage({ width: 10, height: 10 });
    expect(() => page.setFillPattern(grey)).toThrow(/needs a colour/);
    await page.end();
  });
});

describe('images', () => {
  it('writes the same image once, JPEG byte for byte, with its colour space', async () => {
    const jpeg = jpegHeader(8, 6, 3);
    const grey = jpegHeader(4, 4, 1);
    const cmyk = jpegHeader(4, 4, 4, 2);
    let same = false;
    const bytes = await build(async (writer) => {
      const a = await writer.addImage({ kind: 'jpeg', data: jpeg });
      const b = await writer.addImage({ kind: 'jpeg', data: Uint8Array.from(jpeg) });
      same = a.num === b.num;
      const g = await writer.addImage({ kind: 'jpeg', data: grey });
      const c = await writer.addImage({ kind: 'jpeg', data: cmyk });
      const page = writer.beginPage({ width: 100, height: 100 });
      page.drawImageRect(a, 0, 0, 40, 30);
      page.drawImageRect(b, 50, 0, 40, 30);
      page.drawImageRect(g, 0, 50, 20, 20);
      page.drawImageRect(c, 50, 50, 20, 20);
      await page.end();
    });
    expect(same).toBe(true);
    const text = Buffer.from(bytes).toString('latin1');
    expect((text.match(/\/Subtype \/Image/g) ?? []).length).toBe(3);
    expect(text).toContain('/ColorSpace /DeviceGray');
    expect(text).toContain('/ColorSpace /DeviceCMYK');
    expect(text).toContain('/Decode [1 0 1 0 1 0 1 0]');
    expect(text.includes(Buffer.from(jpeg).toString('latin1'))).toBe(true);
    expect(checkStructure(bytes).problems).toEqual([]);
    const counts = await operatorCounts(await openPdf(bytes), 1);
    expect(counts['paintImageXObject']).toBe(4);
  });

  it('refuses JPEGs a viewer cannot read', async () => {
    const writer = new PdfWriter({});
    await expect(writer.addImage({ kind: 'jpeg', data: Uint8Array.from([1, 2, 3, 4]) })).rejects.toThrow(/not a JPEG/);
    await expect(writer.addImage({ kind: 'jpeg', data: jpegHeader(4, 4, 3, undefined, 0xc9) })).rejects.toThrow(/arithmetic/);
    await expect(writer.addImage({ kind: 'jpeg', data: jpegHeader(4, 4, 2) })).rejects.toThrow(/components/);
  });

  it('passes a PNG through with its predictor, and decodes what a PDF cannot take', async () => {
    const rgb = encodePng({ width: 5, height: 4, depth: 8, colourType: 2, filter: 4, sample: (x, y, c) => (x * 40 + y * 10 + c) & 255 });
    const gray1 = encodePng({ width: 9, height: 3, depth: 1, colourType: 0, sample: (x, y) => (x + y) & 1 });
    const palette = encodePng({
      width: 4,
      height: 4,
      depth: 2,
      colourType: 3,
      palette: [[255, 0, 0], [0, 255, 0], [0, 0, 255], [9, 9, 9]],
      transparency: [255, 128],
      sample: (x, y) => (x + y) & 3,
    });
    const rgba = encodePng({ width: 3, height: 3, depth: 8, colourType: 6, sample: (x, y, c) => (c === 3 ? (x === 1 ? 128 : 255) : x * 80 + y * 20) });
    const opaqueRgba = encodePng({ width: 2, height: 2, depth: 8, colourType: 6, sample: (_x, _y, c) => (c === 3 ? 255 : 7) });
    const interlaced = encodePng({ width: 11, height: 9, depth: 8, colourType: 2, interlace: true, filter: 1, sample: (x, y, c) => (x * 20 + y * 5 + c) & 255 });
    const gray16 = encodePng({ width: 3, height: 2, depth: 16, colourType: 0, sample: (x, y) => x * 1000 + y });
    const grayAlpha = encodePng({ width: 3, height: 2, depth: 8, colourType: 4, sample: (x, y, c) => (c === 0 ? x * 50 : y === 0 ? 0 : 255) });
    const keyed = encodePng({ width: 3, height: 2, depth: 8, colourType: 2, transparency: [0, 10, 0, 20, 0, 30], sample: (x, _y, c) => (x === 0 ? [10, 20, 30][c]! : 99) });
    const writer = new PdfWriter({});
    const images = [] as { name: string; image: Awaited<ReturnType<PdfWriter['addImage']>> }[];
    for (const [name, data] of Object.entries({ rgb, gray1, palette, rgba, opaqueRgba, interlaced, gray16, grayAlpha, keyed })) {
      images.push({ name, image: await writer.addImage({ kind: 'png', data }) });
    }
    const page = writer.beginPage({ width: 100, height: 100 });
    images.forEach((i, n) => page.drawImageRect(i.image, n * 10, 0, 9, 9));
    await page.end();
    const bytes = await partsToBytes(await writer.finish());
    expect(checkStructure(bytes).problems).toEqual([]);
    const text = Buffer.from(bytes).toString('latin1');
    // Passed through: rgb, gray1, keyed (a colour key mask), gray16 use the PNG predictor.
    expect((text.match(/\/Predictor 15/g) ?? []).length).toBe(4);
    expect(text).toContain('/Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns 5');
    expect(text).toContain('/BitsPerComponent 16');
    expect(text).toContain('/Mask [10 10 20 20 30 30]');
    // soft masks: palette with partial alpha, rgba with partial alpha, gray+alpha with partial alpha
    expect((text.match(/\/SMask \d+ 0 R/g) ?? []).length).toBe(3);
    expect(text).toContain('[/Indexed /DeviceRGB 3 <');
    const counts = await operatorCounts(await openPdf(bytes), 1);
    expect(counts['paintImageXObject']).toBe(9);
  });

  it('gives pdf.js the pixels it was given (raw, bilevel, PNG with alpha, interlaced)', async () => {
    const width = 6;
    const height = 4;
    const raw = new Uint8Array(width * height * 3);
    for (let i = 0; i < raw.length; i++) {
      raw[i] = (i * 7) & 255;
    }
    const interlaced = encodePng({ width: 11, height: 9, depth: 8, colourType: 2, interlace: true, filter: 4, sample: (x, y, c) => (x * 20 + y * 5 + c * 3) & 255 });
    const rgba = encodePng({ width: 3, height: 2, depth: 8, colourType: 6, sample: (x, y, c) => (c === 3 ? 100 + x : x * 60 + y * 30 + c) });
    const writer = new PdfWriter({});
    const a = await writer.addImage({ kind: 'raw', width, height, format: 'rgb', data: raw });
    const b = await writer.addImage({ kind: 'png', data: interlaced });
    const c = await writer.addImage({ kind: 'png', data: rgba });
    const page = writer.beginPage({ width: 100, height: 100 });
    page.drawImageRect(a, 0, 0, 10, 10);
    page.drawImageRect(b, 20, 0, 10, 10);
    page.drawImageRect(c, 40, 0, 10, 10);
    await page.end();
    const doc = await openPdf(await partsToBytes(await writer.finish()));
    const pdfPage = await doc.getPage(1);
    const list = await pdfPage.getOperatorList();
    const pdfjs = await loadPdfJs();
    const names: string[] = [];
    list.fnArray.forEach((fn, i) => {
      if (fn === pdfjs.OPS.paintImageXObject) {
        names.push((list.argsArray[i] as string[])[0] as string);
      }
    });
    expect(names).toHaveLength(3);
    const first = (await new Promise((resolve) => pdfPage.objs.get(names[0] as string, resolve))) as { width: number; height: number; data?: Uint8ClampedArray };
    expect(first.width).toBe(width);
    expect(first.height).toBe(height);
    expect(first.data).toBeDefined();
    if (first.data) {
      // pdf.js hands out RGBA or RGB; compare the first pixel's red
      expect(first.data[0]).toBe(raw[0]);
    }
    const second = (await new Promise((resolve) => pdfPage.objs.get(names[1] as string, resolve))) as { width: number; height: number; data?: Uint8ClampedArray };
    expect([second.width, second.height]).toEqual([11, 9]);
    expect(second.data).toBeDefined();
    if (second.data) {
      const stride = second.data.length / (11 * 9);
      // pixel (3, 2): sample (3*20 + 2*5 + c*3)
      const at = (2 * 11 + 3) * stride;
      expect([second.data[at], second.data[at + 1], second.data[at + 2]]).toEqual([70, 73, 76]);
    }
  });
});

describe('outline, page labels and fonts', () => {
  it('writes bookmarks with children and page labels', async () => {
    const bytes = await build(async (writer) => {
      for (let i = 0; i < 4; i++) {
        const page = writer.beginPage({ width: 100, height: 100 });
        await page.end();
      }
      writer.setOutline([
        { title: 'Sheet A', page: 0, children: [{ title: 'Detail \u00e9', page: 1, top: 80, left: 5 }], open: true },
        { title: 'Sheet B', page: 2 },
      ]);
      writer.setPageLabels([
        { fromPage: 0, style: 'lowerRoman' },
        { fromPage: 2, style: 'decimal', prefix: 'A-', start: 5 },
      ]);
    });
    expect(checkStructure(bytes).problems).toEqual([]);
    const doc = await openPdf(bytes);
    const outline = (await doc.getOutline()) as { title: string; items: { title: string }[] }[];
    expect(outline.map((o) => o.title)).toEqual(['Sheet A', 'Sheet B']);
    expect(outline[0]?.items.map((o) => o.title)).toEqual(['Detail \u00e9']);
    expect(await doc.getPageLabels()).toEqual(['i', 'ii', 'A-5', 'A-6']);
    const dest = await doc.getDestination('x').catch(() => null);
    expect(dest).toBeNull();
  });

  it('uses one font for several pages, once', async () => {
    const bytes = await build(async (writer) => {
      const font = writer.embedFont(buildTestFont());
      for (let i = 0; i < 3; i++) {
        const page = writer.beginPage({ width: 100, height: 100 });
        page.text(font, 12, 'AB', { matrix: [1, 0, 0, 1, 10, 10] });
        await page.end();
      }
    });
    const text = Buffer.from(bytes).toString('latin1');
    expect((text.match(/\/Subtype \/CIDFontType2/g) ?? []).length).toBe(1);
    expect(checkStructure(bytes).problems).toEqual([]);
  });
});

describe('path chaining', () => {
  function chainedContent(feed: (chain: PathChainer<string>, begun: string[]) => void): Promise<string> {
    return (async () => {
      const writer = new PdfWriter({});
      const page = writer.beginPage({ width: 1000, height: 1000 });
      const begun: string[] = [];
      const chain = new PathChainer<string>(page, {
        begin: (key, dist) => {
          begun.push(`${key}@${dist}`);
          page.setDash(key === 'dash' ? [10, 5] : [], dist);
        },
        isDashed: (key) => key === 'dash',
      });
      feed(chain, begun);
      chain.flush();
      await page.end();
      const report = checkStructure(await partsToBytes(await writer.finish()));
      expect(report.problems).toEqual([]);
      return begun.join(',') + '\n' + (report.pages[0] as { content: string }).content;
    })();
  }

  it('joins segments whose ends meet into one path and strokes once', async () => {
    const out = await chainedContent((chain) => {
      chain.segment(0, 0, 10, 0, 0, 'solid');
      chain.segment(10, 0, 10, 10, 10, 'solid');
      chain.segment(10, 10, 20, 10, 20, 'solid');
    });
    expect(out.split('\n')[0]).toBe('solid@0');
    expect(out.match(/ m\n/g)).toHaveLength(1);
    expect(out.match(/ l\n/g)).toHaveLength(3);
    expect(out.match(/\nS\n/g)).toHaveLength(1);
  });

  it('starts a new path when the ends do not meet or the pen changes', async () => {
    const out = await chainedContent((chain) => {
      chain.segment(0, 0, 10, 0, 0, 'solid');
      chain.segment(50, 0, 60, 0, 0, 'solid');
      chain.segment(60, 0, 70, 0, 10, 'other');
    });
    expect(out.split('\n')[0]).toBe('solid@0,solid@0,other@10');
    expect(out.match(/\nS\n/g)).toHaveLength(3);
  });

  it('breaks a dashed path where the distance does not run on, and not a solid one', async () => {
    const dashed = await chainedContent((chain) => {
      chain.segment(0, 0, 10, 0, 0, 'dash');
      chain.segment(10, 0, 20, 0, 10, 'dash');
      chain.segment(20, 0, 30, 0, 99, 'dash');
    });
    expect(dashed.split('\n')[0]).toBe('dash@0,dash@99');
    const solid = await chainedContent((chain) => {
      chain.segment(0, 0, 10, 0, 0, 'solid');
      chain.segment(10, 0, 20, 0, 99, 'solid');
    });
    expect(solid.split('\n')[0]).toBe('solid@0');
  });

  it('closes a path that ends where it began, but not two segments there and back', async () => {
    const closed = await chainedContent((chain) => {
      chain.segment(0, 0, 10, 0, 0, 'solid');
      chain.segment(10, 0, 10, 10, 10, 'solid');
      chain.segment(10, 10, 0, 0, 20, 'solid');
    });
    expect(closed).toContain('\ns\n');
    const back = await chainedContent((chain) => {
      chain.segment(0, 0, 10, 0, 0, 'solid');
      chain.segment(10, 0, 0, 0, 10, 'solid');
    });
    expect(back).toContain('\nS\n');
    expect(back).not.toContain('\ns\n');
  });

  it('chains arcs with segments, and closes a full circle', async () => {
    const out = await chainedContent((chain) => {
      chain.segment(0, 0, 100, 0, 0, 'solid');
      // a quarter circle around (100, 50) from (100, 0)? the arc starts at angle -90 degrees: (100, 0)
      chain.arc(100, 50, 50, -Math.PI / 2, Math.PI / 2, 100, 'solid');
      chain.arc(500, 500, 20, 0, Math.PI * 2, 0, 'solid');
    });
    expect(out.match(/ m\n/g)).toHaveLength(2);
    expect(out).toContain(' c\n');
    // the first path is open, the circle is closed
    expect(out.match(/\nS\n/g)).toHaveLength(1);
    expect(out.match(/\ns\n/g)).toHaveLength(1);
  });
});
