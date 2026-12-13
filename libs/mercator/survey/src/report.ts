// What a computation shows its work in (docs/mercator_surveying_PRD.md D22): one report, saved as text or as HTML. Whoever makes it
// gives the texts and the written numbers, so a report knows no language and no unit.

export interface ReportColumn {
  readonly label: string;
  /** Numbers stand to the right, under each other. */
  readonly right?: boolean;
}

export interface ReportTable {
  readonly title: string;
  readonly columns: readonly ReportColumn[];
  readonly rows: readonly (readonly string[])[];
}

export interface Report {
  readonly title: string;
  /** What holds for the whole computation: the drawing, the date, the coordinate system, the result. */
  readonly facts: readonly (readonly [label: string, value: string])[];
  readonly tables: readonly ReportTable[];
  readonly remarks: readonly string[];
}

const widest = (texts: readonly string[]): number => Math.max(0, ...texts.map((text) => text.length));

/** The report as plain text: the columns of a table stand under each other in a font of one width. */
export function reportText({ title, facts, tables, remarks }: Report): string {
  const blocks: string[] = [`${title}\r\n${'='.repeat(title.length)}`];
  const label = widest(facts.map(([name]) => name));
  if (facts.length > 0) blocks.push(facts.map(([name, value]) => `${name.padEnd(label)}  ${value}`).join('\r\n'));
  for (const { title: heading, columns, rows } of tables) {
    const widths = columns.map((column, i) => widest([column.label, ...rows.map((row) => row[i] ?? '')]));
    const line = (cells: readonly string[]): string => columns.map(({ right }, i) => (right === true ? (cells[i] ?? '').padStart(widths[i]) : (cells[i] ?? '').padEnd(widths[i]))).join('  ').trimEnd();
    blocks.push([heading, line(columns.map((column) => column.label)), widths.map((width) => '-'.repeat(width)).join('  '), ...rows.map(line)].join('\r\n'));
  }
  if (remarks.length > 0) blocks.push(remarks.join('\r\n'));
  return `${blocks.join('\r\n\r\n')}\r\n`;
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escaped = (text: string): string => text.replaceAll(/[&<>"]/gu, (character) => ESCAPES[character]);

/** The report as a page of its own, that opens in a browser or Word and prints on A4. */
export function reportHtml({ title, facts, tables, remarks }: Report, language: string): string {
  const cell = (tag: 'td' | 'th', text: string, right: boolean | undefined): string => `<${tag}${right === true ? ' class="right"' : ''}>${escaped(text)}</${tag}>`;
  const table = ({ title: heading, columns, rows }: ReportTable): string =>
    [
      `<h2>${escaped(heading)}</h2>`,
      '<table>',
      `<thead><tr>${columns.map((column) => cell('th', column.label, column.right)).join('')}</tr></thead>`,
      '<tbody>',
      ...rows.map((row) => `<tr>${columns.map((column, i) => cell('td', row[i] ?? '', column.right)).join('')}</tr>`),
      '</tbody>',
      '</table>',
    ].join('\n');
  return `${[
    '<!DOCTYPE html>',
    `<html lang="${escaped(language)}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escaped(title)}</title>`,
    '<style>',
    'body { font: 10pt/1.4 "Segoe UI", Arial, sans-serif; margin: 2cm; }',
    'h1 { font-size: 16pt; } h2 { font-size: 12pt; margin: 1.5em 0 0.5em; }',
    'table { border-collapse: collapse; } thead { display: table-header-group; } tr { break-inside: avoid; }',
    'th, td { border-bottom: 1px solid #ccc; padding: 2px 10px 2px 0; text-align: left; } .right { text-align: right; font-variant-numeric: tabular-nums; }',
    'dl { display: grid; grid-template-columns: max-content auto; gap: 2px 16px; } dd { margin: 0; }',
    '</style>',
    '</head>',
    '<body>',
    `<h1>${escaped(title)}</h1>`,
    ...(facts.length === 0 ? [] : [`<dl>${facts.map(([name, value]) => `<dt>${escaped(name)}</dt><dd>${escaped(value)}</dd>`).join('')}</dl>`]),
    ...tables.map(table),
    ...remarks.map((remark) => `<p>${escaped(remark)}</p>`),
    '</body>',
    '</html>',
  ].join('\n')}\n`;
}
