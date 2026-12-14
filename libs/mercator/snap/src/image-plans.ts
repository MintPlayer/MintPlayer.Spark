import {
  addImage,
  CadDictionary,
  ClipMode,
  ClipType,
  ImageDisplayFlags,
  RasterImage,
  readKeyValues,
  XY,
  XYZ,
  type BlockRecord,
  type CadDocument,
  type Command,
  type ImageDefinition,
} from '@mintplayer/mercator-cad';
import { pixelSizeOfDpi } from './drawing-units';
import {
  fitPlacement,
  matrixOfGeoTiff,
  matrixOfWorldFile,
  parseWorldFile,
  type GeoTiffTags,
  type Matrix,
  type PickedPoint,
  type PointFit,
  type PointFitRefusal,
} from '@mintplayer/mercator-underlay';
import { editDocument, entityByKey, keyOf, setKeyValues, type PlanRefusal } from './document-edit';

// Images (annotation PRD D17, D27): placed by a world file, GeoTIFF tags, two points, three or more points, or an insertion point;
// moved, turned, scaled, clipped, adjusted, put to the back, replaced, and listed with their use.
//
// The app uploads the file first and gives the plan the server's id, a name and the pixel size. A plan needs the document's head
// (root dictionary with the image dictionary) and the records of the images it changes, with their definitions; placing needs the
// block it goes in (its record, not its entities). Nothing of the images' pixels is read here.

export const IMAGE_NEEDS = 'head, the image dictionary and its definitions, the block record the image is placed in, and the images changed';

/**
 * How the drawing refers to a file (D17, D26). The definition's `fileName` is the path other programs expect: the name of the file
 * beside the drawing. Mercator's own extended data on the same definition holds what the server needs: the id of the stored file
 * (`fileId`; its tiles of D27 are kept under it), the name the user knows it by (`name`) and, for a PDF, the size of the page in page
 * units (`pageWidth`, `pageHeight`), which the viewer needs for the frame of an underlay. The export registers `FILE_APP`.
 */
export const FILE_APP = 'MERCATOR_FILE';

/** A file the app has uploaded. */
export interface UploadedFile {
  readonly id: string;
  readonly name: string;
  /** The pixels of an image. */
  readonly pixelsWide: number;
  readonly pixelsHigh: number;
}

/** Where an image goes, as the matrix that takes the picture's plane (the lower left corner, one unit a pixel, y up) to the world. */
export interface ImagePlace {
  readonly matrix: Matrix;
}

const refuse = (refused: string): PlanRefusal => ({ refused });

/** By the world file's text (its six lines); null when it is not one. */
export function placeByWorldFile(text: string, pixelsHigh: number): ImagePlace | null {
  const file = parseWorldFile(text);
  return file === null ? null : { matrix: matrixOfWorldFile(file, pixelsHigh) };
}

/** By the GeoTIFF's tags; null when they give no placement (no tie point and scale, or a transformation that is no affine map). */
export function placeByGeoTiff(tags: GeoTiffTags): ImagePlace | null {
  const matrix = matrixOfGeoTiff(tags);
  return matrix === null ? null : { matrix };
}

/**
 * By two picked pixels and where they are: a scale and a turn, no mirror. `from` points are pixel positions in the picture's plane
 * (column, row counted up from the bottom).
 */
export function placeByTwoPoints(from: readonly [readonly [number, number], readonly [number, number]], to: readonly [readonly [number, number], readonly [number, number]]): ImagePlace | PointFitRefusal {
  const fit = fitPlacement([{ source: from[0], world: to[0] }, { source: from[1], world: to[1] }]);
  return fit.ok ? { matrix: fit.matrix } : fit;
}

/** By three or more points, with the residual of each (the fit of the surveying PRD D21); `affine` lets the axes differ. */
export function placeByPoints(points: readonly PickedPoint[], model: 'similarity' | 'affine' = 'similarity'): (ImagePlace & { fit: PointFit }) | PointFitRefusal {
  const fit = fitPlacement(points, model);
  return fit.ok ? { matrix: fit.matrix, fit } : fit;
}

