import { LOCAL_CUT_PIXELS, filesUrl, type DrawingFileInfo, type TileManifest, type TileState } from './file-types';

// The tile sources of pictures (annotation PRD D17, D25, D27): the one shape the renderer wants,
// `(level, x, y) => Promise<ImageBitmap | null>` (`routeTiles` in libs/mercator/render), level 0 the picture itself, tiles of 512 pixels, the
// upper left corner the origin. Up to about 10 megapixels the browser cuts the picture itself; above that the server's tiles are used.
//
// WORKER SAFE: nothing here touches the DOM or Angular. It uses `fetch` (a GET needs no antiforgery header), `createImageBitmap` and
// `OffscreenCanvas`. A picture the browser cannot decode (a compressed TIFF) is decoded on the page (`decodeTiffToBitmap`) and handed in.
//
// A renderer remembers a tile that gave `null` until it forgets it, so a tile that is only not ready (the server is cutting the scan)
// is waited for here and never answered with `null`.

export const TILE_PX = 512;

/** What the renderer asks for. */
export type TileFn = (level: number, x: number, y: number) => Promise<ImageBitmap | null>;

/** A message for the user about how a picture is shown; the page turns each into a sentence (`app.pictureNote_<kind>`). */
export type PictureNote =
  /** The server is cutting the scan; `progress` is 0 to 1. */
  | { readonly kind: 'making'; readonly progress: number }
  /** The tiles are there. */
  | { readonly kind: 'ready' }
  /** Shown at a reduced size: no tiles could be made (`reason`), or the browser decoded it smaller. */
  | { readonly kind: 'reduced'; readonly reason: 'disk' | 'unsupported' | 'toolarge' | 'failed' | 'nospace' | 'notapicture' }
  /** Not shown at all. */
  | { readonly kind: 'unavailable'; readonly reason: 'toolarge' | 'undecodable' | 'failed' };

export interface PictureTiles {
  /** The tile source for the renderer. */
  readonly source: TileFn;
  /** The picture as it is shown (EXIF orientation applied), in the pixels of level 0. */
  readonly width: number;
  readonly height: number;
  /** Shown at a reduced size, whatever its level 0 says. */
  readonly reduced: boolean;
  /** Gives back the memory: closes every bitmap this holds and stops waiting for tiles. */
  dispose(): void;
}

