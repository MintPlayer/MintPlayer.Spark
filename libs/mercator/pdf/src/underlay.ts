// A page of another PDF file as a form XObject (annotation PRD D26). This is the only file that uses `@cantoo/pdf-lib` (MIT), which reads the
// other file: xref tables and streams, object streams, repair of small damage, RC4 and AES decryption, the page tree's inherited
// entries, and the copying of everything the page needs. The writer loads this file by a dynamic import, so the library is not in the
// main bundle. S1 showed the result stays vector: the objects are written as they are, and our own page draws the form.

import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } from '@cantoo/pdf-lib';
import { PdfImportError } from './errors';
import { utf8 } from './format';
import type { Matrix } from './geometry';
import { PdfLayer, type PdfFormRef } from './handles';

/** What the writer offers the import. */
export interface UnderlayHost {
  reserve(count: number): number;
  release(from: number, to: number): void;
  rawObject(num: number, bytes: Uint8Array): void;
  addImportedLayers(label: string, layers: readonly PdfLayer[]): void;
}

/** Which page, and how. */
export interface UnderlayOptions {
  /** The page to take, from 0. Default 0. */
  readonly pageIndex?: number;
  /** The password of an encrypted file. */
  readonly password?: string;
  /** Which of the page's boxes is the drawing: `crop` (the CropBox, else the MediaBox) or `media`. Default `crop`. */
  readonly box?: 'crop' | 'media';
  /** Turn the page by its /Rotate so it is upright, as a viewer shows it. Default true. */
  readonly applyRotation?: boolean;
  /**
   * The layers of the file stay layers, with this text in front of their names (so they cannot be taken for ours), and are listed together
   * under it in the layers panel. `false` drops the layer information: everything is then visible. Default `PDF: `.
   */
  readonly layerPrefix?: string | false;
  /** Names of the file's layers to switch off (the drawing's own choice for this underlay), with or without the prefix. */
  readonly layersOff?: readonly string[];
}

/** The page as a form, upright, with its lower left corner at the origin. */
export interface PdfUnderlay extends PdfFormRef {
  /** The layers the file brought along (empty when it had none). */
  readonly layers: readonly PdfLayer[];
  /** The /Rotate the page had. */
  readonly rotation: number;
}

const VISIBLE_MARK = 'MercatorLayerVisible';

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function textOf(value: unknown): string {
  if (value instanceof PDFString || value instanceof PDFHexString) {
    return value.decodeText();
  }
  return '';
}

/** The state of a page's box turned upright: the matrix from the box to the displayed page, and the displayed size. */
function uprightMatrix(box: { x: number; y: number; width: number; height: number }, rotation: number): { matrix: Matrix; width: number; height: number } {
  const { x: l, y: b, width: w, height: h } = box;
  switch (rotation) {
    case 90:
      return { matrix: [0, -1, 1, 0, -b, l + w], width: h, height: w };
    case 180:
      return { matrix: [-1, 0, 0, -1, l + w, b + h], width: w, height: h };
    case 270:
      return { matrix: [0, 1, -1, 0, b + h, -l], width: h, height: w };
    default:
      return { matrix: [1, 0, 0, 1, -l, -b], width: w, height: h };
  }
}

/** Reads the file's optional content, renames its layers and stores their default visibility on the layer objects themselves. */
function markLayers(source: PDFDocument, prefix: string): void {
  const properties = source.catalog.lookupMaybe(PDFName.of('OCProperties'), PDFDict);
  const groups = properties?.lookupMaybe(PDFName.of('OCGs'), PDFArray);
  if (!properties || !groups) {
    return;
  }
  const config = properties.lookupMaybe(PDFName.of('D'), PDFDict);
  const numbersOf = (key: string): Set<number> => {
    const out = new Set<number>();
    const list = config?.lookupMaybe(PDFName.of(key), PDFArray);
    for (let i = 0; list && i < list.size(); i++) {
      const item = list.get(i);
      if (item instanceof PDFRef) {
        out.add(item.objectNumber);
      }
    }
    return out;
  };
  const off = numbersOf('OFF');
  const on = numbersOf('ON');
  const baseOff = config?.lookupMaybe(PDFName.of('BaseState'), PDFName)?.decodeText() === 'OFF';
  for (let i = 0; i < groups.size(); i++) {
    const ref = groups.get(i);
    if (!(ref instanceof PDFRef)) {
      continue;
    }
    const dict = source.context.lookupMaybe(ref, PDFDict);
    if (!dict) {
      continue;
    }
    const name = textOf(dict.lookup(PDFName.of('Name')));
    dict.set(PDFName.of('Name'), PDFHexString.fromText(prefix + name));
    dict.set(PDFName.of(VISIBLE_MARK), (baseOff ? on.has(ref.objectNumber) : !off.has(ref.objectNumber)) ? PDFBool.True : PDFBool.False);
  }
}

/** Takes a page of the file `bytes` into the writer as a form. */
export async function importPdfPage(host: UnderlayHost, bytes: Uint8Array, options: UnderlayOptions): Promise<PdfUnderlay> {
  try {
    return await importPage(host, bytes, options);
  } catch (error) {
    if (error instanceof PdfImportError) {
      throw error;
    }
    throw new PdfImportError(`The PDF file cannot be used (${describe(error)}); it may be damaged.`, 'damaged');
  }
}

