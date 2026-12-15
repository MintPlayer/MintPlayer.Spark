/**
 * What the screen, the plot and the builder of dimensions share about text (annotation and plotting PRD D2 to D4). Lengths
 * in a font are in **text heights**: the height of a drawing's text is the height of a capital, so 1 is the top of an H.
 */

/** One outline: closed contours, filled with the non-zero rule. Or strokes: open lines, drawn with a pen. */
export interface GlyphShape {
  kind: 'outline' | 'stroke';
  /** M x y, L x y, Q cx cy x y, C c1x c1y c2x c2y x y, Z; in text heights, the origin on the baseline, y up. */
  commands: readonly GlyphCommand[];
}
export type GlyphCommand =
  | readonly ['M' | 'L', number, number]
  | readonly ['Q', number, number, number, number]
  | readonly ['C', number, number, number, number, number, number]
  | readonly ['Z'];

/** A font that is loaded and can be drawn with. The same font is the same object: atlases and PDF writers key on it. */
export interface Font {
  /** Stable, also between workers: `liberation-sans-bold`, `newstroke`, `user:<sha256>`. */
  readonly id: string;
  readonly kind: 'outline' | 'stroke';
  /** Its own name, for the list of replaced fonts and for a PDF. */
  readonly name: string;
  /** How far a text in it leans by itself, in radians: the stroke font standing in for `italic`. 0 for most. */
  readonly oblique: number;
  has(char: string): boolean;
  /** A character's advance in text heights; a character the font lacks takes its replacement's. */
  advance(char: string): number;
  /** A character's shape, or null for a space. A character the font lacks gives its replacement's: a box. */
  shape(char: string): GlyphShape | null;
  /** The file, to embed in a PDF: TrueType fonts only. `unitsPerHeight`: font units in one text height. */
  readonly file?: { readonly bytes: Uint8Array; readonly unitsPerHeight: number; glyphId(char: string): number };
  /** The distance between two baselines, in text heights, for a single-spaced multiline text. */
  readonly lineSpacing: number;
  /** How far below the baseline the letters with tails reach, in text heights (added by the text library; 0.3 when unset). */
  readonly descent?: number;
}

/** What a text asks for: a STYLE record's font file or typeface, or an MTEXT's `\f` or `\F` code. */
export interface FontRequest {
  /** `arial.ttf`, `txt.shx`, `Times New Roman`, or '' for a style without a font. */
  name: string;
  bigFont?: string;
  bold?: boolean;
  italic?: boolean;
}

/** A font that was asked for and another one that stands in for it. */
export interface ReplacedFont {
  asked: string;
  used: string;
  /** Its widths are those of the asked one, so texts keep their length. */
  sameWidths: boolean;
}

/**
 * The fonts a drawing is drawn with. Asking never waits: a font that isn't loaded gives its stand-in and starts loading,
 * and `onChange` says that texts must be laid out again. {@link FontSet.ready} waits, for a plot.
 */
export interface FontSet {
  font(request: FontRequest): Font;
  /** Loads what the requests need. */
  ready(requests: Iterable<FontRequest>): Promise<void>;
  /** What was asked for so far and is replaced. */
  readonly replaced: readonly ReplacedFont[];
  onChange(listener: () => void): () => void;
}

/** Colour of a part of a formatted text: a true colour as 0xRRGGBB, a colour index, or undefined for the text's own. */
export type RunColor = { rgb: number } | { index: number } | undefined;

/** A character in its place. Text coordinates: the origin is the text's anchor, x runs along the line, y up, in drawing units. */
export interface PlacedGlyph {
  char: string;
  font: Font;
  /** The pen position on the baseline. */
  x: number;
  y: number;
  /** The text height here, in drawing units. */
  height: number;
  /** The width factor. */
  width: number;
  /** The lean in radians: the style's and the code's, the font's own included. */
  oblique: number;
  /** The advance to the next character, in drawing units. */
  advance: number;
  color: RunColor;
  /**
   * Added by the text library. True when the shape is mirrored left to right about the pen position (TEXT's backward flag):
   * x is the pen position, the glyph runs to the left of it and `advance` is negative.
   */
  backward?: boolean;
  /** Added by the text library. True when the shape is mirrored about the baseline (TEXT's upside-down flag). */
  upsideDown?: boolean;
}

/** A line of a text: under, over or through it, a fraction's bar, a frame. Text coordinates. */
export interface TextRule {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: RunColor;
}

/** A text laid out. Empty text has no glyphs and a box without size. */
export interface TextLayout {
  glyphs: readonly PlacedGlyph[];
  rules: readonly TextRule[];
  /** The box around it, in text coordinates: [minX, minY, maxX, maxY], by heights and advances, not by ink. */
  box: readonly [number, number, number, number];
  /** Its width and height as DXF's groups 42 and 43 give them. */
  width: number;
  height: number;
  lines: number;
}

/** The text style an entity names, as the layout needs it. */
export interface TextStyleInfo {
  font: FontRequest;
  width: number;
  oblique: number;
  backward: boolean;
  upsideDown: boolean;
}

/** A single line of text: TEXT, ATTRIB, ATTDEF. DXF's alignment codes; `length` is the distance between the points of Aligned and Fit. */
export interface LineTextInput {
  value: string;
  height: number;
  width: number;
  oblique: number;
  horizontal: 'left' | 'center' | 'right' | 'aligned' | 'middle' | 'fit';
  vertical: 'baseline' | 'bottom' | 'middle' | 'top';
  length?: number;
  style: TextStyleInfo;
}

/** A formatted text: MTEXT, a table's cell, a multileader's text, a dimension's text. */
export interface RichTextInput {
  /** With its codes, as the file has it. */
  value: string;
  height: number;
  /** The width it wraps at; 0 for none. */
  boxWidth: number;
  /** 1 to 9: top left, top centre, ... bottom right. */
  attachment: number;
  /** The line spacing factor, and whether it is exact or at least. */
  lineSpacing: number;
  exactSpacing: boolean;
  style: TextStyleInfo;
  columns?: { count: number; width: number; gutter: number; heights: readonly number[] };
}

export interface TextEngine {
  line(input: LineTextInput): TextLayout;
  rich(input: RichTextInput): TextLayout;
}
