import type { TileBackground, TileService } from '@mintplayer/mercator-underlay';
import { openPdf, PdfPasswordError, type PdfFile, type PdfLayer, type PdfPage } from '@mintplayer/mercator-underlay/pdf';
import type { DrawingFileInfo, PdfPicturePlacement } from './file-types';
import { PDF_ASSETS } from './pdf-assets';
import { openServerPicture, probeTileState, type PictureOptions, type PictureTiles, type TileFn } from './tile-sources';

// A page of a PDF as an underlay (annotation PRD D26, F6, M9), for a worker: its tiles in the one shape of every picture, its layers, its
// lines for snapping. A page that is one large picture (a scan) is shown through the server's tiles like an image, because pdf.js takes
// gigabytes for it (S6); any other page is drawn by pdf.js in a worker of its own, loaded only now.

/** The lines of a page and the search over them, as `underlaySnaps` in libs/mercator/snap reads them. */
export interface PageLines {
  readonly lines: Float32Array;
  near(x: number, y: number, radius: number, limit?: number): readonly { readonly id: number; readonly distance: number; readonly x: number; readonly y: number }[];
}

export interface PdfUnderlayTarget {
  readonly drawingKey: string;
  readonly file: Pick<DrawingFileInfo, 'id' | 'width' | 'height' | 'bytes' | 'download' | 'kind'>;
  /** 1-based, as AutoCAD names the page. */
  readonly page: number;
}

export interface PdfUnderlayOptions extends PictureOptions {
  /** Asked when the file needs a password, and again while it is wrong. Resolves with null when the user gives up. A right one is kept for the session. */
  askPassword?: (reason: 'needed' | 'wrong') => Promise<string | null>;
  background?: TileBackground;
  /** Test hook. */
  open?: typeof openPdf;
}

export interface PdfUnderlay {
  readonly kind: 'scan' | 'drawn';
  readonly pageCount: number;
  /** The page's size in page units (1/72 inch times the user unit), as it is shown. */
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly userUnit: number;
  /** The pixels of level 0: what the renderer's placement of the page is given as its width and height. */
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly source: TileFn;
  /** For a scan: where its picture lies on the page. */
  readonly placement: PdfPicturePlacement | null;
  readonly layers: readonly PdfLayer[];
  /** The tiles on the screen; the others waiting are cancelled (drawn pages only). */
  retain(visible: Iterable<readonly [level: number, x: number, y: number]>): void;
  /** A page on a white paper, or with nothing behind it (the plan is shown over the drawing's own background). */
  setBackground(background: TileBackground): void;
  setLayerVisible(id: string, visible: boolean): void;
  /** The names of the layers that are off now. */
  layersOff(): string[];
  /** Switches the layers named here off and all others on (what `PDFLAYERS` stores in the underlay). */
  setLayersOff(names: readonly string[]): void;
  /** The page's lines with their index, built on first use. */
  pageLines(): Promise<PageLines>;
  dispose(): void;
}

const passwords = new Map<string, string>();

/** A scan's picture covers the page, turned as the page is: the server's tiles then are the page's tiles. */
export function placementCoversPage(p: PdfPicturePlacement | null, tolerance = 0.02): boolean {
  if (p === null || p.rotation % 360 !== 0 || !(p.pageWidth > 0) || !(p.pageHeight > 0)) return false;
  return (
    Math.abs(p.x) <= tolerance * p.pageWidth &&
    Math.abs(p.y) <= tolerance * p.pageHeight &&
    Math.abs(p.width - p.pageWidth) <= tolerance * p.pageWidth &&
    Math.abs(p.height - p.pageHeight) <= tolerance * p.pageHeight
  );
}

const NO_LINES: PageLines = { lines: new Float32Array(0), near: () => [] };

