// Opens a PDF with pdf.js (Stage 4 PRD D26, M9): pages with their size and rotation, the file's layers, tiles of a page, its lines and
// its class. Meant for a worker: it uses OffscreenCanvas, and pdf.js starts a module worker of its own from `assets.workerUrl`.
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api';
import { classifyOperatorList, type ClassifyOptions, type PageClass } from './classify';
import { buildLineIndex, type LineIndex } from './line-index';
import { extractLines, type LineOptions, type PdfLineSet } from './lines';
import type { PageRotation, PdfPageInfo } from './page-geometry';
import { load, type PdfAssets, type PdfjsModule } from './pdfjs-loader';
import {
  createTileService,
  type TileBackground,
  type TileJob,
  type TilePainter,
  type TileService,
  type TileServiceOptions,
  type TileTask,
} from './tiles';

export type PdfSource = Uint8Array | ArrayBuffer | Blob;

export interface OpenPdfOptions {
  readonly assets: PdfAssets;
  readonly password?: string;
  /** pdf.js, when the caller loaded it already (`load()`); other builds, such as the legacy one, can be given here. */
  readonly pdfjs?: PdfjsModule;
  /** Makes pdf.js's worker. Default: a module `Worker` of `assets.workerUrl`, or pdf.js's own fallback where there is no `Worker`. */
  readonly createWorker?: (url: string) => Worker;
}

export class PdfPasswordError extends Error {
  public constructor(public readonly reason: 'needed' | 'wrong') {
    super(reason === 'needed' ? 'The PDF needs a password.' : 'The password is wrong.');
    this.name = 'PdfPasswordError';
  }
}

export interface PdfLayer {
  readonly id: string;
  readonly name: string;
  /** Whether the file shows it by default. */
  readonly visibleByDefault: boolean;
}

export interface PdfPage {
  readonly info: PdfPageInfo;
  /** A scan (one picture) or a drawn page. See classify.ts about what pdf.js does meanwhile. */
  classify(options?: ClassifyOptions): Promise<PageClass>;
  /** The lines for snapping, with the layers as they are set now. */
  lines(options?: LineOptions): Promise<PdfLineSet>;
  buildLineIndex(set: PdfLineSet): LineIndex;
  /** Tiles of the page. One service per page; its cache follows the layer states of the file. */
  tiles(options?: Partial<Omit<TileServiceOptions, 'pageWidth' | 'pageHeight'>>): TileService;
  /** Frees what pdf.js keeps for the page. */
  release(): void;
}

export interface PdfFile {
  readonly pageCount: number;
  readonly layers: readonly PdfLayer[];
  openPage(index: number): Promise<PdfPage>;
  /** Switches a layer for what this file draws and returns from now on; the tile services' keys follow. */
  setLayerVisible(id: string, visible: boolean): void;
  isLayerVisible(id: string): boolean;
  destroy(): Promise<void>;
}

/** The canvases of pdf.js without a DOM. */
class OffscreenFactory {
  public create(width: number, height: number): { canvas: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D | null } {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  }

