import {
  addPdfUnderlay,
  PdfUnderlay,
  readKeyValues,
  UnderlayDisplayFlags,
  XY,
  XYZ,
  type BlockRecord,
  type CadDocument,
  type Command,
  type PdfUnderlayDefinition,
} from '@mintplayer/mercator-cad';
import { matrixOfKnownScale, scaleOfKnownScale, underlayPlacementOf, type Matrix } from '@mintplayer/mercator-underlay';
import { editDocument, entityByKey, setKeyValues, type PlanRefusal } from './document-edit';
import { unitsPerMetreOfDocument } from './drawing-units';
import { FILE_APP } from './image-plans';

// PDF underlays (annotation PRD D26): a page of an uploaded PDF placed by its scale, two points or an insertion point; moved, turned,
// scaled, clipped, faded, made monochrome, with layers off, and the file replaced. The PDF is kept as it is (D26); a plan needs the
// head (root dictionary, the PDF definitions), the block record the underlay is placed in and the underlays it changes.

export const UNDERLAY_NEEDS = 'head, the PDF definitions, the block record the underlay is placed in, and the underlays changed';

/** The application id of Mercator's own data on an underlay: `layersOff`, the names of the PDF layers switched off, one per line. */
export const UNDERLAY_APP = 'MERCATOR_UNDERLAY';

/** A page of an uploaded PDF. `pageWidth` and `pageHeight` are in page units (1/72 inch times the user unit), as the page is shown. */
export interface UploadedPdf {
  readonly id: string;
  readonly name: string;
  /** 1-based, as AutoCAD names the page. */
  readonly page: number;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly userUnit?: number;
  /** The names of the layers to switch off when the page is placed (the form's choice). */
  readonly layersOff?: readonly string[];
}

const refuse = (refused: string): PlanRefusal => ({ refused });

/** How a page is placed. `scale` is a plan drawn at 1:n (D26), in a drawing in metres unless `metresPerDrawingUnit` says otherwise. */
export type UnderlayPlace =
  | { readonly kind: 'scale'; readonly denominator: number; readonly at: readonly [number, number]; readonly rotation?: number; readonly metresPerDrawingUnit?: number }
  | { readonly kind: 'matrix'; readonly matrix: Matrix };

/** The scale (drawing units per page unit), the turn and the insertion of a placement; null for a placement an underlay cannot have (mirrored or skewed). */
export function underlayPlaceOf(place: UnderlayPlace, userUnit = 1): { scale: number; rotation: number; at: [number, number] } | null {
  if (place.kind === 'scale') {
    if (!(place.denominator > 0)) return null;
    const known = { denominator: place.denominator, userUnit, metresPerDrawingUnit: place.metresPerDrawingUnit ?? 1 };
    return { scale: scaleOfKnownScale(known), rotation: place.rotation ?? 0, at: [place.at[0], place.at[1]] };
  }
  const found = underlayPlacementOf(place.matrix);
  return found === null ? null : { scale: found.scale, rotation: found.rotation, at: [found.insertion[0], found.insertion[1]] };
}

/** The matrix of a page at a plan scale, for showing before it is placed. */
export const matrixOfPlanScale = (denominator: number, at: readonly [number, number], rotation = 0, userUnit = 1): Matrix => matrixOfKnownScale({ denominator, userUnit, insertion: [at[0], at[1]], rotation });

/** The identity of the file and the page's size, on the definition. */
function referToPdf(document: CadDocument, definition: PdfUnderlayDefinition, pdf: UploadedPdf): void {
  definition.file = pdf.name;
  setKeyValues(document, definition, FILE_APP, { fileId: pdf.id, name: pdf.name, pageWidth: pdf.pageWidth, pageHeight: pdf.pageHeight });
}

/** The size of the page an underlay shows, in page units, from its definition's data; null when the drawing has none (another program's). */
export function pageSizeOf(underlay: PdfUnderlay): [number, number] | null {
  if (underlay.definition === null) return null;
  const values = readKeyValues(underlay.definition, FILE_APP);
  const [w, h] = [values.get('pageWidth'), values.get('pageHeight')];
  return typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0 ? [w, h] : null;
}

