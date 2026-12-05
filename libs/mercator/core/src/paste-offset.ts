/**
 * The step of a paste into the drawing the shapes came from (D10, PRD §4.6): about 20 screen pixels, as a round
 * drawing distance. `pixelSize` is the size of one screen pixel in drawing units; the result is the nearest of 1, 2 and
 * 5 times a power of ten (a tie goes up). A size that is not a positive number gives 1.
 */
export function pasteOffset(pixelSize: number): number {
  if (!Number.isFinite(pixelSize) || pixelSize <= 0) return 1;
  const target = 20 * pixelSize;
  const exponent = Math.floor(Math.log10(target));
  const scale = 10 ** exponent;
  const mantissa = target / scale;
  let best = 1;
  for (const candidate of [1, 2, 5, 10]) {
    if (Math.abs(candidate - mantissa) <= Math.abs(best - mantissa)) best = candidate;
  }
  return Number((best * scale).toPrecision(12));
}
