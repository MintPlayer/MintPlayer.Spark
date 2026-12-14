/**
 * How `txt` and `italic` are drawn with Newstroke (annotation PRD D2, F5, M2). The drawings do not hold these fonts' letter widths
 * or their slant; the numbers below are the measurement. Evidence: see the comment at {@link STROKE_TEXT}.
 */
export interface StrokeTextLook {
  /** Newstroke's advances and shapes are multiplied by this, so that a text is as long as the original program drew it. */
  widthFactor: number;
  /** The lean in radians. */
  oblique: number;
}

/**
 * NOT MEASURED (M2's last item; annotation PRD D2). The Pythagoras PDFs do draw `txt` and `italic` as strokes (30 PDFs match 5
 * DWGs), but the corpus probe recorded no insertion points, so a text's strokes in the PDF cannot be found without re-reading the
 * DWGs and fitting their coordinates to the PDF's. That is a job of its own; until it is done these are the spike's numbers: a
 * single factor of 0.83 (284 justified `txt` texts of 12 files, median error 13 %), and the
 * 15 degrees that AutoCAD gives an oblique text by convention.
 */
export const STROKE_TEXT: { txt: StrokeTextLook; italic: StrokeTextLook } = {
  txt: { widthFactor: 0.83, oblique: 0 },
  italic: { widthFactor: 0.83, oblique: (15 * Math.PI) / 180 },
};
