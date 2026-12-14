import { PdfUnderlay, RasterImage, type BlockRecord, type CadDocument, type ClipboardPicture, type Command, type Entity } from '@mintplayer/mercator-cad';
import { matrixOfUnderlayPlacement } from '@mintplayer/mercator-underlay';
import { fileOf, matrixOfImage, placeImagePlan, type UploadedFile } from './image-plans';
import { isRefusal } from './document-edit';
import { layersOffOf, pageSizeOf, placeUnderlayPlan } from './underlay-plans';

// Pictures and PDF pages in the shape clipboard (annotation PRD D17, D26, M8): the clipboard's records leave them out, because their
// definitions and reactors live outside the records, so a copy carries each as `ClipboardPicture` (the file it shows and where it lies)
// and a paste places it anew with the plans a command uses. The file is copied by the page when the paste is into another drawing.

/** Whether the entity is a picture or a page that a copy carries: it shows a file of the drawing (one of another program's drawing has none). */
export function isCarriedPicture(entity: Entity): boolean {
  return pictureOf(entity) !== null;
}

/** What a copy carries of a picture or a PDF page; null for any other entity, and for a picture without a file of the drawing. */
export function pictureOf(entity: Entity): ClipboardPicture | null {
  if (entity instanceof RasterImage) {
    const file = entity.definition === null ? null : fileOf(entity.definition);
    if (file === null) return null;
    return { kind: 'image', file: { id: file.id, name: file.name, pixelsWide: entity.size.x, pixelsHigh: entity.size.y }, matrix: matrixOfImage(entity) };
  }
  if (entity instanceof PdfUnderlay) {
    const size = pageSizeOf(entity);
    const file = entity.definition === null ? null : fileOf(entity.definition as never);
    if (size === null || file === null) return null;
    const page = Number.parseInt((entity.definition as { page?: string }).page ?? '1', 10);
    return {
      kind: 'underlay',
      file: { id: file.id, name: file.name, pixelsWide: 0, pixelsHigh: 0 },
      matrix: matrixOfUnderlayPlacement({ insertion: [entity.insertPoint.x, entity.insertPoint.y], scale: entity.xScale, rotation: entity.rotation }),
      page: { number: Number.isInteger(page) && page > 0 ? page : 1, width: size[0], height: size[1], layersOff: layersOffOf(entity) },
    };
  }
  return null;
}

/** The pictures and pages among the entities, in their order. */
export const picturesOf = (entities: readonly Entity[]): ClipboardPicture[] => entities.flatMap((entity) => pictureOf(entity) ?? []);

/**
 * The command that puts the pictures into `block`, moved by `by`. `files` says which file of this drawing each source id is now (the copies the
 * page made; a paste into the drawing the shapes came from keeps every id). A picture whose file is not there is left out and counted.
 */
export function placePicturesPlan(
  document: CadDocument,
  pictures: readonly ClipboardPicture[],
  files: ReadonlyMap<string, { readonly id: string }>,
  block: BlockRecord | null,
  by: readonly [number, number],
): { command: Command; left: number } {
  let command: Command = { name: 'PastePictures', operations: [], inverses: [] };
  let left = 0;
  for (const picture of pictures) {
    const file = files.get(picture.file.id);
    if (file === undefined) {
      left++;
      continue;
    }
    const m = picture.matrix;
    const moved: [number, number, number, number, number, number] = [m[0], m[1], m[2], m[3], m[4] + by[0], m[5] + by[1]];
    const plan =
      picture.kind === 'image'
        ? placeImagePlan(document, { ...picture.file, id: file.id } satisfies UploadedFile, { matrix: moved }, block)
        : placeUnderlayPlan(
            document,
            { id: file.id, name: picture.file.name, page: picture.page?.number ?? 1, pageWidth: picture.page?.width ?? 0, pageHeight: picture.page?.height ?? 0, layersOff: picture.page?.layersOff },
            { kind: 'matrix', matrix: moved },
            block,
          );
    if (isRefusal(plan)) {
      left++;
      continue;
    }
    command = { name: command.name, operations: [...command.operations, ...plan.operations], inverses: [...plan.inverses, ...command.inverses] };
  }
  return { command, left };
}