/** Opens a page. Resolves with null when the file cannot be read, or the user gave up the password. */
export async function openPdfUnderlay(target: PdfUnderlayTarget, signal: AbortSignal, options: PdfUnderlayOptions = {}): Promise<PdfUnderlay | null> {
  // The server decides what the page is. A scan that covers the page goes through its tiles; no byte of the PDF is read here.
  const state = await probeTileState({ drawingKey: target.drawingKey, file: target.file, page: target.page }, signal, options);
  if (signal.aborted) return null;
  if (state !== null && state.state !== 'notapicture' && state.placement !== null && placementCoversPage(state.placement) && state.state !== 'unsupported') {
    const picture = await openServerPicture({ drawingKey: target.drawingKey, file: target.file, page: target.page }, signal, options);
    if (picture !== null) return scanUnderlay(picture, state.placement, state.pages ?? 1);
  }
  return await drawnUnderlay(target, signal, options);
}

function scanUnderlay(picture: PictureTiles, placement: PdfPicturePlacement, pages: number): PdfUnderlay {
  return {
    kind: 'scan',
    pageCount: pages,
    pageWidth: placement.pageWidth,
    pageHeight: placement.pageHeight,
    userUnit: 1,
    pixelWidth: picture.width,
    pixelHeight: picture.height,
    source: picture.source,
    placement,
    layers: [],
    retain: () => undefined,
    setBackground: () => undefined,
    setLayerVisible: () => undefined,
    layersOff: () => [],
    setLayersOff: () => undefined,
    pageLines: async () => NO_LINES,
    dispose: () => picture.dispose(),
  };
}

async function drawnUnderlay(target: PdfUnderlayTarget, signal: AbortSignal, options: PdfUnderlayOptions): Promise<PdfUnderlay | null> {
  const fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
  const open = options.open ?? openPdf;
  const response = await fetcher(target.file.download, { credentials: 'same-origin', signal });
  if (!response.ok) return null;
  const blob = await response.blob();

  const passwordKey = `${target.drawingKey}/${target.file.id}`;
  let password = passwords.get(passwordKey);
  let file: PdfFile | null = null;
  while (file === null) {
    try {
      file = await open(blob, { assets: PDF_ASSETS, password });
    } catch (error) {
      if (!(error instanceof PdfPasswordError)) throw error;
      const given = options.askPassword ? await options.askPassword(error.reason) : null;
      if (given === null || signal.aborted) return null;
      password = given;
    }
  }
  if (password !== undefined) passwords.set(passwordKey, password);

  const opened = file;
  const page: PdfPage = await opened.openPage(Math.max(0, target.page - 1));
  const tiles: TileService = page.tiles({ background: options.background ?? 'paper' });
  let lines: Promise<PageLines> | null = null;
  const base: PdfUnderlay = {
    kind: 'drawn',
    pageCount: opened.pageCount,
    pageWidth: page.info.width,
    pageHeight: page.info.height,
    userUnit: page.info.userUnit,
    pixelWidth: tiles.levels[0].width,
    pixelHeight: tiles.levels[0].height,
    source: tiles.source,
    placement: null,
    layers: opened.layers,
    retain: (visible) => tiles.retain(visible),
    setBackground: (background) => tiles.setBackground(background),
    setLayerVisible: (id, visible) => opened.setLayerVisible(id, visible),
    layersOff: () => opened.layers.filter((l) => !opened.isLayerVisible(l.id)).map((l) => l.name),
    setLayersOff: (names) => {
      const off = new Set(names.map((n) => n.toLowerCase()));
      for (const layer of opened.layers) opened.setLayerVisible(layer.id, !off.has(layer.name.toLowerCase()));
      // The lines follow the layers.
      lines = null;
    },
    pageLines: () =>
      (lines ??= page.lines().then((set) => {
        const index = page.buildLineIndex(set);
        return { lines: set.lines, near: (x, y, radius, limit) => index.near(x, y, radius, limit) };
      })),
    dispose: () => {
      tiles.dispose();
      page.release();
      void opened.destroy();
    },
  };
  return base;
}

/** Forgets the passwords kept for the session. */
export function forgetPdfPasswords(): void {
  passwords.clear();
}
