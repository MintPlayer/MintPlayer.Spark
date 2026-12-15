import type { CoordinateColumn, CoordinateRow, CoordinateTableOptions } from '@mintplayer/mercator-annotate';
import type { CoordinateDialogAnswer } from '@mintplayer/mercator-snap';

// The form of the table of coordinates and of its CSV file (annotation PRD D8, M11) as data: the columns with their order, the decimals,
// and the answer the command wants. Pure; the dialog keeps a `CoordinateForm` in a signal.

/** What COORDTABLE and COORDCSV give their form (`table-commands.ts`). `csv` leaves out what only a drawn table has (title, text height). */
export interface CoordinateDialogData {
  readonly rows: readonly CoordinateRow[];
  /** The columns the rows can fill, in the order the form starts with. */
  readonly columns: readonly CoordinateColumn[];
  readonly scale: number | null;
  readonly csv?: boolean;
}

export interface ColumnChoice {
  readonly column: CoordinateColumn;
  readonly on: boolean;
}

export interface CoordinateForm {
  readonly columns: readonly ColumnChoice[];
  /** The decimals of X and Y, and of the height. */
  readonly decimalsXy: number;
  readonly decimalsZ: number;
  readonly decimalSeparator: string;
  readonly order: CoordinateTableOptions['order'];
  readonly title: string;
  readonly textHeightMm: number;
}

/** A column is on at the start when the rows have what it shows: no height column for points without heights, no code column without codes. */
export function startForm(data: CoordinateDialogData): CoordinateForm {
  const has = (column: CoordinateColumn): boolean => {
    if (column === 'z') return data.rows.some((r) => r.z !== undefined);
    if (column === 'code') return data.rows.some((r) => (r.code ?? '') !== '');
    return true;
  };
  return {
    columns: data.columns.map((column) => ({ column, on: has(column) })),
    decimalsXy: 2,
    decimalsZ: 2,
    decimalSeparator: '.',
    order: 'input',
    title: '',
    textHeightMm: 2.5,
  };
}

export const chosenColumns = (form: CoordinateForm): CoordinateColumn[] => form.columns.filter((c) => c.on).map((c) => c.column);

export function setColumn(form: CoordinateForm, column: CoordinateColumn, on: boolean): CoordinateForm {
  return { ...form, columns: form.columns.map((c) => (c.column === column ? { ...c, on } : c)) };
}

/** A column one place earlier (-1) or later (+1) in the table. */
export function moveColumn(form: CoordinateForm, column: CoordinateColumn, by: -1 | 1): CoordinateForm {
  const i = form.columns.findIndex((c) => c.column === column);
  const j = i + by;
  if (i < 0 || j < 0 || j >= form.columns.length) return form;
  const columns = [...form.columns];
  [columns[i], columns[j]] = [columns[j], columns[i]];
  return { ...form, columns };
}

/** The answer: what is ticked, in the order shown. Heights have their own decimals. */
export function answerOf(form: CoordinateForm): CoordinateDialogAnswer {
  return {
    columns: chosenColumns(form),
    decimals: { x: form.decimalsXy, y: form.decimalsXy, z: form.decimalsZ },
    decimalSeparator: form.decimalSeparator,
    order: form.order,
    title: form.title.trim(),
    textHeightMm: form.textHeightMm,
  };
}

/** The options a preview of the first rows needs. */
export const previewOptions = (form: CoordinateForm): Pick<CoordinateTableOptions, 'columns' | 'decimals' | 'decimalSeparator' | 'order'> => {
  const answer = answerOf(form);
  return { columns: answer.columns, decimals: answer.decimals, decimalSeparator: answer.decimalSeparator, order: answer.order };
};
