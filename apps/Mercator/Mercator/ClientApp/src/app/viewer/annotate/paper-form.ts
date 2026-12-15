import { PAPER_SIZES, paperSides, paperSpec, type PaperSpec } from '@mintplayer/mercator-snap';
import { typedNumber } from './annotation-forms';

// The paper part of the sheet forms (annotation PRD D10): an A size, a length for the long sheet, and the orientation. The setup form
// starts from the paper the sheet has (`paperFormOf`) and answers no change while the user leaves it as it is (`paperAnswer`).

/** The choice of a size the list does not know (a sheet of another program): the sheet's own paper, kept as it is. */
export const OWN_SIZE = 'own';

/** What the form holds: the size chosen, the typed length (empty: the A size's own) and the orientation. */
export interface PaperForm {
  readonly size: string;
  readonly length: string;
  readonly landscape: boolean;
}

/** A new sheet starts on A3, landscape. */
export const DEFAULT_PAPER_FORM: PaperForm = { size: 'A3', length: '', landscape: true };

/** A paper sides as written in the form: whole millimetres without a tail. */
const mm = (value: number): string => String(Math.round(value * 100) / 100);

/** How far a side may be from an A size's and still be that size's (the sides are stored with two decimals). */
const TOLERANCE = 0.5;

/**
 * The form of a sheet's paper. An A size, alone or with a length, shows as itself (a long sheet is stored as a free size by its name
 * `User_...`, so its short side is matched to an A size's). A size no A size has shows as `own`.
 */
export function paperFormOf(paper: PaperSpec): PaperForm {
  if (paper.size !== null) return { size: paper.size.toUpperCase(), length: paper.length === null ? '' : mm(paper.length), landscape: paper.landscape };
  const [short, long] = [Math.min(paper.width, paper.height), Math.max(paper.width, paper.height)];
  const known = PAPER_SIZES.find((size) => Math.abs(size.width - short) <= TOLERANCE && long >= size.height - TOLERANCE);
  if (known === undefined) return { size: OWN_SIZE, length: '', landscape: paper.landscape };
  return { size: known.name, length: Math.abs(long - known.height) <= TOLERANCE ? '' : mm(long), landscape: paper.landscape };
}

/** The label of the `own` choice: the sides as the sheet lies. */
export function ownPaperLabel(paper: PaperSpec): string {
  const sides = paperSides({ ...paper, size: null, length: null });
  return sides === null ? '' : `${mm(sides[0])} x ${mm(sides[1])} mm`;
}

/** Why a length is refused: it is no number, or it is shorter than the A size's own long side. */
export type LengthRefusal = { readonly refused: 'number' } | { readonly refused: 'short'; readonly least: number };

/** The long side the form asks for in mm: null for the A size's own (empty), or a refusal. */
export function lengthOf(size: string, text: string): { readonly length: number | null } | LengthRefusal {
  if (text.trim() === '') return { length: null };
  const typed = typedNumber(text);
  if (typed === null || !(typed > 0)) return { refused: 'number' };
  const known = PAPER_SIZES.find((own) => own.name === size);
  if (known === undefined) return { length: null };
  if (typed < known.height) return { refused: 'short', least: known.height };
  // The A size's own length is no long sheet: the paper keeps its ISO name.
  return { length: typed === known.height ? null : typed };
}

/** The paper the form makes, or why it cannot: `own` is the sheet's own paper, which an `own` choice keeps (its orientation may change). */
export function paperAnswer(form: PaperForm, own: PaperSpec | null): { readonly paper: PaperSpec } | LengthRefusal {
  if (form.size === OWN_SIZE) return own === null ? { refused: 'number' } : { paper: { ...own, landscape: form.landscape } };
  const length = lengthOf(form.size, form.length);
  if ('refused' in length) return length;
  return { paper: paperSpec({ size: form.size, length: length.length, landscape: form.landscape }) };
}

/**
 * The setup form's answer: what changes in the sheet. Nothing, while the form is as it was filled from the sheet, so pressing OK
 * on an A1 sheet leaves it an A1 sheet.
 */
export function setupChanges(form: PaperForm, initial: PaperForm, own: PaperSpec | null): { readonly paper?: PaperSpec } | LengthRefusal {
  if (form.size === initial.size && form.length.trim() === initial.length.trim() && form.landscape === initial.landscape) return {};
  const made = paperAnswer(form, own);
  return 'refused' in made ? made : { paper: made.paper };
}
