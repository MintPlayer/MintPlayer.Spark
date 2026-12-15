import { boundaryLabels, diffLabels, type BoundaryLine, type LabelOptions, type LabelSpec } from '@mintplayer/mercator-annotate';
import { distance, type Vec2 } from '@mintplayer/mercator-core';

// Labels on a boundary, made again when the line changes (annotation PRD D7). The labels carry stable keys (`<line>:seg:<i>`,
// `<line>:corner:<i>`), so a changed line gives the same key to the same label; one that the user moved by hand keeps its place.

/** A label the drawing holds: its key, text and place, and the place it had when it was made (Mercator's xdata `labelAt`, proposed). */
export interface ExistingLabel {
  readonly key: string;
  readonly text: string;
  readonly at: Vec2;
  /** Where the label was put when it was made; null where the drawing does not say (a label made by hand: it is never moved). */
  readonly madeAt: Vec2 | null;
}

/** The xdata key (application `MERCATOR_ANNOT`) that stores the place a label was made at, as `x,y`. Proposed. */
export const LABEL_AT_KEY = 'labelAt';

/** The builder's options, and whether the lengths are put (a form can ask for the corner names only). */
export type LabelPlanOptions = LabelOptions & { readonly lengths?: boolean };

export interface LabelPlan {
  /** Labels to add: new keys. */
  readonly add: readonly LabelSpec[];
  /** Labels whose line changed: the text and, unless it was moved by hand, the place. */
  readonly update: readonly { readonly key: string; readonly spec: LabelSpec; readonly keepPlace: boolean }[];
  /** Labels of sides and corners that are gone. */
  readonly remove: readonly string[];
  /** The keys of the labels kept where the user put them. */
  readonly byHand: readonly string[];
}

/** Whether a label stands where the user put it, not where it was made. A tenth of a text height is within a click's reach. */
export function movedByHand(label: ExistingLabel, textHeight: number): boolean {
  return label.madeAt !== null && distance(label.at, label.madeAt) > 0.1 * textHeight;
}

/**
 * The plan to make a line's labels again: new ones added, the others updated, the ones of gone sides removed, and the ones the
 * user moved keep their place. The worker applies it with the line's own change as one command.
 */
export function planLabels(existing: readonly ExistingLabel[], line: BoundaryLine, options: LabelPlanOptions): LabelPlan {
  const next = boundaryLabels(line, options).filter((l) => options.lengths !== false || l.kind === 'corner');
  const mine = existing.filter((e) => e.key.startsWith(`${line.key}:`));
  const diff = diffLabels(mine, next);
  const byKey = new Map(mine.map((e) => [e.key, e]));
  const height = next[0]?.entity.height ?? 0;
  const byHand: string[] = [];
  const update = diff.update.map(({ key, spec }) => {
    const label = byKey.get(key);
    const keepPlace = label !== undefined && movedByHand(label, height);
    if (keepPlace) byHand.push(key);
    return { key, spec, keepPlace };
  });
  // A moved label of a side that is gone is removed all the same: it names nothing any more.
  return { add: diff.add, update, remove: diff.remove, byHand };
}

/** Every key a line's labels have now, for the worker's "labels of this line" lookup. */
export const labelKeysOf = (line: BoundaryLine, options: LabelPlanOptions): string[] => boundaryLabels(line, options).filter((l) => options.lengths !== false || l.kind === 'corner').map((l) => l.key);

/** What the labels dialog is given and answers (D7): the choices as data. */
export interface LabelDialogData {
  readonly lines: number;
  /** The scale n of 1:n and the current defaults. */
  readonly scale: number | null;
  readonly defaults: LabelFormOptions;
}

export interface LabelFormOptions {
  readonly lengths: boolean;
  readonly corners: boolean;
  readonly side: 'outside' | 'inside';
  readonly decimals: number;
  readonly textHeightMm: number;
  readonly decimalSeparator: string;
}

export const defaultLabelForm: LabelFormOptions = { lengths: true, corners: true, side: 'outside', decimals: 2, textHeightMm: 2.5, decimalSeparator: '.' };

/** The builder's options from the form and the drawing's scale. A form without lengths gives corners only (the builder labels both). */
export function labelOptionsOf(form: LabelFormOptions, scale: number, unitsPerMetre = 1): LabelPlanOptions {
  return {
    lengths: form.lengths,
    scale,
    unitsPerMetre,
    textHeightMm: form.textHeightMm,
    decimals: form.decimals,
    decimalSeparator: form.decimalSeparator,
    side: form.side,
    corners: form.corners,
  };
}

/** The xdata key (application `MERCATOR_ANNOT`) on a boundary line that keeps the options its labels were made with, as JSON. */
export const LABEL_OPTIONS_KEY = 'labelOptions';

/** The options as the line keeps them: plain values only (the text measurer of a test is not kept). */
export function labelOptionsToXData(options: LabelPlanOptions): string {
  const { textWidth: _textWidth, ...plain } = options;
  void _textWidth;
  return JSON.stringify(plain);
}

/** The options a line kept, or null when it kept none or what it kept is not options (a refresh then takes the default form). */
export function labelOptionsFromXData(text: string | undefined): LabelPlanOptions | null {
  if (text === undefined || text === '') return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return null;
    const scale = (value as { scale?: unknown }).scale;
    return typeof scale === 'number' && scale > 0 ? (value as LabelPlanOptions) : null;
  } catch {
    return null;
  }
}

/** The labels of a form: the lengths can be left out, and then the corner names only stay. */
export function labelsOfForm(line: BoundaryLine, form: LabelFormOptions, scale: number, unitsPerMetre = 1): LabelSpec[] {
  return boundaryLabels(line, labelOptionsOf(form, scale, unitsPerMetre)).filter((l) => form.lengths || l.kind === 'corner');
}