/** By an insertion point (the lower left corner), the world size of one pixel, and a turn in radians. */
export function placeByInsertion(at: readonly [number, number], pixelSize: number, rotation = 0): ImagePlace | null {
  if (!(pixelSize > 0) || !Number.isFinite(pixelSize + rotation + at[0] + at[1])) return null;
  const [c, s] = [Math.cos(rotation) * pixelSize, Math.sin(rotation) * pixelSize];
  return { matrix: [c, s, -s, c, at[0], at[1]] };
}

/** By an insertion point and the world width of the whole image. */
export const placeByWidth = (at: readonly [number, number], pixelsWide: number, width: number, rotation = 0): ImagePlace | null => (pixelsWide > 0 ? placeByInsertion(at, width / pixelsWide, rotation) : null);

/**
 * By an insertion point and the picture's dots per inch, as a print at its own size at 1:1 (D17). `unitsPerMetre` is the drawing's own
 * (drawing-units.ts): one pixel is 25.4/dpi mm, which is that fraction of a metre in drawing units.
 */
export const placeByDpi = (at: readonly [number, number], dpi: number, unitsPerMetre = 1, rotation = 0): ImagePlace | null => (dpi > 0 ? placeByInsertion(at, pixelSizeOfDpi(dpi, unitsPerMetre), rotation) : null);

/** Records the file's identity on a definition (D17); the definition's path is the file's name. */
export function referToFile(document: CadDocument, definition: ImageDefinition, file: UploadedFile): void {
  definition.fileName = file.name;
  setKeyValues(document, definition, FILE_APP, { fileId: file.id, name: file.name, pixelsWide: file.pixelsWide, pixelsHigh: file.pixelsHigh });
}

/** The identity of the file a definition refers to; null when it has none (an image of another program's drawing). */
export function fileOf(definition: ImageDefinition): { id: string; name: string } | null {
  const values = readKeyValues(definition, FILE_APP);
  const id = values.get('fileId');
  return typeof id === 'string' ? { id, name: String(values.get('name') ?? definition.fileName) } : null;
}

function setMatrix(image: RasterImage, m: Matrix): void {
  image.uVector = new XYZ(m[0], m[1], 0);
  image.vVector = new XYZ(m[2], m[3], 0);
  image.insertPoint = new XYZ(m[4], m[5], image.insertPoint.z);
}

/** The matrix an image has now, as `ImagePlace` has it. */
export const matrixOfImage = (image: RasterImage): Matrix => [image.uVector.x, image.uVector.y, image.vVector.x, image.vVector.y, image.insertPoint.x, image.insertPoint.y];

/** Places an image (a new definition, its file referred to) in a block, by default model space. */
/** `after` is given the new picture before the command is made, to set what the place does not say (a pasted picture's look). */
export function placeImagePlan(document: CadDocument, file: UploadedFile, place: ImagePlace, block: BlockRecord | null = document.modelSpace(), after?: (image: RasterImage) => void): Command | PlanRefusal {
  if (block === null) return refuse('noBlock');
  if (!(file.pixelsWide > 0) || !(file.pixelsHigh > 0)) return refuse('size');
  return editDocument('PlaceImage', document, () => {
    const image = addImage(document, block, file.name.replace(/\.[^.]*$/, ''), file.name, file.pixelsWide, file.pixelsHigh, new XYZ(0, 0, 0), 1);
    if (image === null || image.definition === null) return refuse('noImageDictionary');
    referToFile(document, image.definition, file);
    setMatrix(image, place.matrix);
    after?.(image);
    return null;
  });
}

/** One change of an image (all of them are about one image, by its handle key). */
export type ImageChange =
  | { readonly kind: 'move'; readonly by: readonly [number, number] }
  | { readonly kind: 'rotate'; readonly about: readonly [number, number]; readonly angle: number }
  | { readonly kind: 'scale'; readonly about: readonly [number, number]; readonly factor: number }
  | { readonly kind: 'clipRectangle'; readonly min: readonly [number, number]; readonly max: readonly [number, number] }
  | { readonly kind: 'clipShape'; readonly points: readonly (readonly [number, number])[] }
  | { readonly kind: 'clipOff' }
  | { readonly kind: 'adjust'; readonly brightness?: number; readonly contrast?: number; readonly fade?: number }
  | { readonly kind: 'transparent'; readonly on: boolean }
  | { readonly kind: 'replace'; readonly file: UploadedFile };

/** The world point of a pixel position in the picture's plane. */
const worldOf = (m: Matrix, p: readonly [number, number]): [number, number] => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