async function importPage(host: UnderlayHost, bytes: Uint8Array, options: UnderlayOptions): Promise<PdfUnderlay> {
  let source: PDFDocument;
  try {
    source = await PDFDocument.load(bytes, { password: options.password, updateMetadata: false });
  } catch (error) {
    const message = describe(error);
    if (/encrypt|password/i.test(message)) {
      throw new PdfImportError(
        options.password === undefined ? 'The PDF file is encrypted and needs a password.' : 'The PDF file is encrypted and the password does not open it.',
        'password',
      );
    }
    throw new PdfImportError(`The PDF file cannot be read (${message}); it may be damaged or not a PDF file.`, 'damaged');
  }
  const pageIndex = options.pageIndex ?? 0;
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= source.getPageCount()) {
    throw new PdfImportError(`The PDF file has ${source.getPageCount()} pages; page ${pageIndex} does not exist.`, 'page');
  }
  const prefix = options.layerPrefix === false ? null : (options.layerPrefix ?? 'PDF: ');
  if (prefix !== null) {
    markLayers(source, prefix);
  }
  const page = source.getPage(pageIndex);
  const media = page.getMediaBox();
  let box = options.box === 'media' ? media : page.getCropBox();
  // The crop box never reaches beyond the media box.
  const left = Math.max(box.x, media.x);
  const bottom = Math.max(box.y, media.y);
  const right = Math.min(box.x + box.width, media.x + media.width);
  const top = Math.min(box.y + box.height, media.y + media.height);
  if (right > left && top > bottom) {
    box = { x: left, y: bottom, width: right - left, height: top - bottom };
  }
  if (!(box.width > 0) || !(box.height > 0)) {
    throw new PdfImportError('The page has a box without an area.', 'damaged');
  }
  const rotation = (((Math.round(page.getRotation().angle / 90) * 90) % 360) + 360) % 360;
  const upright = uprightMatrix(box, options.applyRotation === false ? 0 : rotation);

  // The scratch document numbers what it creates from `base` up, inside a block of numbers we reserve in the writer's own file.
  const limit = source.context.enumerateIndirectObjects().length + 16;
  const lead = 8;
  const first = host.reserve(limit + lead);
  const base = first + lead - 1;
  let usedTo = base;
  try {
    const scratch = await PDFDocument.create();
    scratch.context.largestObjectNumber = base;
    let formNum: number;
    if (page.node.Contents() === undefined) {
      // A blank page has no content to embed: an empty form of the same size.
      formNum = base + 1;
      usedTo = formNum;
      host.rawObject(
        formNum,
        utf8(`<< /Type /XObject /Subtype /Form /BBox [${box.x} ${box.y} ${box.x + box.width} ${box.y + box.height}] /Matrix [${upright.matrix.join(' ')}] /Length 0 >>\nstream\n\nendstream`),
      );
    } else {
      const [embedded] = await scratch.embedPages(
        [page],
        [{ left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height }],
        [[...upright.matrix] as [number, number, number, number, number, number]],
      );
      await scratch.flush();
      formNum = (embedded as { ref: PDFRef }).ref.objectNumber;
    }
    const layers: PdfLayer[] = [];
    const layersOff = new Set(options.layersOff ?? []);
    for (const [ref, object] of scratch.context.enumerateIndirectObjects()) {
      if (ref.objectNumber <= base) {
        continue;
      }
      if (prefix !== null && object instanceof PDFDict && object.lookupMaybe(PDFName.of('Type'), PDFName)?.decodeText() === 'OCG') {
        const wasVisible = object.lookupMaybe(PDFName.of(VISIBLE_MARK), PDFBool)?.asBoolean() ?? true;
        object.delete(PDFName.of(VISIBLE_MARK));
        const layerName = textOf(object.lookup(PDFName.of('Name')));
        const bare = prefix !== null && layerName.startsWith(prefix) ? layerName.slice(prefix.length) : layerName;
        const visible = wasVisible && !(layersOff.has(layerName) || layersOff.has(bare));
        layers.push(new PdfLayer(ref.objectNumber, layerName, visible, true, false, null, true));
      }
      const data = new Uint8Array(object.sizeInBytes());
      object.copyBytesInto(data, 0);
      host.rawObject(ref.objectNumber, data);
      usedTo = Math.max(usedTo, ref.objectNumber);
    }
    host.release(first, first + lead - 1);
    host.release(usedTo + 1, first + limit + lead - 1);
    if (layers.length > 0) {
      host.addImportedLayers(prefix === null ? 'PDF' : prefix.trim().replace(/:$/, '') || 'PDF', layers);
    }
    return { num: formNum, width: upright.width, height: upright.height, layers, rotation };
  } catch (error) {
    if (error instanceof PdfImportError) {
      throw error;
    }
    throw new PdfImportError(`The page cannot be taken over (${describe(error)}); the file may be damaged.`, 'damaged');
  }
}