/** Places a page as AutoCAD's own underlay, in a block (model space by default); the PDF itself goes into the DWG's ZIP at export. */
/** `after` is given the new underlay before the command is made, to set what the place does not say (a pasted page's look). */
export function placeUnderlayPlan(document: CadDocument, pdf: UploadedPdf, place: UnderlayPlace, block: BlockRecord | null = document.modelSpace(), after?: (underlay: PdfUnderlay) => void): Command | PlanRefusal {
  if (block === null) return refuse('noBlock');
  if (!Number.isInteger(pdf.page) || pdf.page < 1 || !(pdf.pageWidth > 0) || !(pdf.pageHeight > 0)) return refuse('page');
  // A plan at 1:n is n metres of ground for a metre of paper; the drawing's unit says how many drawing units that is.
  const withUnit: UnderlayPlace = place.kind === 'scale' ? { ...place, metresPerDrawingUnit: place.metresPerDrawingUnit ?? 1 / unitsPerMetreOfDocument(document) } : place;
  const placed = underlayPlaceOf(withUnit, pdf.userUnit ?? 1);
  if (placed === null) return refuse('placement');
  return editDocument('PlaceUnderlay', document, () => {
    const underlay = addPdfUnderlay(document, block, pdf.name, String(pdf.page), new XYZ(placed.at[0], placed.at[1], 0), placed.scale);
    if (underlay === null || underlay.definition === null) return refuse('noUnderlayDictionary');
    underlay.rotation = placed.rotation;
    referToPdf(document, underlay.definition as PdfUnderlayDefinition, pdf);
    if (pdf.layersOff !== undefined && pdf.layersOff.length > 0) setKeyValues(document, underlay.definition, UNDERLAY_APP, { layersOff: pdf.layersOff.join('\n') });
    after?.(underlay);
    return null;
  });
}

/** One change of an underlay. */
export type UnderlayChange =
  | { readonly kind: 'move'; readonly by: readonly [number, number] }
  | { readonly kind: 'rotate'; readonly about: readonly [number, number]; readonly angle: number }
  | { readonly kind: 'scale'; readonly about: readonly [number, number]; readonly factor: number }
  | { readonly kind: 'planScale'; readonly denominator: number; readonly metresPerDrawingUnit?: number }
  | { readonly kind: 'clipRectangle'; readonly min: readonly [number, number]; readonly max: readonly [number, number] }
  | { readonly kind: 'clipShape'; readonly points: readonly (readonly [number, number])[] }
  | { readonly kind: 'clipOff' }
  | { readonly kind: 'fade'; readonly fade: number }
  | { readonly kind: 'contrast'; readonly contrast: number }
  | { readonly kind: 'monochrome'; readonly on: boolean }
  | { readonly kind: 'adjustForBackground'; readonly on: boolean }
  | { readonly kind: 'layersOff'; readonly layers: readonly string[] }
  | { readonly kind: 'replace'; readonly pdf: UploadedPdf };

const flag = (flags: number, bit: number, on: boolean): number => (on ? flags | bit : flags & ~bit);

/** The page's own plane (x right, y up, page units) of a world point, through the underlay's insertion, turn and scale. */
export function pagePointOf(underlay: Pick<PdfUnderlay, 'insertPoint' | 'rotation' | 'xScale' | 'yScale'>, world: readonly [number, number]): [number, number] {
  const [dx, dy] = [world[0] - underlay.insertPoint.x, world[1] - underlay.insertPoint.y];
  const [c, s] = [Math.cos(underlay.rotation), Math.sin(underlay.rotation)];
  return [(c * dx + s * dy) / underlay.xScale, (-s * dx + c * dy) / underlay.yScale];
}

/** The names of the PDF layers switched off. */
export function layersOffOf(underlay: PdfUnderlay): string[] {
  if (underlay.definition === null) return [];
  const text = readKeyValues(underlay.definition, UNDERLAY_APP).get('layersOff');
  return typeof text === 'string' && text !== '' ? text.split('\n') : [];
}

