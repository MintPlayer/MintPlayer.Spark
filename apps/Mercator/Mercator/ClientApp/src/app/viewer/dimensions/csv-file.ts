// The CSV of a table of coordinates as a file to save (annotation PRD D8, surveying PRD F5). The text itself is made by `coordinatesCsv`
// in the command library; this only hands it to the browser, and shows the first lines before.

/** A byte order mark makes Excel read the file as UTF-8: a name with an accent stays one. */
export const csvFileText = (csv: string): string => `﻿${csv}`;

/** The first lines of a CSV text, for the form to show; the header counts as one. */
export const csvHead = (csv: string, lines: number): string[] => csv.split(/\r?\n/).filter((line) => line !== '').slice(0, lines);

/** The separator the CSV uses: the first of a semicolon, a comma or a tab that its header line holds. */
export function csvSeparatorOf(csv: string): ',' | ';' | null {
  const header = csv.split(/\r?\n/, 1)[0] ?? '';
  return header.includes(';') ? ';' : header.includes(',') ? ',' : null;
}

/** Hands the text to the browser as a file to save. */
export function saveCsv(csv: string, name: string): void {
  const url = URL.createObjectURL(new Blob([csvFileText(csv)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