/** The picture's plane position of a world point; null when the image has no area. */
function planeOf(m: Matrix, w: readonly [number, number]): [number, number] | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-18) return null;
  const [dx, dy] = [w[0] - m[4], w[1] - m[5]];
  return [(m[3] * dx - m[2] * dy) / det, (-m[1] * dx + m[0] * dy) / det];
}

const inRange = (n: number): boolean => Number.isFinite(n) && n >= 0 && n <= 100;

/** Applies a change to an image in place. A refusal says why nothing was done. */
export function changeImage(document: CadDocument, image: RasterImage, change: ImageChange): PlanRefusal | null {
  const m = matrixOfImage(image);
  switch (change.kind) {
    case 'move':
      image.insertPoint = new XYZ(image.insertPoint.x + change.by[0], image.insertPoint.y + change.by[1], image.insertPoint.z);
      return null;
    case 'rotate': {
      const [c, s] = [Math.cos(change.angle), Math.sin(change.angle)];
      const turn = (x: number, y: number): [number, number] => [c * x - s * y, s * x + c * y];
      const [u, v] = [turn(m[0], m[1]), turn(m[2], m[3])];
      const at = turn(m[4] - change.about[0], m[5] - change.about[1]);
      setMatrix(image, [u[0], u[1], v[0], v[1], change.about[0] + at[0], change.about[1] + at[1]]);
      return null;
    }
    case 'scale': {
      const k = change.factor;
      if (!(k > 0) || !Number.isFinite(k)) return refuse('scale');
      setMatrix(image, [m[0] * k, m[1] * k, m[2] * k, m[3] * k, change.about[0] + (m[4] - change.about[0]) * k, change.about[1] + (m[5] - change.about[1]) * k]);
      return null;
    }
    case 'clipRectangle':
    case 'clipShape': {
      const world = change.kind === 'clipRectangle' ? [[change.min[0], change.min[1]], [change.max[0], change.max[1]]] : change.points;
      if (world.length < (change.kind === 'clipShape' ? 3 : 2)) return refuse('clip');
      const plane = world.map((p) => planeOf(m, p as [number, number]));
      if (plane.some((p) => p === null)) return refuse('clip');
      // A clip is in pixels from the top left, the corner of the picture at (-0.5, -0.5), as `addImage` writes the full one.
      const pixels = (plane as [number, number][]).map(([x, y]) => new XY(x - 0.5, image.size.y - y - 0.5));
      if (change.kind === 'clipRectangle') {
        const [a, b] = pixels;
        image.clipBoundaryVertices = [new XY(Math.min(a.x, b.x), Math.min(a.y, b.y)), new XY(Math.max(a.x, b.x), Math.max(a.y, b.y))];
      } else {
        image.clipBoundaryVertices = [...pixels, pixels[0]];
      }
      image.clippingState = true;
      image.clipMode = ClipMode.Outside;
      image.flags = image.flags | ImageDisplayFlags.UseClippingBoundary;
      return null;
    }
    case 'clipOff':
      image.clippingState = false;
      image.flags = image.flags & ~ImageDisplayFlags.UseClippingBoundary;
      image.clipBoundaryVertices = [new XY(-0.5, -0.5), new XY(image.size.x - 0.5, image.size.y - 0.5)];
      return null;
    case 'adjust': {
      const given = [change.brightness, change.contrast, change.fade].filter((n): n is number => n !== undefined);
      if (!given.every(inRange)) return refuse('range');
      if (change.brightness !== undefined) image.brightness = change.brightness;
      if (change.contrast !== undefined) image.contrast = change.contrast;
      if (change.fade !== undefined) image.fade = change.fade;
      return null;
    }
    case 'transparent':
      image.flags = change.on ? image.flags | ImageDisplayFlags.TransparencyIsOn : image.flags & ~ImageDisplayFlags.TransparencyIsOn;
      return null;
    case 'replace': {
      if (image.definition === null) return refuse('noDefinition');
      // The definition may be shared: every image of it shows the new file, as AutoCAD's own path edit does.
      referToFile(document, image.definition, change.file);
      image.definition.size = new XY(change.file.pixelsWide, change.file.pixelsHigh);
      if (change.file.pixelsWide !== image.size.x || change.file.pixelsHigh !== image.size.y) {
        // A picture of another size keeps its width on the ground, and its pixel is the size that makes it so.
        const k = image.size.x / change.file.pixelsWide;
        image.uVector = new XYZ(image.uVector.x * k, image.uVector.y * k, 0);
        image.vVector = new XYZ(image.vVector.x * k, image.vVector.y * k, 0);
        image.size = new XY(change.file.pixelsWide, change.file.pixelsHigh);
        image.clipBoundaryVertices = [new XY(-0.5, -0.5), new XY(change.file.pixelsWide - 0.5, change.file.pixelsHigh - 0.5)];
        image.clippingState = false;
      }
      return null;
    }
  }
}