/** Applies a change to an underlay in place. */
export function changeUnderlay(document: CadDocument, underlay: PdfUnderlay, change: UnderlayChange): PlanRefusal | null {
  switch (change.kind) {
    case 'move':
      underlay.insertPoint = new XYZ(underlay.insertPoint.x + change.by[0], underlay.insertPoint.y + change.by[1], underlay.insertPoint.z);
      return null;
    case 'rotate': {
      const [c, s] = [Math.cos(change.angle), Math.sin(change.angle)];
      const [x, y] = [underlay.insertPoint.x - change.about[0], underlay.insertPoint.y - change.about[1]];
      underlay.insertPoint = new XYZ(change.about[0] + c * x - s * y, change.about[1] + s * x + c * y, underlay.insertPoint.z);
      underlay.rotation += change.angle;
      return null;
    }
    case 'scale': {
      const k = change.factor;
      if (!(k > 0) || !Number.isFinite(k)) return refuse('scale');
      underlay.insertPoint = new XYZ(change.about[0] + (underlay.insertPoint.x - change.about[0]) * k, change.about[1] + (underlay.insertPoint.y - change.about[1]) * k, underlay.insertPoint.z);
      [underlay.xScale, underlay.yScale, underlay.zScale] = [underlay.xScale * k, underlay.yScale * k, underlay.zScale * k];
      return null;
    }
    case 'planScale': {
      // The page's lower left corner (the insertion point) stays where it is; only the scale becomes that of a plan drawn at 1:n.
      const scale = change.denominator > 0 ? scaleOfKnownScale({ denominator: change.denominator, userUnit: 1, metresPerDrawingUnit: change.metresPerDrawingUnit ?? 1 / unitsPerMetreOfDocument(document) }) : 0;
      if (!(scale > 0)) return refuse('scale');
      [underlay.xScale, underlay.yScale, underlay.zScale] = [scale, scale, scale];
      return null;
    }
    case 'clipRectangle':
    case 'clipShape': {
      const world = change.kind === 'clipRectangle' ? [[change.min[0], change.min[1]], [change.max[0], change.max[1]]] : change.points;
      if (world.length < (change.kind === 'clipShape' ? 3 : 2)) return refuse('clip');
      const page = world.map((p) => pagePointOf(underlay, p as [number, number]));
      if (change.kind === 'clipRectangle') {
        const [a, b] = page;
        underlay.clipBoundaryVertices = [new XY(Math.min(a[0], b[0]), Math.min(a[1], b[1])), new XY(Math.max(a[0], b[0]), Math.max(a[1], b[1]))];
      } else {
        underlay.clipBoundaryVertices = page.map((p) => new XY(p[0], p[1]));
      }
      underlay.flags = underlay.flags | UnderlayDisplayFlags.ClippingOn;
      return null;
    }
    case 'clipOff':
      underlay.flags = underlay.flags & ~UnderlayDisplayFlags.ClippingOn;
      underlay.clipBoundaryVertices = [];
      return null;
    case 'fade':
      if (!(change.fade >= 0 && change.fade <= 80)) return refuse('range');
      underlay.fade = change.fade;
      return null;
    case 'contrast':
      if (!(change.contrast >= 20 && change.contrast <= 100)) return refuse('range');
      underlay.contrast = change.contrast;
      return null;
    case 'monochrome':
      underlay.flags = flag(underlay.flags, UnderlayDisplayFlags.Monochrome, change.on);
      return null;
    case 'adjustForBackground':
      underlay.flags = flag(underlay.flags, UnderlayDisplayFlags.AdjustForBackground, change.on);
      return null;
    case 'layersOff':
      if (underlay.definition === null) return refuse('noDefinition');
      setKeyValues(document, underlay.definition, UNDERLAY_APP, { layersOff: change.layers.length === 0 ? null : change.layers.join('\n') });
      return null;
    case 'replace':
      if (underlay.definition === null) return refuse('noDefinition');
      (underlay.definition as PdfUnderlayDefinition).page = String(change.pdf.page);
      referToPdf(document, underlay.definition as PdfUnderlayDefinition, change.pdf);
      return null;
  }
}

/** Changes an underlay, by its handle key, as one command. */
export function changeUnderlayPlan(document: CadDocument, handle: string, change: UnderlayChange): Command | PlanRefusal {
  const found = entityByKey(document, handle);
  if (found === null || !(found.entity instanceof PdfUnderlay)) return refuse('unknownUnderlay');
  const underlay = found.entity;
  return editDocument('ChangeUnderlay', document, () => changeUnderlay(document, underlay, change));
}