  /** pdf.js asks for this one; the tile painter has made its own context (with alpha) on the canvas first, and that one is returned. */
  public getNoAlphaContext(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D | null {
    return canvas.getContext('2d');
  }

  public reset(target: { canvas: OffscreenCanvas }, width: number, height: number): void {
    target.canvas.width = width;
    target.canvas.height = height;
  }

  public destroy(target: { canvas: OffscreenCanvas | null; context: unknown }): void {
    if (target.canvas) {
      target.canvas.width = 0;
      target.canvas.height = 0;
    }
    target.canvas = null;
    target.context = null;
  }
}

const isRotation = (value: number): value is PageRotation => value === 0 || value === 90 || value === 180 || value === 270;

export async function openPdf(source: PdfSource, options: OpenPdfOptions): Promise<PdfFile> {
  const pdfjs = options.pdfjs ?? (await load());
  const { assets } = options;
  const data = source instanceof Blob ? new Uint8Array(await source.arrayBuffer()) : source instanceof ArrayBuffer ? new Uint8Array(source) : source.slice();

  const hasWorker = typeof Worker !== 'undefined';
  const params: DocumentInitParameters = {
    data,
    password: options.password,
    cMapUrl: assets.cMapUrl,
    cMapPacked: true,
    standardFontDataUrl: assets.standardFontDataUrl,
    wasmUrl: assets.wasmUrl,
    iccUrl: assets.iccUrl,
    useWorkerFetch: hasWorker,
    verbosity: 0,
  };
  if (hasWorker) {
    const make = options.createWorker ?? ((url: string) => new Worker(url, { type: 'module' }));
    params.worker = new pdfjs.PDFWorker({ port: make(assets.workerUrl) as unknown as null });
  } else {
    pdfjs.GlobalWorkerOptions.workerSrc = assets.workerUrl;
  }
  if (typeof OffscreenCanvas !== 'undefined' && typeof document === 'undefined') {
    params.CanvasFactory = OffscreenFactory as unknown as typeof params.CanvasFactory;
    params.isOffscreenCanvasSupported = true;
  }

  let loadingTask;
  let document_;
  try {
    loadingTask = pdfjs.getDocument(params);
    document_ = await loadingTask.promise;
  } catch (error) {
    const named = error as { name?: string; code?: number };
    if (named.name === 'PasswordException') throw new PdfPasswordError(named.code === 2 ? 'wrong' : 'needed');
    throw error;
  }

  type Config = Awaited<ReturnType<typeof document_.getOptionalContentConfig>>;
  const baseConfig = await document_.getOptionalContentConfig();
  const layers: PdfLayer[] = [];
  for (const [id, group] of baseConfig) {
    layers.push({ id, name: group.name ?? id, visibleByDefault: baseConfig.isVisible({ type: 'OCG', id }) });
  }
  const overrides = new Map<string, boolean>();
  const layerKey = (): string =>
    [...overrides]
      .filter(([id, visible]) => layers.find((l) => l.id === id)?.visibleByDefault !== visible)
      .map(([id, visible]) => `${id}:${visible ? 1 : 0}`)
      .sort()
      .join(',');
  const services = new Set<TileService>();
  let configs = new Map<string, Promise<Config>>();
  const configFor = (key: string = layerKey()): Promise<Config> => {
    let promise = configs.get(key);
    if (!promise) {
      promise = document_.getOptionalContentConfig().then((config) => {
        for (const part of key.split(',')) {
          const at = part.lastIndexOf(':');
          if (at > 0) config.setVisibility(part.slice(0, at), part.slice(at + 1) === '1');
        }
        return config;
      });
      configs.set(key, promise);
    }
    return promise;
  };

  const file: PdfFile = {
    pageCount: document_.numPages,
    layers,
    async openPage(index) {
      const page = await document_.getPage(index + 1);
      const view = page.view;
      const rotation = isRotation(((page.rotate % 360) + 360) % 360) ? ((((page.rotate % 360) + 360) % 360) as PageRotation) : 0;
      const viewport = page.getViewport({ scale: 1 });
      const info: PdfPageInfo = {
        index,
        box: [view[0], view[1], view[2], view[3]],
        rotation,
        width: viewport.width,
        height: viewport.height,
        userUnit: page.userUnit ?? 1,
      };
      let operatorList: ReturnType<typeof page.getOperatorList> | null = null;
      const list = () => (operatorList ??= page.getOperatorList());

      const painter: TilePainter = {
        paint(job: TileJob): TileTask {
          const canvas = new OffscreenCanvas(job.width, job.height);
          const context = canvas.getContext('2d');
          if (!context) return { result: Promise.resolve(null), cancel: () => undefined };
          const background: TileBackground = job.background;
          const viewportOfTile = page.getViewport({ scale: job.scale, offsetX: -job.pixelX, offsetY: -job.pixelY });
          let render: ReturnType<typeof page.render> | null = null;
          let cancelled = false;
          const result = configFor(job.layerKey).then(async (config) => {
            if (cancelled) return null;
            render = page.render({
              canvasContext: context as unknown as CanvasRenderingContext2D,
              canvas: canvas as unknown as HTMLCanvasElement,
              viewport: viewportOfTile,
              background: background === 'paper' ? '#ffffff' : 'rgba(0,0,0,0)',
              optionalContentConfigPromise: Promise.resolve(config),
            });
            try {
              await render.promise;
            } catch (error) {
              if ((error as { name?: string }).name === 'RenderingCancelledException') return null;
              throw error;
            }
            return canvas.transferToImageBitmap();
          });
          return {
            result,
            cancel: () => {
              cancelled = true;
              render?.cancel();
            },
          };
        },
      };

      return {
        info,
        async classify(opts) {
          return classifyOperatorList(await list(), pdfjs.OPS, info, opts);
        },
        async lines(opts) {
          const config = await configFor();
          return extractLines(
            await list(),
            { ops: pdfjs.OPS, box: info.box, isVisible: (properties) => config.isVisible(properties as Parameters<Config['isVisible']>[0]) },
            opts,
          );
        },
        buildLineIndex: (set) => buildLineIndex(set.lines),
        tiles(opts) {
          const service = createTileService(painter, { pageWidth: info.width, pageHeight: info.height, ...opts });
          service.setLayerKey(layerKey());
          services.add(service);
          return service;
        },
        release() {
          operatorList = null;
          page.cleanup();
        },
      };
    },
    setLayerVisible(id, visible) {
      overrides.set(id, visible);
      const key = layerKey();
      for (const service of services) service.setLayerKey(key);
    },
    isLayerVisible(id) {
      return overrides.get(id) ?? layers.find((l) => l.id === id)?.visibleByDefault ?? true;
    },
    async destroy() {
      for (const service of services) service.dispose();
      services.clear();
      configs = new Map();
      await loadingTask.destroy();
    },
  };
  return file;
}