export interface PictureOptions {
  /** Called when something should be said to the user. */
  onNote?: (note: PictureNote) => void;
  /** Called when the source began to answer another way (the server's tiles could not be made, so a reduced copy is shown): the renderer forgets the tiles it asked for. */
  onSwitch?: () => void;
  fetcher?: typeof fetch;
  /** Test hooks. */
  decode?: (blob: Blob, resize?: { width: number; height: number }) => Promise<ImageBitmap>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Cutting in the browser
// ---------------------------------------------------------------------------------------------------------------------------------

/** The levels of a picture: how many halvings until one tile holds it (the renderer's `levelCount`). */
export function levelCountOf(width: number, height: number): number {
  let levels = 1;
  while (Math.max(width, height) / 2 ** (levels - 1) > TILE_PX) levels++;
  return levels;
}

/**
 * A picture the browser holds whole as a bitmap (`createImageBitmap` of the file, EXIF orientation applied), cut into tiles and levels on
 * demand. A level is the one before it made smaller, the first time it is asked for; a tile is a cut-out of its level.
 *
 * `fullWidth` and `fullHeight` say what size the picture has to the renderer when `bitmap` is a reduced copy of it: a tile of 512 pixels
 * of the picture is then a smaller cut-out of the bitmap, which the renderer draws over the same place.
 */
export function createBitmapPicture(bitmap: ImageBitmap, fullWidth = bitmap.width, fullHeight = bitmap.height, reduced = false): PictureTiles {
  const factor = bitmap.width / fullWidth;
  const levels = new Map<number, Promise<ImageBitmap>>([[0, Promise.resolve(bitmap)]]);
  const own: ImageBitmap[] = [bitmap];
  let disposed = false;

  const level = (n: number): Promise<ImageBitmap> => {
    let found = levels.get(n);
    if (found === undefined) {
      found = level(n - 1).then(async (previous) => {
        const made = await createImageBitmap(previous, {
          resizeWidth: Math.max(1, Math.round(previous.width / 2)),
          resizeHeight: Math.max(1, Math.round(previous.height / 2)),
          resizeQuality: 'high',
        });
        if (disposed) made.close();
        else own.push(made);
        return made;
      });
      levels.set(n, found);
    }
    return found;
  };

  const source: TileFn = async (n, x, y) => {
    if (disposed || n < 0 || x < 0 || y < 0) return null;
    const image = await level(n);
    if (disposed) return null;
    const span = TILE_PX * factor;
    const sx = Math.round(x * span);
    const sy = Math.round(y * span);
    const width = Math.min(Math.round((x + 1) * span), image.width) - sx;
    const height = Math.min(Math.round((y + 1) * span), image.height) - sy;
    if (width <= 0 || height <= 0) return null;
    return await createImageBitmap(image, sx, sy, width, height);
  };

  return {
    source,
    width: fullWidth,
    height: fullHeight,
    reduced,
    dispose() {
      disposed = true;
      for (const held of own.splice(0)) held.close();
      levels.clear();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// EXIF orientation of the server's tiles
// ---------------------------------------------------------------------------------------------------------------------------------

/** x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Affine = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

/**
 * The matrix that turns a stored picture of `width` x `height` pixels into the picture EXIF orientation 1 to 8 shows (2 is flipped
 * left to right, 3 turned over, 4 flipped top to bottom, 5 transposed, 6 turned a quarter clockwise, 7 transversed, 8 a quarter
 * counter-clockwise). 5 to 8 swap the width and the height.
 */
export function orientationMatrix(orientation: number, width: number, height: number): Affine {
  switch (orientation) {
    case 2:
      return [-1, 0, 0, 1, width, 0];
    case 3:
      return [-1, 0, 0, -1, width, height];
    case 4:
      return [1, 0, 0, -1, 0, height];
    case 5:
      return [0, 1, 1, 0, 0, 0];
    case 6:
      return [0, 1, -1, 0, height, 0];
    case 7:
      return [0, -1, -1, 0, height, width];
    case 8:
      return [0, -1, 1, 0, 0, width];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

/** The picture's size once the orientation is applied. */
export const orientedSize = (orientation: number, width: number, height: number): { width: number; height: number } =>
  orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };

/** The rectangle of the stored picture that a rectangle of the shown picture is made of: both in pixels `[x0, y0, x1, y1]`. */
export function storedRectOf(m: Affine, shown: readonly [number, number, number, number]): [number, number, number, number] {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  const invert = (x: number, y: number): [number, number] => [(d * (x - e) - c * (y - f)) / det, (-b * (x - e) + a * (y - f)) / det];
  const corners = [invert(shown[0], shown[1]), invert(shown[2], shown[1]), invert(shown[0], shown[3]), invert(shown[2], shown[3])];
  return [
    Math.min(...corners.map((p) => p[0])),
    Math.min(...corners.map((p) => p[1])),
    Math.max(...corners.map((p) => p[0])),
    Math.max(...corners.map((p) => p[1])),
  ];
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The server's tiles
// ---------------------------------------------------------------------------------------------------------------------------------

const TERMINAL: readonly TileState[] = ['failed', 'unsupported', 'toolarge', 'notapicture', 'nospace', 'nosuchpage'];

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/** What the server's tiles need to know of a picture. */
export interface ServerPictureTarget {
  readonly drawingKey: string;
  readonly file: Pick<DrawingFileInfo, 'id' | 'width' | 'height' | 'bytes' | 'download' | 'kind'>;
  /** 1 for a picture; a PDF's page, 1-based. */
  readonly page?: number;
}

const retryAfterMs = (response: Response): number => {
  const seconds = Number(response.headers.get('Retry-After'));
  return Math.min(10_000, Math.max(500, Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 2000));
};

/**
 * A large picture through the server's tiles (D27). It reads the manifest, asking for the tiles when nobody did (a GET of a tile starts the
 * job), and waits for the levels to be known. The tile source then waits for each tile the server is still cutting, saying how far it is
 * (`making`). When the server cannot make tiles (a low disk, a kind it does not read), the source shows the whole picture at a reduced
 * size instead and says so (`reduced`); the picture stays at its place, only blurrier.
 *
 * Resolves with null when nothing can be shown (`unavailable` is said then).
 */
export async function openServerPicture(target: ServerPictureTarget, signal: AbortSignal, options: PictureOptions = {}): Promise<PictureTiles | null> {
  const fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
  const decode = options.decode ?? ((blob) => createImageBitmap(blob));
  const sleep = options.sleep ?? defaultSleep;
  const say = options.onNote ?? (() => undefined);
  const page = target.page ?? 1;
  const base = `${filesUrl(target.drawingKey)}/${target.file.id}/tiles/${page}`;

  const readManifest = async (): Promise<TileManifest | null> => {
    const response = await fetcher(base, { credentials: 'same-origin', signal });
    return response.ok ? ((await response.json()) as TileManifest) : null;
  };

  // The stored picture's own state. A GET of the manifest starts nothing, so the first tile of the smallest level is asked for once.
  let manifest = await readManifest();
  if (manifest === null) return null;
  if (manifest.state === 'none') {
    const probe = await fetcher(`${base}/0/0/0`, { credentials: 'same-origin', signal });
    if (probe.status === 503) return await reduced('disk');
    await probe.body?.cancel().catch(() => undefined);
    manifest = (await readManifest()) ?? manifest;
  }

  // The levels and the orientation are written as soon as the server has read the header: wait for them.
  while (!signal.aborted && manifest.levels.length === 0 && !TERMINAL.includes(manifest.state) && manifest.state !== 'small') {
    say({ kind: 'making', progress: manifest.progress });
    await sleep(2000, signal);
    manifest = (await readManifest()) ?? manifest;
  }
  if (signal.aborted) return null;
  if (manifest.state === 'small') return await reduced(null);
  if (TERMINAL.includes(manifest.state)) return await reduced(manifest.state as 'failed' | 'unsupported' | 'toolarge' | 'nospace' | 'notapicture' | 'nosuchpage');

  const orientation = manifest.orientation >= 1 && manifest.orientation <= 8 ? manifest.orientation : 1;
  const stored = { width: manifest.width, height: manifest.height };
  const shown = orientedSize(orientation, stored.width, stored.height);
  const matrix = orientationMatrix(orientation, stored.width, stored.height);
  const levelInfo = new Map(manifest.levels.map((l) => [l.level, l]));
  let fallback: PictureTiles | null = null;
  let switching: Promise<PictureTiles | null> | null = null;

  /** One stored tile; waits while the server is making it. Null: it does not exist, or the server cannot make it. */
  const storedTile = async (level: number, x: number, y: number): Promise<ImageBitmap | null> => {
    for (;;) {
      if (signal.aborted) return null;
      const response = await fetcher(`${base}/${level}/${x}/${y}`, { credentials: 'same-origin', signal });
      if (response.status === 200) return await decode(await response.blob());
      if (response.status === 503) {
        await response.body?.cancel().catch(() => undefined);
        await switchToReduced('disk');
        return null;
      }
      if (response.status !== 202) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      const state = (await response.json()) as TileManifest;
      if (TERMINAL.includes(state.state)) {
        await switchToReduced(state.state as 'failed' | 'unsupported' | 'toolarge' | 'nospace' | 'notapicture' | 'nosuchpage');
        return null;
      }
      say({ kind: 'making', progress: state.progress });
      await sleep(retryAfterMs(response), signal);
    }
  };

  const shownTile: TileFn = async (level, x, y) => {
    if (fallback !== null) return await fallback.source(level, x, y);
    const info = levelInfo.get(level);
    if (info === undefined) return null;
    if (orientation === 1) {
      if (x >= info.columns || y >= info.rows) return null;
      return await storedTile(level, x, y);
    }
    // A turned or flipped picture: the shown tile is made of the stored tiles under it, drawn through the orientation's matrix.
    const level_m = orientationMatrix(orientation, info.width, info.height);
    const levelShown = orientedSize(orientation, info.width, info.height);
    const x0 = x * TILE_PX;
    const y0 = y * TILE_PX;
    const x1 = Math.min(levelShown.width, x0 + TILE_PX);
    const y1 = Math.min(levelShown.height, y0 + TILE_PX);
    if (x1 <= x0 || y1 <= y0) return null;
    const [rx0, ry0, rx1, ry1] = storedRectOf(level_m, [x0, y0, x1, y1]);
    const canvas = new OffscreenCanvas(x1 - x0, y1 - y0);
    const context = canvas.getContext('2d');
    if (context === null) return null;
    const [a, b, c, d, e, f] = level_m;
    context.setTransform(a, b, c, d, e - x0, f - y0);
    const firstColumn = Math.max(0, Math.floor(rx0 / TILE_PX));
    const lastColumn = Math.min(info.columns - 1, Math.floor((rx1 - 1) / TILE_PX));
    const firstRow = Math.max(0, Math.floor(ry0 / TILE_PX));
    const lastRow = Math.min(info.rows - 1, Math.floor((ry1 - 1) / TILE_PX));
    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = firstColumn; column <= lastColumn; column++) {
        const tile = await storedTile(level, column, row);
        if (tile === null) return null;
        context.drawImage(tile, column * TILE_PX, row * TILE_PX);
        tile.close();
      }
    }
    return canvas.transferToImageBitmap();
  };

  async function reduced(reason: 'disk' | 'unsupported' | 'toolarge' | 'failed' | 'nospace' | 'notapicture' | 'nosuchpage' | null): Promise<PictureTiles | null> {
    const picture = await reducedPicture(target, signal, { ...options, fetcher, decode });
    if (picture === null) {
      say({ kind: 'unavailable', reason: target.file.width * target.file.height > REDUCED_MAX_PIXELS ? 'toolarge' : 'undecodable' });
      return null;
    }
    if (reason !== null && reason !== 'nosuchpage') say({ kind: 'reduced', reason });
    return picture;
  }

  async function switchToReduced(reason: 'disk' | 'unsupported' | 'toolarge' | 'failed' | 'nospace' | 'notapicture' | 'nosuchpage'): Promise<void> {
    if (fallback !== null) return;
    switching ??= reduced(reason).then((picture) => {
      fallback = picture;
      if (picture !== null) options.onSwitch?.();
      return picture;
    });
    await switching;
  }

  say(manifest.state === 'ready' ? { kind: 'ready' } : { kind: 'making', progress: manifest.progress });

  const picture: PictureTiles = {
    source: shownTile,
    width: shown.width,
    height: shown.height,
    get reduced() {
      return fallback !== null;
    },
    dispose() {
      fallback?.dispose();
    },
  };
  return picture;
}

/**
 * What the server made of a page: reads the manifest, and when nobody asked yet, asks for the tiles once (a GET of a tile starts the job; no
 * antiforgery header is needed). A PDF page that is not one large picture comes back as `notapicture`: the server decides that itself
 * (annotation PRD, how it is built), because pdf.js starts decoding a whole scan as soon as it reads such a page. Waits while the server is still
 * reading the file; null when the server does not know the file.
 */
export async function probeTileState(target: ServerPictureTarget, signal: AbortSignal, options: PictureOptions = {}): Promise<TileManifest | null> {
  const fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
  const sleep = options.sleep ?? defaultSleep;
  const base = `${filesUrl(target.drawingKey)}/${target.file.id}/tiles/${target.page ?? 1}`;
  const read = async (): Promise<TileManifest | null> => {
    const response = await fetcher(base, { credentials: 'same-origin', signal });
    return response.ok ? ((await response.json()) as TileManifest) : null;
  };
  let manifest = await read();
  if (manifest === null) return null;
  if (manifest.state === 'none') {
    const probe = await fetcher(`${base}/0/0/0`, { credentials: 'same-origin', signal });
    await probe.body?.cancel().catch(() => undefined);
    manifest = (await read()) ?? manifest;
  }
  while (!signal.aborted && (manifest.state === 'none' || manifest.state === 'queued' || (manifest.state === 'running' && manifest.levels.length === 0))) {
    options.onNote?.({ kind: 'making', progress: manifest.progress });
    await sleep(2000, signal);
    manifest = (await read()) ?? manifest;
  }
  return manifest;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The reduced copy
// ---------------------------------------------------------------------------------------------------------------------------------

/** The longest side of the reduced copy: 4,096 pixels is taken as safe for a phone (annotation PRD F6, S5). */
export const REDUCED_LONG_SIDE = 4096;

/** Above this the browser would have to decode too much to make even a reduced copy (S5: 267 megapixels took 1.15 GB). */
export const REDUCED_MAX_PIXELS = 150_000_000;

/**
 * The whole picture at a reduced size, for when the server cannot cut tiles (D27). The stored file is downloaded and the browser makes the
 * smaller bitmap; null when the picture is too large for that or cannot be decoded. The picture keeps the size it has to the renderer.
 */
export async function reducedPicture(target: ServerPictureTarget, signal: AbortSignal, options: PictureOptions = {}): Promise<PictureTiles | null> {
  const { file } = target;
  if (file.kind !== 'image' || file.width * file.height > REDUCED_MAX_PIXELS) return null;
  const fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
  try {
    const response = await fetcher(file.download, { credentials: 'same-origin', signal });
    if (!response.ok) return null;
    const blob = await response.blob();
    const long = Math.max(file.width, file.height);
    const factor = Math.min(1, REDUCED_LONG_SIDE / long);
    const decode =
      options.decode ??
      ((b: Blob, resize?: { width: number; height: number }) =>
        createImageBitmap(b, resize === undefined ? {} : { resizeWidth: resize.width, resizeHeight: resize.height, resizeQuality: 'medium' }));
    // The size the stored pixels have once the browser turned them by their EXIF orientation: probed with a small bitmap.
    const bitmap = await decode(blob, { width: Math.max(1, Math.round(file.width * factor)), height: Math.max(1, Math.round(file.height * factor)) });
    const turned = bitmap.width < bitmap.height !== file.width < file.height && file.width !== file.height;
    return createBitmapPicture(bitmap, turned ? file.height : file.width, turned ? file.width : file.height, true);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The choice
// ---------------------------------------------------------------------------------------------------------------------------------

export interface OpenPictureTarget extends ServerPictureTarget {
  /** A picture the page decoded itself (a compressed TIFF), to be cut here. */
  readonly bitmap?: ImageBitmap;
}

/**
 * The tile source of one picture of a drawing: the browser cuts it up to about 10 megapixels, the server's tiles above that. Call
 * `dispose` when the picture leaves the drawing.
 */
export async function openPicture(target: OpenPictureTarget, signal: AbortSignal, options: PictureOptions = {}): Promise<PictureTiles | null> {
  const { file } = target;
  const say = options.onNote ?? (() => undefined);
  if (target.bitmap !== undefined) return createBitmapPicture(target.bitmap);
  if (file.width * file.height <= LOCAL_CUT_PIXELS) {
    const fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
    try {
      const response = await fetcher(file.download, { credentials: 'same-origin', signal });
      if (!response.ok) return null;
      const blob = await response.blob();
      const decode = options.decode ?? ((b: Blob) => createImageBitmap(b, { imageOrientation: 'from-image' }));
      return createBitmapPicture(await decode(blob));
    } catch {
      // A kind the browser cannot decode (a compressed TIFF): the page decodes it and calls again with `bitmap`.
      say({ kind: 'unavailable', reason: 'undecodable' });
      return null;
    }
  }
  return await openServerPicture(target, signal, options);
}
