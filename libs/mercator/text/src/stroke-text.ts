/**
 * How `txt` and `italic` are drawn with Newstroke (annotation PRD D2, F5, M2). The drawings do not hold these fonts' letter widths
 * or their slant; the numbers below are the measurement. Evidence: see the comment at {@link STROKE_TEXT}.
 */
export interface StrokeTextLook {
  /** Newstroke's advances and shapes are multiplied by this, so that a text is as long as the original program drew it. */
  widthFactor: number;
  /** The same for the digits and the marks inside a number (. and ,), which are narrower than the letters. */
  numberFactor: number;
  /** The lean in radians. */
  oblique: number;
}

/**
 * MEASURED (M2's last item; annotation PRD D2). Two sources, which agree for `txt`.
 *
 * STORED (the AutoCAD family wrote these files, which is what a text should be as long as): 273 justified `txt` TEXT of 12 files
 * (3 of them one drawing in three copies), from the start point and alignment point, divided by height and the entity's width
 * factor. The earlier 0.83 and "digits 0.67" were an artefact: the 27 "digits only" texts were all ONE digit, whose right-justified
 * width reads 0.33 or 0.67 h and is no advance. With 2 or more digits (104 texts, 6 files) a digit is 0.83 h and a dot 0.43 h
 * (rms 0.32 h, the points sit on a grid of a sixth of a height); against Newstroke's advances the digit and dot strings come out
 * at 0.89 (97 distinct strings) and the strings with letters, 3 or more characters, at 1.03 (54 distinct strings, 10 files).
 * Every one of the 12 files carries AutoCAD, Map or Civil application ids (or a Geopus/Genius add-on on AutoCAD); the 5
 * drawings of the PDF test hold MTEXT only, so they carry no second point and cannot be compared text by text.
 *
 * DRAWN (Pythagoras' PDFs, 5 drawings fitted to 27 PDFs, 50 views): `txt` 132 texts (mostly digits): whole-text ink 0.970 of
 * Newstroke's (sd 0.031), 3 capital texts 1.03; the advance of a digit is 0.86 h (63 distinct strings, rms 0.06 h), which is
 * 0.91 of Newstroke's 0.95. So Pythagoras draws a `txt` digit within 3 % of the stored advance. The look is the angular plotter
 * font, upright, and Newstroke overlays it closely; capitals are 0.92 of the text height.
 *
 * `italic` (no stored evidence at all: Pythagoras MTEXT with `\Fitalic.shx`, no width code, style width 1, oblique 0): a single
 * stroke slanted font but NOT Newstroke slanted: rounded script-like forms (chamfer to Newstroke 0.14 h against 0.045 for `txt`),
 * stems lean 25.3 degrees (280 stems, p10/p90 24.0/25.7), capitals 0.93 h. Digits come out at 0.66 (225 texts, 1 drawing, sd 0.045,
 * with the lean counted), lower-case letters at 1.03 (15 texts, sd 0.010).
 *
 * Line spacing (5 multi-line MTEXT in the 5 drawings, thin): the two `italic` texts with 3 lines, one drawing, have a baseline pitch
 * of 1.92 h, which is 1.15 times 5/3 (49 measurements); the others are polluted by descenders and neighbours. Not applied.
 */
export const STROKE_TEXT: { txt: StrokeTextLook; italic: StrokeTextLook } = {
  txt: { widthFactor: 1.03, numberFactor: 0.9, oblique: 0 },
  italic: { widthFactor: 1.03, numberFactor: 0.66, oblique: (25.3 * Math.PI) / 180 },
};
