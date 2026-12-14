import type { PdfUnderlay, RasterImage } from '@mintplayer/mercator-cad';
import type { ImageInput } from '@mintplayer/mercator-pdf';
import type { PlotOptions, PlotSource } from '@mintplayer/mercator-plot';
import { fileOf } from '@mintplayer/mercator-snap';
import { filesUrl, type DrawingFileInfo, type DrawingFileList } from '../../files/file-types';
import { fileFor } from '../../pictures/picture-match';

// The pictures and PDFs a plot puts on its sheets (annotation PRD D17, D25, D26, M7): the bytes of the drawing's own files, as the server
// keeps them, byte for byte. A picture is found as the screen finds it (`fileFor`: by the id Mercator wrote on its definition, else by
// its name). A file that is not there is not an error: the plot says which one is missing (`PlotNotes`). WORKER SAFE: only `fetch`.

/** The pixels the plot library takes (PlotOptions.pixels); the library does not export the type by name. */
export type DecodedPixels = NonNullable<Awaited<ReturnType<NonNullable<PlotOptions['pixels']>>>>;

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

const defaultFetch: Fetcher = (input, init) => fetch(input, init);

/** A JPEG or a PNG by its first bytes; anything else is null: the plot decodes it to pixels first. */
export function sniffImage(bytes: Uint8Array): 'jpeg' | 'png' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  return null;
}

/** Pixels, 8 bits a channel, rows from the top, alpha last: the browser decodes what it reads (a TIFF it cannot is not a picture here). */
export async function decodePixels(bytes: Uint8Array): Promise<DecodedPixels | null> {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes.slice()]));
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      if (context === null) return null;
      context.drawImage(bitmap, 0, 0);
      const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      return { width: bitmap.width, height: bitmap.height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

/** The input the PDF writer takes for a file's bytes: a JPEG or PNG as they are, anything else as the pixels the browser decodes. */
export async function imageInputOf(bytes: Uint8Array, decode: (bytes: Uint8Array) => Promise<DecodedPixels | null> = decodePixels): Promise<ImageInput | null> {
  const kind = sniffImage(bytes);
  if (kind !== null) return { kind, data: bytes };
  const pixels = await decode(bytes);
  return pixels === null ? null : { kind: 'raw', width: pixels.width, height: pixels.height, format: 'rgba', data: pixels.rgba };
}

/** The drawing's files for a plot, fetched when a sheet needs them and kept until the plot ends. */
export interface PlotFiles {
  readonly image: NonNullable<PlotSource['image']>;
  readonly underlayFile: NonNullable<PlotSource['underlayFile']>;
  readonly pixels: (input: ImageInput) => Promise<DecodedPixels | null>;
}

export function plotFiles(drawingKey: string, fetcher: Fetcher = defaultFetch): PlotFiles {
  let list: Promise<readonly DrawingFileInfo[]> | null = null;
  const bytes = new Map<string, Promise<Uint8Array | null>>();
  const files = (): Promise<readonly DrawingFileInfo[]> => {
    list ??= (async () => {
      try {
        const response = await fetcher(filesUrl(drawingKey), { credentials: 'same-origin' });
        return response.ok ? ((await response.json()) as DrawingFileList).files : [];
      } catch {
        return [];
      }
    })();
    return list;
  };
  const bytesOf = (file: DrawingFileInfo): Promise<Uint8Array | null> => {
    let held = bytes.get(file.id);
    if (held === undefined) {
      held = (async () => {
        try {
          const response = await fetcher(file.download, { credentials: 'same-origin' });
          return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
        } catch {
          return null;
        }
      })();
      bytes.set(file.id, held);
    }
    return held;
  };
  return {
    async image(entity: RasterImage) {
      const definition = entity.definition;
      if (definition === null) return null;
      const file = fileFor({ kind: 'image', fileId: fileOf(definition)?.id ?? null, fileName: definition.fileName }, await files());
      const data = file === null ? null : await bytesOf(file);
      return data === null ? null : imageInputOf(data);
    },
    async underlayFile(entity: PdfUnderlay) {
      const definition = entity.definition as { file?: string } | null;
      if (definition === null) return null;
      const file = fileFor({ kind: 'underlay', fileId: fileOf(definition as never)?.id ?? null, fileName: definition.file ?? '' }, await files());
      const data = file === null ? null : await bytesOf(file);
      return data === null ? null : { bytes: data };
    },
    async pixels(input: ImageInput) {
      if (input.kind === 'raw' && input.format === 'rgba') return { width: input.width, height: input.height, rgba: input.data };
      if (input.kind === 'jpeg' || input.kind === 'png') return decodePixels(input.data);
      return null;
    },
  };
}
