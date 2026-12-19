import type { CadRecords } from '@mintplayer/mercator-cad';

// A drawing's references to other documents (docs/mercator_pcb_PRD.md §5.8 J5, J7, D22): a block that shows another document's content
// read-only, kept up to date, as AutoCAD's XREF is. The page reads the source (the server never reads content, D32) and the worker,
// which holds the drawing, makes the block's copy from the source's records.

/** The document a link copies from: its id, its name when the link was made, and when it was last changed (ISO 8601). */
export interface LinkSource {
  readonly id: string;
  readonly name: string;
  readonly modified: string;
}

/** A board of a design, as the page names it: empty for the only one there is. */
export interface LinkedBoard {
  readonly id: number;
  readonly name: string;
}

/** What a reference shows of a PCB design: the board's outline, holes and connectors (J4's `board` preset). */
export const BOARD_REFERENCE_PRESET = 'board';

export type LinkOp =
  /**
   * XREF: a reference of `source` (its records as the page read them) at the drawing's origin: a drawing's `layers`, or a design's `preset` of each
   * of `boards`. One that would lie on another reference goes beside it (docs/mercator_multi_board_PRD.md D21).
   */
  | { readonly op: 'attach'; readonly source: LinkSource; readonly layers: readonly string[]; readonly preset: string; readonly boards: readonly LinkedBoard[]; readonly records: CadRecords }
  /**
   * The reference copied again from its source as it is now, at the source's `modified` time. `later` says the source was changed after
   * this drawing: it decides who gives way when a tied shape and its connector were both moved (command UI PRD D57). `boards`: a design's
   * boards as they are named now.
   */
  | { readonly op: 'update'; readonly sourceId: string; readonly modified: string; readonly later: boolean; readonly boards: readonly LinkedBoard[]; readonly records: CadRecords }
  /** The reference takes no update while frozen. `block` is the reference's (hex). */
  | { readonly op: 'freeze'; readonly block: string; readonly frozen: boolean }
  /** The reference let go: its block becomes a plain block of the drawing's own, which INSERT may place and BEDIT edit. */
  | { readonly op: 'detach'; readonly block: string }
  /** TIE: a shape of the drawing tied to an anchor of a reference (a board's connector), at the offset they have now. */
  | { readonly op: 'tie'; readonly block: string; readonly anchor: string; readonly shape: string };

/** The modification that carries them. */
export interface LinkChange {
  readonly kind: 'link';
  readonly op: LinkOp;
}