export const IMAGE_CLIP_TYPES = { rectangular: ClipType.Rectangular, polygonal: ClipType.Polygonal };

/** Changes an image, by its handle key, as one command. */
export function changeImagePlan(document: CadDocument, handle: string, change: ImageChange): Command | PlanRefusal {
  const found = entityByKey(document, handle);
  if (found === null || !(found.entity instanceof RasterImage)) return refuse('unknownImage');
  const image = found.entity;
  return editDocument('ChangeImage', document, () => changeImage(document, image, change));
}

/** Whether the drawing shows a frame round every image (the drawing-wide IMAGEFRAME setting); false when it has no raster variables. */
export function imageFrameShown(document: CadDocument): boolean {
  const variables = document.rootDictionary?.get('ACAD_IMAGE_VARS');
  return variables !== null && variables !== undefined && 'isDisplayFrameShown' in variables ? (variables as { isDisplayFrameShown: boolean }).isDisplayFrameShown : false;
}

/** Turns the frame round images on or off for the whole drawing (as IMAGEFRAME does). */
export function imageFramePlan(document: CadDocument, shown: boolean): Command | PlanRefusal {
  const variables = document.rootDictionary?.get('ACAD_IMAGE_VARS');
  if (variables === null || variables === undefined || !('isDisplayFrameShown' in variables)) return refuse('noImageVariables');
  return editDocument('ImageFrame', document, () => {
    (variables as { isDisplayFrameShown: boolean }).isDisplayFrameShown = shown;
    return null;
  });
}

/**
 * Sends images to the back of their block's order (DRAWORDER, back): they are moved to the start of the block's entity list, which is
 * the order AutoCAD's sorting table starts from, and the cad library writes the order it finds. The images must be in one block.
 */
export function imagesToBackPlan(document: CadDocument, handles: readonly string[]): Command | PlanRefusal {
  const found = handles.map((h) => entityByKey(document, h));
  if (found.length === 0 || found.some((f) => f === null || !(f.entity instanceof RasterImage))) return refuse('unknownImage');
  const block = found[0]!.block;
  if (found.some((f) => f!.block !== block)) return refuse('severalBlocks');
  return editDocument('ImagesToBack', document, () => {
    const moving = new Set(found.map((f) => f!.entity));
    block.entities = [...block.entities.filter((e) => moving.has(e)), ...block.entities.filter((e) => !moving.has(e))];
    return null;
  });
}

/** An image definition of the drawing and how often images use it. */
export interface ImageUse {
  readonly name: string;
  readonly fileName: string;
  readonly fileId: string | null;
  readonly pixelsWide: number;
  readonly pixelsHigh: number;
  readonly uses: number;
}

/** The images of the drawing with their use. Needs every block's entities loaded to count; a block not loaded counts as 0. */
export function imageList(document: CadDocument): ImageUse[] {
  const count = new Map<ImageDefinition, number>();
  for (const block of document.blockRecords.entries()) {
    for (const entity of block.entities) if (entity instanceof RasterImage && entity.definition !== null) count.set(entity.definition, (count.get(entity.definition) ?? 0) + 1);
  }
  const names = new Map<ImageDefinition, string>();
  const dictionary = document.rootDictionary?.get('ACAD_IMAGE_DICT');
  if (dictionary instanceof CadDictionary) for (const name of dictionary.entryNames()) names.set(dictionary.get(name) as ImageDefinition, name);
  return document.imageDefinitions().map((d) => ({ name: names.get(d) ?? d.fileName, fileName: d.fileName, fileId: fileOf(d)?.id ?? null, pixelsWide: d.size.x, pixelsHigh: d.size.y, uses: count.get(d) ?? 0 }));
}

export { keyOf };
