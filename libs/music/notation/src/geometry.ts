import type { Score, StaffInfo } from './score';

// Sizes and places. The unit is the drawing's own: a staff space is 10. The view multiplies by the zoom.

export const SPACE = 10;
/** The height of a five-line staff. */
export const STAFF_HEIGHT = 4 * SPACE;
/** Between two strings of a tab: a fret has to stand on its line. */
export const STRING_SPACE = 1.3 * SPACE;
export const TAB_FONT = 'bold 12px Arial, sans-serif';
/** The height of a staff, from its first line to its last. */
export const heightOf = ({ tab }: StaffInfo): number => (tab === null ? STAFF_HEIGHT : (tab.tuning.length - 1) * STRING_SPACE);
/** Where a string lies, the first one on top; 0 is above it, for a note that is on none. */
export const yOfString = (top: number, string: number): number => top + (string === 0 ? -0.8 * SPACE : (string - 1) * STRING_SPACE);
/** The height of one line of words. */
export const WORD_LINE = 2 * SPACE;
export const WORD_SIZE = 1.5 * SPACE;
export const WORD_FAMILY = 'Georgia, serif';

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
  /** The height of the words under each staff, below what `below` keeps free. */
  readonly words: readonly number[];
}

/** One line of music. */
export interface SystemLayout {
  readonly first: number;
  /** One past the last bar. */
  readonly end: number;
  readonly widths: readonly number[];
  /** Top line of every staff, from the system's own top. */
  readonly staffTops: readonly number[];
  /** Where the words under every staff begin. */
  readonly wordTops: readonly number[];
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

/** A syllable that was drawn. `y` counts from the system's top. */
export interface WordBox extends Box {
  readonly event: string;
  readonly bar: number;
  readonly staff: number;
  readonly line: number;
  /** Null when only one verse is written here. */
  readonly verse: number | null;
  readonly text: string;
}

export interface SystemGeometry {
  readonly bars: readonly BarGeometry[];
  readonly items: readonly Item[];
  readonly words: readonly WordBox[];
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
