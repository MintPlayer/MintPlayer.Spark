import { ImageDisplayFlags, Insert, PdfUnderlay, RasterImage, readKeyValues, UnderlayDisplayFlags, type BlockRecord, type CadDocument, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext, drawEntity, type DrawSink, type DrawStyle } from '@mintplayer/mercator-render';
import { FILE_APP, fileOf, layersOffOf, pageSizeOf } from '@mintplayer/mercator-snap';
import { textOptions } from '../fonts/drawing-fonts';
import type { PictureItem, PicturesResponse } from '../pictures/picture-types';

// The worker's side of pictures (annotation PRD D17, D26, M8, M9): it finds the IMAGEs and PDFUNDERLAYs among the entities of a cell or of an
// edit layer, and tells the page where each lies and how it looks. The page owns the files and the GPU (`pictures/picture-layer.ts`).
// Only the entities that are pictures go through the drawing code, so a cell of a million lines costs one `instanceof` each.
// A picture inside an INSERT's block (a logo in a title block) is found through the insert: the drawing code leads the block's place, scale and
// turn into the picture's matrix, up to its own depth limit; an insert of a block without any picture costs a lookup, remembered per call.

/** The pictures among `entities`, in their order, as the drawing code places them (every layer: the page applies the layers' state). */
export function collectPictureItems(entities: Iterable<readonly [string, Entity]>, document: CadDocument, cell: number | null, context?: DrawContext): PictureItem[] {
  const found: [string, Entity][] = [];
  const holds = new Map<BlockRecord, boolean>();
  for (const [handle, entity] of entities) {
    if (entity instanceof RasterImage || entity instanceof PdfUnderlay || (entity instanceof Insert && entity.block !== null && blockHoldsPicture(entity.block, holds, 0))) found.push([handle, entity]);
  }
  if (found.length === 0) return [];
  const drawing = context ?? new DrawContext(document, textOptions());
  const items: PictureItem[] = [];
  for (const [handle, entity] of found) {
    const sink: DrawSink = {
      segment: () => undefined,
      arc: () => undefined,
      point: () => undefined,
      glyph: () => undefined,
      fill: () => undefined,
      image(matrix, image, clip, style) {
        const item = imageItem(handle, cell, items.length, matrix, image, clip, style);
        if (item !== null) items.push(item);
      },
      underlay(matrix, underlay, clip, style) {
        const item = underlayItem(handle, cell, items.length, matrix, underlay, clip, style);
        if (item !== null) items.push(item);
      },
    };
    drawEntity(entity, sink, drawing, 'all');
  }
  return items;
}

/** The deepest nest of blocks looked through for a picture; the drawing code has its own limit for what it draws. */
const NEST_LIMIT = 8;

/** Whether a block has a picture or a page, itself or in the blocks it inserts. */
function blockHoldsPicture(block: BlockRecord, known: Map<BlockRecord, boolean>, depth: number): boolean {
  const seen = known.get(block);
  if (seen !== undefined) return seen;
  if (depth >= NEST_LIMIT) return false;
  // A cycle meets itself as "no" first, which is what it holds apart from itself.
  known.set(block, false);
  const holds = block.entities.some((entity) => entity instanceof RasterImage || entity instanceof PdfUnderlay || (entity instanceof Insert && entity.block !== null && blockHoldsPicture(entity.block, known, depth + 1)));
  known.set(block, holds);
  return holds;
}

