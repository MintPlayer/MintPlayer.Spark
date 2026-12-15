import { dimensionTextParts, effectiveStyle, typedNumbers, type DimensionData, type TypedNumber, type TypedNumberOptions } from '@mintplayer/mercator-annotate';
import type { Vec2 } from '@mintplayer/mercator-core';

// The panel of typed numbers (annotation PRD D23) as data: rows for the page to list, the mark on the screen as data for an overlay
// (never written into the drawing, never plotted), and the two things a user does with rows: "it is meant this way" and
// "use the measured length", for one row or several.

/** One row of the panel. The id is the dimension's handle; a click zooms to `at`. */
export interface TypedNumberRow {
  readonly id: string;
  /** The typed text and the measured text, as the dimension would show them. */
  readonly typed: string;
  readonly measured: string;
  /** typed - measured, in the typed number's unit. */
  readonly difference: number;
  /** The decimals of the typed number, to write the difference. */
  readonly decimals: number;
  readonly unit: string;
  /** Differs by more than its own rounding, so it has a mark unless it is settled. */
  readonly differs: boolean;
  readonly settled: boolean;
  /** Has a mark on the screen: differs and is not settled. */
  readonly marked: boolean;
  /** Where the click zooms to: the text of the dimension. */
  readonly at: Vec2;
}

/** The dimensions with a typed number as rows, the ones that differ first, the biggest difference at the top (D23). */
export function typedNumberRows(dimensions: readonly DimensionData[], options: TypedNumberOptions = {}): TypedNumberRow[] {
  return typedNumbers(dimensions, options).map((t) => {
    const d = dimensions[t.index];
    const measured = dimensionTextParts({ ...d, text: '' }, effectiveStyle(d)).text;
    return {
      id: t.id,
      typed: t.text,
      measured,
      difference: t.difference,
      decimals: t.decimals,
      unit: t.unit,
      differs: !t.withinRounding,
      settled: t.settled,
      marked: !t.withinRounding && !t.settled,
      at: [d.textMiddlePoint[0], d.textMiddlePoint[1]],
    };
  });
}

/** The marks for an overlay: where, and by how much. Nothing is added to the drawing; the page draws them over it. */
export interface TypedNumberMark {
  readonly id: string;
  readonly at: Vec2;
  readonly difference: number;
}

export const typedNumberMarks = (rows: readonly TypedNumberRow[]): TypedNumberMark[] => rows.filter((r) => r.marked).map((r) => ({ id: r.id, at: r.at, difference: r.difference }));

export type TypedMode = 'settle' | 'unsettle' | 'measured';

/**
 * What a row does to its dimension. "It is meant this way" (`settle`) keeps the typed number and takes the mark away; the flag is
 * stored in the drawing (xdata `typedSettled`). "Use the measured length" (`measured`) takes the typed text away, so the
 * dimension shows its measured value and leaves the list. `unsettle` takes the flag back.
 */
export function applyTypedMode(d: DimensionData, mode: TypedMode): DimensionData {
  switch (mode) {
    case 'settle':
      return d.typedSettled === true ? d : { ...d, typedSettled: true };
    case 'unsettle':
      return d.typedSettled === true ? { ...d, typedSettled: undefined } : d;
    case 'measured':
      return { ...d, text: '', typedSettled: undefined };
  }
}

/** The dimensions an action on rows touches, by id: the ones in the list given and no others. */
export function dimensionsForRows(dimensions: readonly DimensionData[], ids: ReadonlySet<string>): DimensionData[] {
  return dimensions.filter((d, i) => ids.has(d.id ?? String(i)));
}

/** How many rows the check before plotting counts (D12). */
export const unsettledRows = (rows: readonly TypedNumberRow[]): number => rows.filter((r) => r.marked).length;

export type { TypedNumber };
