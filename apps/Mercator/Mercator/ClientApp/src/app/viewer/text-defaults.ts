// What a text has before anyone sizes it (styles PRD D39), shared by the page's editor and the worker's entities so that what
// is edited is as tall as what is drawn.

/** A printed text's height in millimetres when its style has none (§5.18 of the main PRD: 2.5 mm on paper). */
export const DEFAULT_PRINTED_HEIGHT_MM = 2.5;

/** The drawing's scale n (1:n) when the page does not know it: D29's default. The worker's own is `DEFAULT_DRAWING_SCALE`. */
export const FALLBACK_SCALE = 500;

/** A printed height in drawing units: millimetres on paper at 1:`scale` (D29). */
export const printedHeight = (scale: number = FALLBACK_SCALE): number => (DEFAULT_PRINTED_HEIGHT_MM * scale) / 1000;