function imageItem(handle: string, cell: number | null, order: number, matrix: PictureItem['matrix'], image: RasterImage, clip: number[] | null, style: DrawStyle): PictureItem | null {
  const definition = image.definition;
  if (definition === null) return null;
  // A file that says "do not show" (AutoCAD's own flag); a flag that was never set is how some programs write a shown image.
  if (image.flags !== ImageDisplayFlags.None && (image.flags & ImageDisplayFlags.ShowImage) === 0) return null;
  return {
    handle,
    cell,
    kind: 'image',
    order,
    layer: style.layer,
    top: style.top,
    matrix,
    clip,
    brightness: image.brightness,
    contrast: image.contrast,
    fade: image.fade,
    seeThrough: (image.flags & ImageDisplayFlags.TransparencyIsOn) !== 0,
    fileName: definition.fileName,
    fileId: fileOf(definition)?.id ?? null,
    page: 1,
    pixelsWide: image.size.x,
    pixelsHigh: image.size.y,
    pageWidth: null,
    pageHeight: null,
    layersOff: [],
  };
}

/** The id Mercator wrote on a definition, when it is one. */
const idOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

function underlayItem(handle: string, cell: number | null, order: number, matrix: PictureItem['matrix'], underlay: PdfUnderlay, clip: number[] | null, style: DrawStyle): PictureItem | null {
  const definition = underlay.definition;
  if (definition === null || (underlay.flags & UnderlayDisplayFlags.ShowUnderlay) === 0) return null;
  const size = pageSizeOf(underlay);
  const page = Number.parseInt((definition as { page?: string }).page ?? '1', 10);
  return {
    handle,
    cell,
    kind: 'underlay',
    order,
    layer: style.layer,
    top: style.top,
    matrix,
    clip,
    brightness: 50,
    contrast: underlay.contrast,
    fade: underlay.fade,
    monochrome: (underlay.flags & UnderlayDisplayFlags.Monochrome) !== 0,
    adaptToBackground: (underlay.flags & UnderlayDisplayFlags.AdjustForBackground) !== 0,
    fileName: (definition as { file?: string }).file ?? '',
    fileId: idOf(readKeyValues(definition, FILE_APP).get('fileId')),
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    pixelsWide: 0,
    pixelsHigh: 0,
    pageWidth: size === null ? null : size[0],
    pageHeight: size === null ? null : size[1],
    layersOff: layersOffOf(underlay),
  };
}

/** What was last said for each scope of each view, so that a cell drawn again with the same pictures says nothing. */
const sent = new WeakMap<object, Map<string, string>>();

/**
 * Tells the page the pictures of a scope when they are not what it was told last. A scope that never had any and has none says nothing.
 * `view` is any object that lives as long as the open drawing (the worker's `Opened`).
 */
export function postPictures(view: object, post: (message: PicturesResponse) => void, scope: string, owner: string, items: readonly PictureItem[]): void {
  let known = sent.get(view);
  if (known === undefined) sent.set(view, (known = new Map()));
  const signature = JSON.stringify(items);
  const before = known.get(scope);
  if (before === signature || (before === undefined && items.length === 0)) return;
  if (items.length === 0) known.delete(scope);
  else known.set(scope, signature);
  post({ type: 'pictures', scope, owner, items });
}

/** The pictures of cells that were drawn: each cell says what it holds now, so a cell drawn again without a picture lets go of it. */
export function postCellPictures(
  view: { readonly cells: readonly { readonly owner: string }[] },
  cells: readonly number[],
  document: CadDocument,
  entities: readonly (readonly (readonly [string, Entity])[])[],
  post: (message: PicturesResponse) => void,
): void {
  cells.forEach((cell, i) => postPictures(view, post, cellScope(cell), view.cells[cell].owner, collectPictureItems(entities[i] ?? [], document, cell)));
}

/** The pictures of a layout's edit layer: the shapes this session's commands put, which no cell holds yet. */
export function postEditPictures(view: object, owner: string, document: CadDocument, entities: readonly (readonly [string, Entity])[], post: (message: PicturesResponse) => void): void {
  postPictures(view, post, editScope(owner), owner, collectPictureItems(entities, document, null));
}

/** The scope of a cell's pictures, and of a layout's edit layer's. */
export const cellScope = (cell: number): string => `c${cell}`;
export const editScope = (owner: string): string => `e${owner}`;
