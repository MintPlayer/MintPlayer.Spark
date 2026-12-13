import type { Similarity } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { isPoint } from './command-session';
import type { ModifyCommand } from './modify-commands';
import type { SelectedEntity } from './selection';

// FITPOINTS: shapes are moved so that their points fall onto others (docs/mercator_surveying_PRD.md D21, D22, M7). The form and
// the prompts take turns: the form shows the pairs the numbers give and the fit they make; "Pick points" closes it, asks for
// more pairs on the drawing, and shows it again with everything that was filled in.

/** The form FITPOINTS asks, by the name the page knows it by. */
export const FIT_DIALOG = 'fitPoints';

/** How the shapes are fitted: moved and turned, with the scale computed or given, or stretched by an affine map. */
export type FitWay = 'helmert' | 'helmertScale' | 'helmertGiven' | 'affine';

/** What the form's fields hold, as typed: the form is shown again with them after the user picked points. */
export interface FitForm {
  readonly way: FitWay;
  /** The given scale, as typed. */
  readonly scale: string;
  /** The tolerance, as typed, in the user's unit. */
  readonly tolerance: string;
  /** The pairs the user left out, by their keys. */
  readonly unused: readonly string[];
}

/** A pair the user picked on the drawing: a point of the shapes and the place it goes to. */
export interface PickedPair {
  readonly from: Vec2;
  readonly to: Vec2;
}

/** What the form is about: the shapes, the pairs picked so far and the form as it was left. */
export interface FitDialogData {
  readonly shapes: readonly SelectedEntity[];
  readonly picked: readonly PickedPair[];
  readonly form: FitForm | null;
}

export type FitAnswer =
  | { readonly action: 'pick'; readonly form: FitForm }
  /** `worst` is the largest distance left over, written in the user's unit. */
  | { readonly action: 'apply'; readonly matrix: Similarity; readonly affine: boolean; readonly pairs: number; readonly worst: string };

const FIT_PICK_LINE = (from: Vec2, to: Vec2) => ({ kind: 'line' as const, from, to });

/** FITPOINTS: the shapes, then the form; pairs are picked between two showings of it. */
const fitPoints: ModifyCommand['run'] = async (io) => {
  const shapes = await io.select({ prompt: 'selectFitShapes' });
  if (shapes.length === 0) return;
  const picked: PickedPair[] = [];
  let form: FitForm | null = null;
  for (;;) {
    const data: FitDialogData = { shapes, picked: [...picked], form };
    const answer: FitAnswer | null = await io.dialog<FitAnswer>({ prompt: 'fitPoints', dialog: FIT_DIALOG, data });
    if (answer === null) return;
    if (answer.action === 'apply') {
      io.modify('fitPoints', shapes, { kind: 'transform', matrix: answer.matrix, copy: false, ...(answer.affine ? { affine: true as const } : {}) });
      io.say(`fitDone:${answer.pairs}:${answer.worst}`);
      return;
    }
    form = answer.form;
    for (;;) {
      const from = await io.point({ prompt: 'fitFrom', enter: true });
      if (!isPoint(from)) break;
      const to = await io.point({ prompt: 'fitTo', from, preview: (cursor) => [FIT_PICK_LINE(from, cursor)] });
      if (!isPoint(to)) break;
      picked.push({ from, to });
    }
  }
};

/** The fit command, as the registry takes it. */
export const FIT_COMMANDS: readonly ModifyCommand[] = [{ id: 'fitPoints', group: 'survey', aliases: [], run: fitPoints }];
