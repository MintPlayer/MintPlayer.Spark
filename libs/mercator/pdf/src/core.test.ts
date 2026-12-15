import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { arcToBeziers, type DeflateFactory, PdfWriter, partsToBytes } from './index';
import { arcPieceError } from './geometry';
import { makeNumberFormatter, pdfDate, pdfName, pdfText } from './format';
import { checkStructure } from './testing/structure';
import { openPdf } from './testing/pdfjs';

describe('number formatting', () => {
  it('writes the shortest number for the precision', () => {
    const two = makeNumberFormatter(2);
    expect(two(1)).toBe('1');
    expect(two(1.5)).toBe('1.5');
    expect(two(1.005)).toBe('1');
    expect(two(1.234)).toBe('1.23');
    expect(two(-0.001)).toBe('0');
    expect(two(-0)).toBe('0');
    expect(two(0.1 + 0.2)).toBe('0.3');
    expect(two(123456789.123)).toBe('123456789.12');
    expect(makeNumberFormatter(0)(2.5)).toBe('3');
    expect(makeNumberFormatter(4)(0.00004)).toBe('0');
  });

  it('refuses numbers a PDF cannot hold', () => {
    const two = makeNumberFormatter(2);
    expect(() => two(Number.NaN)).toThrow(/finite/);
    expect(() => two(Number.POSITIVE_INFINITY)).toThrow(/finite/);
    expect(() => two(1e22)).toThrow(/too large/);
  });

  it('escapes strings and names', () => {
    expect(pdfText('a(b)\\c')).toBe('(a\\(b\\)\\\\c)');
    expect(pdfText('\u00e9')).toBe('<FEFF00E9>');
    expect(pdfName('A B/#')).toBe('/A#20B#2F#23');
    expect(pdfDate(new Date(Date.UTC(2026, 11, 4, 3, 2, 1)))).toBe('D:20261204030201Z');
  });
});

describe('arcs', () => {
  const sample = (curves: number[], startX: number, startY: number, t: number, index: number): [number, number] => {
    const x0 = index === 0 ? startX : (curves[index * 6 - 2] as number);
    const y0 = index === 0 ? startY : (curves[index * 6 - 1] as number);
    const [x1, y1, x2, y2, x3, y3] = curves.slice(index * 6, index * 6 + 6) as [number, number, number, number, number, number];
    const u = 1 - t;
    return [u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3];
  };

  it('keeps every curve within the tolerance of the circle, and ends where the arc ends', () => {
    for (const [radius, tolerance] of [
      [1, 0.01],
      [50, 0.05],
      [1000, 0.01],
      [5000, 0.001],
    ] as const) {
      const arc = arcToBeziers(10, -20, radius, radius, 0, 0.3, 2.9, tolerance);
      expect(arc.startX).toBeCloseTo(10 + radius * Math.cos(0.3), 6);
      expect(arc.endX).toBeCloseTo(10 + radius * Math.cos(3.2), 6);
      expect(arc.endY).toBeCloseTo(-20 + radius * Math.sin(3.2), 6);
      let worst = 0;
      for (let i = 0; i < arc.curves.length / 6; i++) {
        for (let k = 0; k <= 20; k++) {
          const [x, y] = sample(arc.curves, arc.startX, arc.startY, k / 20, i);
          worst = Math.max(worst, Math.abs(Math.hypot(x - 10, y + 20) - radius));
        }
      }
      expect(worst).toBeLessThanOrEqual(tolerance * 1.1);
    }
  });

  it('uses the fewest curves: a quarter circle is one, and a finer tolerance adds some', () => {
    expect(arcToBeziers(0, 0, 1, 1, 0, 0, Math.PI / 2, 0.01).curves).toHaveLength(6);
    expect(arcToBeziers(0, 0, 1, 1, 0, 0, Math.PI * 2, 0.01).curves).toHaveLength(24);
    expect(arcToBeziers(0, 0, 1000, 1000, 0, 0, Math.PI / 2, 0.01).curves.length).toBeGreaterThan(6);
    expect(arcPieceError(Math.PI / 2)).toBeLessThan(3e-4);
  });

  it('runs clockwise for a negative sweep and handles a rotated ellipse', () => {
    const arc = arcToBeziers(0, 0, 10, 10, 0, 0, -Math.PI / 2, 0.01);
    expect(arc.endX).toBeCloseTo(0, 6);
    expect(arc.endY).toBeCloseTo(-10, 6);
    const ellipse = arcToBeziers(0, 0, 20, 10, Math.PI / 2, 0, Math.PI / 2, 0.01);
    expect(ellipse.startX).toBeCloseTo(0, 6);
    expect(ellipse.startY).toBeCloseTo(20, 6);
    expect(ellipse.endX).toBeCloseTo(-10, 6);
    expect(arcToBeziers(0, 0, 1, 1, 0, 0, 0, 0.01).curves).toHaveLength(0);
  });
});

describe('compression and output', () => {
  it('works with an injected deflate (an environment without CompressionStream)', async () => {
    let runs = 0;
    const factory: DeflateFactory = () => {
      runs++;
      const parts: Uint8Array[] = [];
      return {
        write: (data) => {
          parts.push(data);
        },
        finish: async () => [deflateSync(Buffer.concat(parts))],
      };
    };
    const writer = new PdfWriter({ deflate: factory });
    const page = writer.beginPage({ width: 100, height: 100 });
    page.rect(1, 1, 10, 10);
    page.stroke();
    await page.end();
    const bytes = await partsToBytes(await writer.finish());
    expect(runs).toBeGreaterThanOrEqual(2);
    expect(checkStructure(bytes).problems).toEqual([]);
    expect((await openPdf(bytes)).numPages).toBe(1);
  });

  it('moves the output into Blobs once it is large, so it is not held in the heap', async () => {
    const writer = new PdfWriter({ spillBytes: 2000, contentChunkBytes: 4000 });
    const page = writer.beginPage({ width: 1000, height: 1000 });
    for (let i = 0; i < 5000; i++) {
      page.moveTo(i % 1000, (i * 7) % 1000);
      page.lineTo((i * 3) % 1000, (i * 11) % 1000);
      page.stroke();
      if (i % 500 === 0) {
        await page.tick();
      }
    }
    await page.end();
    const parts = await writer.finish();
    expect(parts.some((part) => part instanceof Blob)).toBe(true);
    const bytes = await partsToBytes(parts);
    const report = checkStructure(bytes);
    expect(report.problems).toEqual([]);
    expect((report.pages[0] as { contentStreams: number }).contentStreams).toBeGreaterThan(3);
  });
});
