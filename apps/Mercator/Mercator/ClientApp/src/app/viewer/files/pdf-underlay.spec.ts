import type { TileService } from '@mintplayer/mercator-underlay';
import { PdfPasswordError, type PdfFile, type PdfPage } from '@mintplayer/mercator-underlay/pdf';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PdfPicturePlacement, TileManifest } from './file-types';
import { forgetPdfPasswords, openPdfUnderlay, placementCoversPage, type PdfUnderlayTarget } from './pdf-underlay';

const placement = (over: Partial<PdfPicturePlacement> = {}): PdfPicturePlacement => ({ pageWidth: 842, pageHeight: 595, rotation: 0, x: 0, y: 0, width: 842, height: 595, ...over });

describe('a scan that covers the page', () => {
  it('is the page when the picture lies over all of it, not turned', () => {
    expect(placementCoversPage(placement())).toBe(true);
    expect(placementCoversPage(placement({ x: 5, width: 835 }))).toBe(true);
  });

  it('is not the page when there is a margin, the picture is turned, or nothing is known', () => {
    expect(placementCoversPage(placement({ x: 100, width: 700 }))).toBe(false);
    expect(placementCoversPage(placement({ rotation: 90 }))).toBe(false);
    expect(placementCoversPage(null)).toBe(false);
  });
});

const target: PdfUnderlayTarget = {
  drawingKey: 'd-1',
  file: { id: 'a'.repeat(32), width: 0, height: 0, bytes: 2_000_000, download: '/api/mercator/drawings/d-1/files/' + 'a'.repeat(32), kind: 'pdf' },
  page: 2,
};
const base = `/api/mercator/drawings/d-1/files/${'a'.repeat(32)}/tiles/2`;

const manifest = (over: Partial<TileManifest>): TileManifest => ({
  state: 'notapicture',
  reason: null,
  page: 2,
  width: 0,
  height: 0,
  tileSize: 512,
  format: 'image/webp',
  levels: [],
  progress: 1,
  rowsRead: 0,
  rows: 0,
  tilesWritten: 0,
  tilesTotal: 0,
  orientation: 1,
  placement: null,
  pages: 4,
  tileUrl: '',
  ...over,
});

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A page of a PDF with the services it makes, as far as the underlay touches them. */
function fakePdf(log: string[]): PdfFile {
  const levels = [{ level: 0, scale: 2, width: 3368, height: 2380, columns: 7, rows: 5 }];
  const tiles = {
    levels,
    source: async () => null,
    retain: () => log.push('retain'),
    setBackground: (b: string) => log.push(`background ${b}`),
    dispose: () => log.push('tiles disposed'),
  } as unknown as TileService;
  const page = {
    info: { index: 1, box: [0, 0, 842, 595], rotation: 0, width: 842, height: 595, userUnit: 1 },
    tiles: () => tiles,
    lines: async () => ({ count: 1, lines: new Float32Array([0, 0, 10, 0]), curveCount: 0, curves: new Float32Array(0), stats: {} }),
    buildLineIndex: () => ({ near: () => [{ id: 0, distance: 1, x: 1, y: 0 }] }),
    release: () => log.push('page released'),
  } as unknown as PdfPage;
  const layers = [
    { id: '1', name: 'Roads', visibleByDefault: true },
    { id: '2', name: 'Contours', visibleByDefault: true },
  ];
  const off = new Set<string>();
  return {
    pageCount: 4,
    layers,
    openPage: async () => page,
    setLayerVisible: (id: string, visible: boolean) => void (visible ? off.delete(id) : off.add(id)),
    isLayerVisible: (id: string) => !off.has(id),
    destroy: async () => void log.push('pdf destroyed'),
  } as unknown as PdfFile;
}

afterEach(() => {
  forgetPdfPasswords();
});

