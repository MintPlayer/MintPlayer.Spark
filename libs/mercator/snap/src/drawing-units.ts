import { drawingUnitOf } from '@mintplayer/mercator-core';

// The drawing's unit and what is made of it (annotation PRD D1, D9, D17, D26; styles PRD D23): one place that says how many drawing units
// a metre is, and what follows from it. Everything that turns a size on paper (millimetres), a scale (1:n), a picture's pixels or a
// PDF's page units into drawing units goes through here, so a drawing in millimetres, centimetres or feet gets the same plan as one in
// metres. A drawing without a unit (`$INSUNITS` 0) is taken as metres, as the strip and the line tools take it (`drawingUnitOf`).

/** Drawing units in one metre, from `$INSUNITS` (1 for metres and for a drawing without a unit, 1000 for millimetres, about 3.28 for feet). */
export function unitsPerMetreOf(insUnits: number): number {
  return 1 / drawingUnitOf(insUnits).metresPerUnit;
}

/** Drawing units that one millimetre of paper stands for at 1:1: what a view's scale and a text's paper height multiply by n. */
export const paperUnitOf = (insUnits: number): number => unitsPerMetreOf(insUnits) / 1000;

/** Drawing units in a metre, for a document whose header is loaded. */
export const unitsPerMetreOfDocument = (document: { readonly header: { readonly insUnits: number } }): number => unitsPerMetreOf(document.header.insUnits);

/** Drawing units that one millimetre of paper stands for at 1:1, for a document. */
export const paperUnitOfDocument = (document: { readonly header: { readonly insUnits: number } }): number => paperUnitOf(document.header.insUnits);

/** A size on paper in millimetres, at the scale 1:n, in drawing units. */
export const paperToDrawing = (mm: number, scale: number, unitsPerMetre = 1): number => (mm * scale * unitsPerMetre) / 1000;

/** A size in drawing units at the scale 1:n, in millimetres on paper. */
export const drawingToPaper = (size: number, scale: number, unitsPerMetre = 1): number => (size * 1000) / (scale * unitsPerMetre);

/** The size of one pixel of a picture of `dpi` dots per inch, as it is on the ground at 1:1 (a printed picture at its own size), in drawing units. */
export const pixelSizeOfDpi = (dpi: number, unitsPerMetre = 1): number => (0.0254 / dpi) * unitsPerMetre;
