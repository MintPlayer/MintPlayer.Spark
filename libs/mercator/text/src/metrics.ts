/**
 * The height of a capital in the fonts that drawings ask for (annotation PRD D2, F5). A text height is the height of a capital
 * of the font that was asked for, and a free font that stands in for it is scaled by that number, not by its own: Liberation's
 * widths equal Arial's, but its capitals are 4 % lower (Courier New's are 15 % lower than Liberation Mono's).
 *
 * Where each number comes from: OS/2 `sCapHeight` of the fonts that Windows installs, read on 2026-12-14 (the files are read,
 * never copied), and the outline of the capital H, which has the same height in every font but Calibri (1300, six units more).
 * `unitsPerEm` is 2048 in all of them. Courier New Bold differs from Regular (1212); Arial Bold is one unit lower (1466).
 */
export const CAP_HEIGHT_UNITS = {
  /** Arial: sCapHeight 1467 of 2048, 0.7163 em. */
  arial: 1467,
  /** Times New Roman: 1356 of 2048, 0.6621 em. */
  timesNewRoman: 1356,
  /** Courier New: 1170 of 2048, 0.5713 em. */
  courierNew: 1170,
  /** Calibri: 1294 of 2048, 0.6318 em. */
  calibri: 1294,
  /** Verdana: 1489 of 2048, 0.7271 em. */
  verdana: 1489,
  /** Tahoma: 1489 of 2048, 0.7271 em. */
  tahoma: 1489,
} as const;

/** The em of all the fonts above, and of the Liberation and Carlito fonts that stand in for them. */
export const ASKED_UNITS_PER_EM = 2048;

/** The height of a capital as a part of the em, for a font in CAP_HEIGHT_UNITS. */
export const capHeightEm = (units: number): number => units / ASKED_UNITS_PER_EM;

/** A slanted stroke text and its widths: the evidence is in {@link STROKE_TEXT}. */
export const SINGLE_SPACING = 5 / 3;
