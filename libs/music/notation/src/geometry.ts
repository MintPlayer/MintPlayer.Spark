import type { Score } from './score';

// Sizes and places. The unit is the drawing's own: a staff space is 10. The view multiplies by the zoom.

export const SPACE = 10;
/** The height of a five-line staff. */
export const STAFF_HEIGHT = 4 * SPACE;

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** What one bar needs. */
export interface Measurement {
  /** Smallest width in the middle of a line. */
  readonly width: number;
  /** What it needs more at the start of one: the clef and the key. */
  readonly startExtra: number;
  /** Room above the top line and below the bottom line, per staff. */
  readonly above: readonly number[];
  readonly below: readonly number[];
}

/** One line of music. */
export interface SystemLayout {
  readonly first: number;
  /** One past the last bar. */
  readonly end: number;
  readonly widths: readonly number[];
  /** Top line of every staff, from the system's own top. */
  readonly staffTops: readonly number[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type ItemKind = 'head' | 'rest' | 'barline' | 'clef' | 'key' | 'meter';

/** Something drawn that a pointer can be over. `y` counts from the system's top. */
export interface Item extends Box {
  readonly kind: ItemKind;
  readonly bar: number;
  readonly staff: number;
  readonly voice: number;
  readonly event: string | null;
  /** Its place in the stored chord. */
  readonly head: number;
  /** In whole notes from the start of the bar. */
  readonly time: number;
  /** The place of the glyph among the voice's glyphs in the bar. */
  readonly glyph: number;
}

export interface Anchor {
  /** In whole notes from the start of the bar. */
  readonly time: number;
  readonly x: number;
}

export interface BarGeometry {
  readonly bar: number;
  readonly x: number;
  readonly width: number;
  readonly noteStartX: number;
  readonly noteEndX: number;
  /** Where the moments of the bar lie, from left to right. */
  readonly anchors: readonly Anchor[];
}

export interface SystemGeometry {
  readonly bars: readonly BarGeometry[];
  readonly items: readonly Item[];
}

/** The colours of the drawing itself. */
export interface Ink {
  readonly ink: string;
  readonly staffLine: string;
}

/**
 * Draws with a music engraving library (PRD D17). Everything else in this package is our own, so another library can take its
 * place here.
 */
export interface Engraver {
  measure(score: Score, bar: number): Measurement;
  /** Draws one line at y 0 and says where everything came to stand. */
  engrave(score: Score, system: SystemLayout, context: CanvasRenderingContext2D | SvgTarget, ink: Ink): SystemGeometry;
}

/** An element the engraver puts an SVG into. */
export interface SvgTarget {
  readonly element: HTMLDivElement;
  readonly width: number;
  readonly height: number;
  readonly zoom: number;
}
