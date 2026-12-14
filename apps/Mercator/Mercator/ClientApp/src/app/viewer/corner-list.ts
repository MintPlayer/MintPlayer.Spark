import { lengthFromUnit, lengthToUnit, type LengthScale } from '@mintplayer/mercator-core';
import { sameHeight } from '@mintplayer/mercator-snap';
import type { PropertyCorner } from './view.protocol';

// The Properties window's list of a polyline's corners (docs/mercator_leftovers_PRD.md D30): the text of a corner's place and
// height in the user's length unit, and the height a typed text means.

/** One row of the list. */
export interface CornerRow {
  /** The corner's number, from 1. */
  readonly number: number;
  readonly x: number;
  readonly y: number;
  readonly height: number | null;
  readonly linked: boolean;
}

export const cornerRows = (corners: readonly PropertyCorner[]): CornerRow[] => corners.map((corner, index) => ({ number: index + 1, ...corner }));

/** A length in the user's unit, with no float noise past the sixth decimal. */
export const cornerLength = (value: number, scale: LengthScale): string => String(Math.round(lengthToUnit(value, scale) * 1e6) / 1e6);

/** A corner's height as the list shows it: empty for none. */
export const cornerHeightText = (height: number | null, scale: LengthScale): string => (height === null ? '' : cornerLength(height, scale));

/** What a typed height means: none for an empty text, a height in drawing units, or null when the text is no number. */
export type TypedHeight = { readonly ok: true; readonly height: number | null } | { readonly ok: false };

export function typedHeight(text: string, scale: LengthScale): TypedHeight {
  const typed = text.trim();
  if (typed === '') return { ok: true, height: null };
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(typed)) return { ok: false };
  return { ok: true, height: lengthFromUnit(Number(typed.replace(',', '.')), scale) };
}

/**
 * The height to send for a typed text: undefined when nothing changes (the text is the height the corner has, or is no number),
 * so a commit that changes nothing makes no undo step.
 */
export function heightToSend(text: string, was: number | null, scale: LengthScale): { readonly height: number | null } | undefined {
  const typed = typedHeight(text, scale);
  if (!typed.ok || sameHeight(typed.height, was)) return undefined;
  return { height: typed.height };
}
