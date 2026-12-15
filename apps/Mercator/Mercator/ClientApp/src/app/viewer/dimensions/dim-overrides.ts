import { defaultDimStyle, type DimStyle } from '@mintplayer/mercator-annotate';
import type { DimStyleField } from '@mintplayer/mercator-snap';

// The form of one dimension's own values (DIMOVERRIDE, annotation PRD D4, F10): what the command gives it and what it answers.

/**
 * What DIMOVERRIDE gives its form. `fields`, `scale` and `unitsPerMetre` come from the command as it is; `style` (the style of the
 * selected dimensions) and `overrides` (what they already hold of their own) are what the form needs to show what differs, and a
 * command that does not give them leaves the form to start from the default style with nothing marked.
 */
export interface DimOverridesData {
  readonly fields: readonly DimStyleField[];
  readonly scale: number | null;
  readonly unitsPerMetre: number;
  readonly style?: DimStyle;
  readonly overrides?: Partial<DimStyle>;
  /** How many dimensions are selected. */
  readonly count?: number;
}

/** The values the form starts with: the style, with the dimension's own values over it. */
export const startValues = (data: DimOverridesData): DimStyle => ({ ...(data.style ?? defaultDimStyle), ...(data.overrides ?? {}) });

/**
 * The answer, merged by the worker into the dimensions' overrides: each field that differs from the style, and each field the
 * dimensions overrode that now stands as in the style (it answers the style's own value, which is what takes it out of the override).
 * Nothing when nothing is own.
 */
export function overrideAnswer(data: DimOverridesData, values: DimStyle): Partial<DimStyle> {
  const base = data.style ?? defaultDimStyle;
  const answer: Record<string, unknown> = {};
  for (const { key } of data.fields) {
    if (values[key] !== base[key]) answer[key] = values[key];
    else if (data.overrides?.[key] !== undefined) answer[key] = base[key];
  }
  return answer as Partial<DimStyle>;
}
