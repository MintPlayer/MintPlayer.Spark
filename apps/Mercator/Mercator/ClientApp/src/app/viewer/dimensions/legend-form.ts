import type { LegendItem, LegendKind } from '@mintplayer/mercator-annotate';

// The legend's form (annotation PRD D8, M11) as data: the items the drawing uses, each ticked or not, each with a name that can be changed.

/** What LEGEND gives its form (`table-commands.ts`). */
export interface LegendDialogData {
  readonly items: readonly LegendItem[];
  readonly scale: number | null;
  readonly unitsPerMetre: number;
}

/** What LEGEND takes back. */
export interface LegendAnswer {
  readonly items: readonly LegendItem[];
  readonly title: string;
  readonly textHeightMm: number;
}

export interface LegendChoice {
  readonly item: LegendItem;
  readonly on: boolean;
  /** The name as it is written now; empty falls back to the drawing's own name. */
  readonly name: string;
}

export interface LegendForm {
  readonly choices: readonly LegendChoice[];
  readonly title: string;
  readonly textHeightMm: number;
}

export const startLegend = (data: LegendDialogData): LegendForm => ({
  choices: data.items.map((item) => ({ item, on: true, name: item.name })),
  title: '',
  textHeightMm: 2.5,
});

const replaceAt = (form: LegendForm, index: number, patch: Partial<LegendChoice>): LegendForm => ({ ...form, choices: form.choices.map((c, i) => (i === index ? { ...c, ...patch } : c)) });

export const setOn = (form: LegendForm, index: number, on: boolean): LegendForm => replaceAt(form, index, { on });
export const setName = (form: LegendForm, index: number, name: string): LegendForm => replaceAt(form, index, { name });
export const setAll = (form: LegendForm, on: boolean): LegendForm => ({ ...form, choices: form.choices.map((c) => ({ ...c, on })) });

/** The name that is written: what was typed, or the drawing's name when nothing is. */
export const nameOf = (choice: LegendChoice): string => (choice.name.trim() === '' ? choice.item.name : choice.name.trim());

/** The answer: the ticked items, in the drawing's order, with their names. */
export function legendAnswer(form: LegendForm): LegendAnswer {
  return {
    items: form.choices.filter((c) => c.on).map((c) => ({ ...c.item, name: nameOf(c) })),
    title: form.title.trim(),
    textHeightMm: form.textHeightMm,
  };
}

export const legendKindKey = (kind: LegendKind): string => `app.legendKind_${kind}`;
