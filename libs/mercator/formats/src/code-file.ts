// What another program's code file says (docs/mercator_surveying_PRD.md D14): the codes of a survey, the words that start, end
// or close a line, and the symbols and line styles they are drawn with. `fxl.ts` and `cdf.ts` read the two formats there are.

export type CodeFeatureKind = 'Point' | 'Line' | 'Area';

export type CodeLineAction = 'Start' | 'End' | 'Close' | 'ArcPoint' | 'ArcStart' | 'ArcEnd';

export interface CodeFeature {
  readonly code: string;
  /** Empty when the file gives it none. */
  readonly name: string;
  readonly kind: CodeFeatureKind;
  readonly layer: string | null;
  /** `#rrggbb`; black is also the program's own black on white. Null when the file doesn't say. */
  readonly color: string | null;
  /** In millimetres on paper. */
  readonly lineWeight: number | null;
  /** A name of the file's `items`, or `group$name` of a library the file only refers to. Null is a solid line. */
  readonly lineStyle: string | null;
  /** As `lineStyle`; null is no symbol. */
  readonly symbol: string | null;
  /** How many times its own size the symbol is drawn. */
  readonly symbolSize: number | null;
}

export interface CodeWord {
  readonly word: string;
  readonly action: CodeLineAction;
}

type Point = readonly [number, number];

/** A stroke of an item, in metres and radians, an arc counter-clockwise from `start` to `end`. Its shape is a `Draft` of the CAD library. */
export type CodeStroke =
  | { readonly kind: 'line'; readonly from: Point; readonly to: Point }
  | { readonly kind: 'circle'; readonly center: Point; readonly radius: number }
  | { readonly kind: 'arc'; readonly center: Point; readonly radius: number; readonly start: number; readonly end: number };

/** A symbol or a line style the file draws itself. */
export interface CodeItem {
  readonly name: string;
  readonly kind: 'symbol' | 'lineStyle';
  readonly strokes: readonly { readonly draft: CodeStroke; /** 0xRRGGBB, or null for the feature's colour. */ readonly color: number | null }[];
  /** How long a line style is before it repeats, from the origin along x. 0 for a symbol, whose place is the origin. */
  readonly length: number;
}

/** What a file had that a code library doesn't hold. */
export type CodeNoteKind =
  /** Words whose action there is none for: perpendiculars, parallels, rectangles. */
  | 'words'
  /** Codes that are in the file twice: the first counts. */
  | 'duplicate'
  /** Codes with a space in them, or none at all: left out. */
  | 'unreadable'
  /** Codes that draw nothing: left out. */
  | 'nothingDrawn'
  /** Codes of a rectangle, a text or a point inside a line: they come in as points. */
  | 'asPoint'
  /** Codes whose symbol or line style is a number of the program's own. */
  | 'ownStyle'
  /** Symbols and line styles that are not in the file. */
  | 'missingItem'
  /** Line styles the program draws once along the whole line: here they repeat. */
  | 'stretched'
  /** Symbols drawn far from their insertion point: they are centred on it. */
  | 'strayed'
  /** Colours without a value we know. */
  | 'colour'
  /** Codes whose symbol takes its size from what the surveyor typed. */
  | 'symbolSize'
  /** Codes that ask the surveyor for more than a word: a kind of tree, a photo. */
  | 'attributes'
  /** Codes with texts beside them. */
  | 'labels'
  /** Codes of a filled area. */
  | 'fill';

export interface CodeNote {
  readonly kind: CodeNoteKind;
  readonly of: readonly string[];
}

export interface CodeFile {
  /** `Spaced`: `ml s`. `Glued`: `mls`. */
  readonly writing: 'Spaced' | 'Glued';
  readonly features: readonly CodeFeature[];
  readonly words: readonly CodeWord[];
  /** The symbols and line styles the codes use, and no others. */
  readonly items: readonly CodeItem[];
  readonly notes: readonly CodeNote[];
}

/**
 * Tells whether two files say the same (docs/mercator_field_data_PRD.md D3): a hash of what was read of them, and not of their bytes. Real files with
 * the same codes differ in their indents, and two real files with one name differ in their codes.
 */
export async function codeFileFingerprint({ writing, features, words, items }: CodeFile): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([writing, features, words, items])));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Collects the notes of a file, each thing once, in the order it was met. */
export class CodeNotes {
  private readonly found = new Map<CodeNoteKind, Set<string>>();

  add(kind: CodeNoteKind, of: string): void {
    const set = this.found.get(kind);
    if (set === undefined) this.found.set(kind, new Set([of]));
    else set.add(of);
  }

  all(): CodeNote[] {
    return [...this.found].map(([kind, of]) => ({ kind, of: [...of] }));
  }
}

/** The codes that can be used: each once, ignoring case, and none with a space in it. */
export function usableCodes(features: readonly CodeFeature[], notes: CodeNotes): CodeFeature[] {
  const seen = new Set<string>();
  return features.filter(({ code }) => {
    if (code === '' || /\s/u.test(code)) {
      notes.add('unreadable', code);
      return false;
    }
    if (seen.has(code.toLowerCase())) {
      notes.add('duplicate', code);
      return false;
    }
    seen.add(code.toLowerCase());
    return true;
  });
}

/** The words, each once; a word the file gives two actions keeps the first. */
export function usableWords(words: readonly CodeWord[], notes: CodeNotes): CodeWord[] {
  const seen = new Set<string>();
  return words.filter(({ word }) => {
    if (word === '' || /\s/u.test(word) || seen.has(word.toLowerCase())) {
      notes.add('words', word);
      return false;
    }
    seen.add(word.toLowerCase());
    return true;
  });
}
