/**
 * A point symbol as AutoCAD's `$PDMODE` describes it (D16): a figure, in a circle, a square, both or neither. Its size
 * is not the drawing's `$PDSIZE`: a point symbol has one fixed size on screen (Q24), `POINT_SIZE_REM`.
 */
export interface PointSymbol {
  /** 0 a dot, 1 nothing, 2 a plus, 3 a cross, 4 a tick upward. */
  figure: 0 | 1 | 2 | 3 | 4;
  circle: boolean;
  square: boolean;
}

/** The size of a point symbol on screen (D16, Q24): the same at every scale, and on paper. */
export const POINT_SIZE_REM = 0.25;

/** `$PDMODE` 0, a dot: what a drawing without the variable shows. */
export const DOT: PointSymbol = { figure: 0, circle: false, square: false };

/**
 * The symbol of a `$PDMODE`: its figure plus 32 for a circle and 64 for a square. AutoCAD takes 0–4, 32–36, 64–68 and
 * 96–100 only; any other value draws a dot.
 */
export function pointSymbolOf(mode: number): PointSymbol {
  const figure = mode & 31;
  if (!Number.isInteger(mode) || mode < 0 || mode > 127 || figure > 4) return { ...DOT };
  return { figure: figure as PointSymbol['figure'], circle: (mode & 32) !== 0, square: (mode & 64) !== 0 };
}

/** A size in rem as device pixels: the page's root font size times its device pixel ratio. */
export function pointSizeInPixels(rootFontPx: number, devicePixelRatio: number, rem = POINT_SIZE_REM): number {
  return rem * rootFontPx * devicePixelRatio;
}

/** A point symbol in device pixels at a browser's default 16-pixel root font and one device pixel per CSS pixel. */
export const DEFAULT_POINT_SIZE = pointSizeInPixels(16, 1);
