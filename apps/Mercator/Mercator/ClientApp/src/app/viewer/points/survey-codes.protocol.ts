import type { PointDoubt, SurveyCodes } from '@mintplayer/mercator-cad';
import type { PolylineVertex } from '@mintplayer/mercator-core';
import type { PropertyChange, SelectedEntity } from '@mintplayer/mercator-snap';
import type { CodeFeatureRow } from '../../codes/code-rows';
import type { StyleUses } from '../styles/style-uses';
import type { PointLabelNames } from './point-label-names';

// The messages of the lines that are drawn from a survey's codes (docs/mercator_surveying_PRD.md D15 to D18).

/** A drawing's codes, with what a row says of its layer, colour, line style and symbol. */
export type FeatureCodes = SurveyCodes<CodeFeatureRow>;

/** Codes to draw with, and what of the user's style drawings their rows name: copied into the drawing on use. */
export interface CodesToDraw {
  readonly codes: FeatureCodes;
  readonly uses: StyleUses;
}

/** A change to what a point says: its code, that the problem its code has is none, or what it is in doubt of (an empty list: nothing). */
export interface CodeChange {
  readonly handle: string;
  readonly code?: string;
  readonly checked?: string;
  readonly doubts?: readonly PointDoubt[];
}

/** What drawing the lines does, or did. */
export interface CodesDrawn {
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
  readonly same: number;
  /** The points that got another symbol, layer or colour. */
  readonly points: number;
  /** Lines that were changed by hand: they are left alone. */
  readonly byHand: readonly SelectedEntity[];
  /** How many lines a hand erased: they are not drawn again. */
  readonly erased: number;
  /** The layers on which nothing may change: what belongs there is left as it is. */
  readonly locked: readonly string[];
}

export interface LineOutline {
  readonly vertices: readonly PolylineVertex[];
  readonly closed: boolean;
}

interface CodesRequest {
  readonly seq: number;
  /** The sketch, by its block record. */
  readonly owner: string;
  readonly draw: readonly CodesToDraw[];
  /** Also the lines that were changed or erased by hand. */
  readonly all: boolean;
  /** The user's current style, for what a code gives no layer. */
  readonly current: readonly PropertyChange[];
}

export type SurveyCodesViewRequest =
  /** What a redraw would do; nothing is changed. */
  | ({ readonly type: 'planCodes' } & CodesRequest)
  /** Draws the lines, as one undoable command. */
  | ({ readonly type: 'drawCodes'; readonly name: string; readonly pointLabels: PointLabelNames } & CodesRequest)
  | { readonly type: 'changeCodes'; readonly name: string; readonly changes: readonly CodeChange[]; readonly pointLabels: PointLabelNames };

export type SurveyCodesViewResponse =
  /** The codes the drawing keeps (D16): at its opening, and when they change. */
  | { readonly type: 'surveyCodes'; readonly codes: readonly FeatureCodes[] }
  /** `done` is null when it failed. The outlines are of the lines that come, of those that go or change, and of those that are left alone. */
  | { readonly type: 'codesPlanned'; readonly seq: number; readonly done: CodesDrawn | null; readonly add: readonly LineOutline[]; readonly remove: readonly LineOutline[]; readonly byHand: readonly LineOutline[] }
  | { readonly type: 'codesDrawn'; readonly seq: number; readonly done: CodesDrawn | null };
