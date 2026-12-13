import type { Draft, SkippedShapes } from '@mintplayer/mercator-cad';
import type { PastePlan, SelectedEntity } from '@mintplayer/mercator-snap';
import type { AmbiguousNumber, NumberedPair } from '@mintplayer/mercator-survey';

// The messages of fitting onto points and of paste special (docs/mercator_surveying_PRD.md D21, D31).

/** What the form of FITPOINTS asks of the drawing: the survey points of the shapes that another point of the drawing has the number of. */
export interface FitCandidates {
  readonly pairs: readonly NumberedPair[];
  /** Numbers on more than one point, on a side: named in the form, not guessed. */
  readonly ambiguous: readonly AmbiguousNumber[];
  /** The survey points that have a number among the shapes. */
  readonly points: number;
}

/** A survey point on the clipboard, or a point of the drawing that has the number of one. */
export interface ClipboardPoint {
  readonly number: string;
  readonly x: number;
  readonly y: number;
  readonly height: number | null;
}

/** What the form of paste special knows of the clipboard. */
export interface PasteInfo {
  readonly count: number;
  /** The survey points that have a number. */
  readonly points: readonly ClipboardPoint[];
  /** The points of the drawing whose number a point on the clipboard has. */
  readonly targets: readonly ClipboardPoint[];
}

export type FitViewRequest =
  | { type: 'fitCandidates'; seq: number; entities: SelectedEntity[] }
  | { type: 'pasteInfo'; seq: number }
  /** The clipboard pasted by a plan: the shapes' changes and their place. Answered by `edited` and `shapesPasted`. */
  | { type: 'pasteSpecial'; seq: number; owner: string; name: string; plan: PastePlan }
  /** What that paste would put down, as outlines that follow the cursor: nothing is recorded. A refused one answers `shapesPasted`. */
  | { type: 'pastePreview'; seq: number; owner: string; plan: PastePlan };

export type FitViewResponse =
  | { type: 'fitCandidates'; seq: number; candidates: FitCandidates }
  | { type: 'pasteInfo'; seq: number; info: PasteInfo | null }
  /** `count` is how many shapes a paste would put down; `skipped` what it would leave out. */
  | { type: 'pastePreview'; seq: number; count: number; drafts: Draft[]; skipped: SkippedShapes[] };