describe('a page drawn by pdf.js', () => {
  const fetcher = (state: TileManifest): typeof fetch =>
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === base) return json(state);
      if (url === target.file.download) return new Response(new Uint8Array(10), { status: 200 });
      return new Response(null, { status: 404 });
    }) as typeof fetch;

  it('opens when the server says the page is not one picture, and gives its layers and lines', async () => {
    const log: string[] = [];
    const underlay = await openPdfUnderlay(target, new AbortController().signal, { fetcher: fetcher(manifest({})), open: async () => fakePdf(log) });
    expect(underlay?.kind).toBe('drawn');
    expect(underlay).toMatchObject({ pageCount: 4, pageWidth: 842, pageHeight: 595, pixelWidth: 3368, pixelHeight: 2380 });
    expect(underlay?.layers.map((l) => l.name)).toEqual(['Roads', 'Contours']);

    underlay!.setLayersOff(['contours']);
    expect(underlay!.layersOff()).toEqual(['Contours']);
    underlay!.setLayersOff([]);
    expect(underlay!.layersOff()).toEqual([]);

    const lines = await underlay!.pageLines();
    expect([...lines.lines]).toEqual([0, 0, 10, 0]);
    expect(lines.near(0, 0, 5)).toHaveLength(1);
    // Built once while the layers stay as they are.
    expect(await underlay!.pageLines()).toBe(lines);

    underlay!.dispose();
    expect(log).toEqual(['tiles disposed', 'page released', 'pdf destroyed']);
  });

  it('asks for the password once, again only when it was wrong, and keeps the right one for the session', async () => {
    const asked: string[] = [];
    const attempts: (string | undefined)[] = [];
    const open = vi.fn(async (_blob: unknown, options: { password?: string }) => {
      attempts.push(options.password);
      if (options.password === undefined) throw new PdfPasswordError('needed');
      if (options.password !== 'right') throw new PdfPasswordError('wrong');
      return fakePdf([]);
    });
    const answers = ['nope', 'right'];
    const askPassword = async (reason: 'needed' | 'wrong'): Promise<string | null> => {
      asked.push(reason);
      return answers.shift() ?? null;
    };
    const first = await openPdfUnderlay(target, new AbortController().signal, { fetcher: fetcher(manifest({})), open: open as never, askPassword });
    expect(first).not.toBeNull();
    expect(asked).toEqual(['needed', 'wrong']);
    // Opened again in the same session: the password is not asked again.
    attempts.length = 0;
    asked.length = 0;
    const second = await openPdfUnderlay(target, new AbortController().signal, { fetcher: fetcher(manifest({})), open: open as never, askPassword });
    expect(second).not.toBeNull();
    expect(attempts).toEqual(['right']);
    expect(asked).toEqual([]);
  });

  it('gives up without a password', async () => {
    const open = async (): Promise<PdfFile> => {
      throw new PdfPasswordError('needed');
    };
    expect(await openPdfUnderlay(target, new AbortController().signal, { fetcher: fetcher(manifest({})), open, askPassword: async () => null })).toBeNull();
  });
});

describe('a scanned page', () => {
  it('goes through the server\'s tiles and never opens the PDF', async () => {
    const covered = manifest({
      state: 'ready',
      width: 9000,
      height: 6400,
      levels: [{ level: 0, scale: 1, width: 9000, height: 6400, columns: 18, rows: 13 }],
      placement: placement(),
    });
    const open = vi.fn();
    const fetcher = (async (input: RequestInfo | URL) => {
      if (String(input) === base) return json(covered);
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    const underlay = await openPdfUnderlay(target, new AbortController().signal, { fetcher, open: open as never });
    expect(underlay?.kind).toBe('scan');
    expect(underlay).toMatchObject({ pageCount: 4, pageWidth: 842, pageHeight: 595, pixelWidth: 9000, pixelHeight: 6400 });
    expect(underlay?.placement).toEqual(placement());
    expect(await underlay!.pageLines()).toMatchObject({ near: expect.any(Function) });
    expect(open).not.toHaveBeenCalled();
  });
});
