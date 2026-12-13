import { qualityOf, type FilePoint } from './file-points';

// Coordinate lists (docs/mercator_surveying_PRD.md D8, D9, D11): a point per line, as total stations, GPS controllers and other
// CAD programs write them. Everything but the numbers themselves varies between real files (F1), so it is detected, and
// whoever reads the list can change each choice. A line that can't be read is told with its reason, never dropped in silence.

/** What a column holds. */
export type ListColumn = 'skip' | 'number' | 'x' | 'y' | 'z' | 'code' | 'solution' | 'horizontal' | 'vertical';

export const LIST_COLUMNS: readonly ListColumn[] = ['skip', 'number', 'x', 'y', 'z', 'code', 'solution', 'horizontal', 'vertical'];

/** What stands between two fields; a space stands for any run of white space. */
export type ListSeparator = '\t' | ';' | ',' | ' ';

export const LIST_SEPARATORS: readonly ListSeparator[] = ['\t', ';', ',', ' '];

export interface ListFormat {
  readonly separator: ListSeparator;
  readonly decimal: '.' | ',';
  /** How many lines stand above the first point. */
  readonly header: number;
  readonly columns: readonly ListColumn[];
}

/** Why a line is no point: it has too few fields for X and Y, or what stands in this column is no number. */
export type LineProblem = 'short' | 'x' | 'y' | 'z';

export interface BadLine {
  /** Its place in the file: 1 is the first. */
  readonly line: number;
  readonly text: string;
  readonly problem: LineProblem;
  /** What stands where the number should. */
  readonly value: string;
}

export interface ListResult {
  readonly points: readonly FilePoint[];
  readonly bad: readonly BadLine[];
}

/** The lines the format is told from. */
const SAMPLE = 200;

export const linesOf = (text: string): string[] => text.split(/\r\n|\r|\n/u);

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu;

/** The number a field holds, or NaN. */
function numberIn(field: string, decimal: '.' | ','): number {
  const text = decimal === ',' ? field.replace(',', '.') : field;
  // In a list with a decimal comma, a point would mark thousands: `1.234` could be either, so it is no number.
  return NUMBER.test(text) && !(decimal === ',' && field.includes('.')) ? Number(text) : NaN;
}

const isNumber = (field: string): boolean => Number.isFinite(numberIn(field, '.')) || Number.isFinite(numberIn(field, ','));

/** A line's fields, without the white space around them. A field in quotes may hold the separator. */
export function fieldsOf(line: string, separator: ListSeparator): string[] {
  if (separator === ' ') return line.trim().split(/\s+/u);
  if (!line.includes('"')) return line.split(separator).map((field) => field.trim());
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const character = line[i];
    if (character === '"') {
      if (quoted && line[i + 1] === '"') field += line[++i];
      else quoted = !quoted;
    } else if (character === separator && !quoted) {
      fields.push(field.trim());
      field = '';
    } else field += character;
  }
  return [...fields, field.trim()];
}

// The words real headers and `WORD:value` fields use, in Dutch, French and English, without their accents, spaces and signs.
const WORDS: Readonly<Record<Exclude<ListColumn, 'skip'>, readonly string[]>> = {
  number: ['nr', 'no', 'num', 'number', 'nummer', 'numero', 'punt', 'puntnr', 'puntnummer', 'puntid', 'point', 'pointno', 'pointnr', 'pointnumber', 'pointname', 'pointid', 'pt', 'ptnr', 'ptno', 'ptid', 'pnr', 'id', 'name', 'naam', 'nom'],
  x: ['x', 'e', 'o', 'est', 'oost', 'east', 'easting', 'xcoord', 'xcoordinaat', 'xcoordinate', 'coordx', 'lambertx', 'xlambert'],
  y: ['y', 'n', 'nord', 'noord', 'north', 'northing', 'ycoord', 'ycoordinaat', 'ycoordinate', 'coordy', 'lamberty', 'ylambert'],
  z: ['z', 'h', 'hoogte', 'height', 'hauteur', 'elev', 'elevation', 'alt', 'altitude', 'taw', 'niveau', 'peil', 'zcoord', 'coordz'],
  code: ['code', 'commentaar', 'comment', 'commentaire', 'omschrijving', 'description', 'desc', 'beschrijving', 'opmerking', 'remark', 'remarque', 'featurecode'],
  solution: ['status', 'solution', 'solutiontype', 'oplossing', 'fix', 'fixtype'],
  horizontal: ['hsdv', 'hrms', 'hprec', 'hprecision', 'horizontalprecision', 'horizontal', 'precisionh'],
  vertical: ['vsdv', 'vrms', 'vprec', 'vprecision', 'verticalprecision', 'vertical', 'precisionv'],
};
const columnByWord = new Map(Object.entries(WORDS).flatMap(([column, words]) => words.map((word) => [word, column as ListColumn] as const)));

const wordOf = (field: string): string =>
  field
    .normalize('NFKD')
    .replace(/\([^)]*\)|\[[^\]]*\]/gu, '')
    .replace(/[^\p{L}]/gu, '')
    .toLowerCase();

/** A field that names itself, as `HSDV:0.012` does. */
const NAMED = /^(\p{L}[\p{L} ]*):\s*(.*)$/u;
const QUALITY: readonly ListColumn[] = ['solution', 'horizontal', 'vertical'];

/** What a list looks like, told from its first lines. X and Y are in no column when they can't be told. */
export function detectListFormat(text: string): ListFormat {
  const all = linesOf(text);
  const sample: string[] = [];
  for (const line of all) {
    if (line.trim() === '') continue;
    sample.push(line);
    if (sample.length === SAMPLE) break;
  }
  const separator = detectSeparator(sample);
  return formatWith(all, sample, separator, detectDecimal(sample, separator));
}

/** The format for a separator and a decimal sign the user chose: the header and the columns are told anew. */
export function listFormatFor(text: string, separator: ListSeparator, decimal: '.' | ','): ListFormat {
  const all = linesOf(text);
  return formatWith(all, all.filter((line) => line.trim() !== '').slice(0, SAMPLE), separator, decimal);
}

function formatWith(all: readonly string[], sample: readonly string[], separator: ListSeparator, decimal: '.' | ','): ListFormat {
  const hasNumber = (line: string): boolean => fieldsOf(line, separator).some(isNumber);
  // A first point with a fault in it still has numbers, so it is no header, and is told as a bad line.
  const first = all.findIndex((line) => line.trim() !== '' && hasNumber(line));
  const header = Math.max(first, 0);
  const above = all.slice(0, header).filter((line) => line.trim() !== '');
  const body = sample.slice(above.length).map((line) => fieldsOf(line, separator));
  return { separator, decimal, header, columns: detectColumns(above.map((line) => fieldsOf(line, separator)), body, decimal) };
}

// The one that makes the most lines hold two numbers. With a tab, a semicolon or a comma that is as good as any, a space is
// none: it would split a code such as `ml s`, and lose the empty fields.
function detectSeparator(sample: readonly string[]): ListSeparator {
  const scores = LIST_SEPARATORS.map((separator) => {
    let lines = 0;
    let share = 0;
    for (const line of sample) {
      const fields = fieldsOf(line, separator);
      const numbers = fields.filter(isNumber).length;
      if (numbers < 2) continue;
      lines++;
      share += numbers / fields.length;
    }
    return { separator, lines, share: lines === 0 ? 0 : share / lines };
  });
  const most = Math.max(...scores.map((score) => score.lines));
  if (most === 0) return ';';
  const good = scores.filter((score) => score.lines >= most * 0.9);
  const [best] = good;
  // `12,5 13,5` holds two numbers by its commas too, and only numbers by its space.
  if (best.separator === ',') {
    const space = good.find((score) => score.separator === ' ');
    if (space !== undefined && space.share > best.share) return ' ';
  }
  return best.separator;
}

function detectDecimal(sample: readonly string[], separator: ListSeparator): '.' | ',' {
  if (separator === ',') return '.';
  const fields = sample.flatMap((line) => fieldsOf(line, separator));
  const commas = fields.filter((field) => /^[+-]?\d*,\d+$/u.test(field)).length;
  const points = fields.filter((field) => /^[+-]?\d*\.\d+$/u.test(field)).length;
  return commas > points ? ',' : '.';
}

function detectColumns(header: readonly (readonly string[])[], body: readonly (readonly string[])[], decimal: '.' | ','): ListColumn[] {
  const width = Math.max(0, ...header.map((fields) => fields.length), ...body.map((fields) => fields.length));
  const kinds = Array.from({ length: width }, (_, i) => columnKind(body.map((fields) => fields[i] ?? ''), decimal));
  const columns = named(header, kinds) ?? byContent(kinds);
  kinds.forEach((kind, i) => {
    if (kind.quality !== null && !columns.includes(kind.quality)) columns[i] = kind.quality;
  });
  // Some lists name the column of the code and write the codes in a later one.
  const code = columns.indexOf('code');
  if (code < 0 || kinds[code].filled === 0) {
    const last = Math.max(code, columns.indexOf('z'), columns.indexOf('y'));
    const found = kinds.findIndex((kind, i) => i > last && columns[i] === 'skip' && kind.filled > 0 && !kind.decimals);
    // A whole number behind the coordinates is a code only in a list of numbered points: in a point cloud it is a colour.
    if (found >= 0 && (kinds[found].numbers < 0.6 || columns.includes('number'))) {
      if (code >= 0) columns[code] = 'skip';
      columns[found] = 'code';
    }
  }
  return columns;
}

interface ColumnKind {
  /** The share of the lines that have something here. */
  readonly filled: number;
  /** The share of those that is a number. */
  readonly numbers: number;
  /** Whether most of those numbers have decimals. */
  readonly decimals: boolean;
  /** The quality its fields say they are. */
  readonly quality: ListColumn | null;
}

function columnKind(fields: readonly string[], decimal: '.' | ','): ColumnKind {
  const filled = fields.filter((field) => field !== '');
  const numbers = filled.filter((field) => Number.isFinite(numberIn(field, decimal)));
  const names = new Set(filled.map((field) => columnByWord.get(wordOf(NAMED.exec(field)?.[1] ?? '')) ?? null));
  const [name] = names;
  return {
    filled: fields.length === 0 ? 0 : filled.length / fields.length,
    numbers: filled.length === 0 ? 0 : numbers.length / filled.length,
    decimals: numbers.filter((field) => field.includes(decimal)).length > numbers.length / 2,
    quality: names.size === 1 && name !== null && name !== undefined && QUALITY.includes(name) ? name : null,
  };
}

// The columns as the header names them; null when it names no X and Y. `N` and `O` are the north and the east (F1).
function named(header: readonly (readonly string[])[], kinds: readonly ColumnKind[]): ListColumn[] | null {
  for (const fields of [...header].reverse()) {
    const words = fields.map(wordOf);
    const columns = kinds.map((): ListColumn => 'skip');
    words.forEach((word, i) => {
      const column = columnByWord.get(word);
      if (column !== undefined && !columns.includes(column)) columns[i] = column;
    });
    // Angles and a distance, as a total station measures them: no coordinates, whatever the numbers look like.
    if (words.includes('h') && words.includes('v') && words.includes('d')) return kinds.map((_, i): ListColumn => (columns[i] === 'number' ? 'number' : 'skip'));
    // A lone `N` before X and Y is the number.
    if (columns.includes('x') && !columns.includes('number') && words[0] === 'n' && words.includes('y')) {
      columns[0] = 'number';
      columns[words.indexOf('y')] = 'y';
    }
    if (columns.includes('x') && columns.includes('y')) return columns;
  }
  return null;
}

// Without a header: number, X, Y, Z, in that order, as all but a few lists have them (F1). A first column with decimals is X.
function byContent(kinds: readonly ColumnKind[]): ListColumn[] {
  const columns = kinds.map((): ListColumn => 'skip');
  const isValue = (i: number): boolean => i < kinds.length && kinds[i].filled >= 0.5 && kinds[i].numbers >= 0.6;
  let x = 0;
  if (kinds.length > 2 && !(isValue(0) && kinds[0].decimals)) {
    columns[0] = 'number';
    x = 1;
  }
  while (x < kinds.length && !(isValue(x) && isValue(x + 1))) x++;
  if (x >= kinds.length) return columns;
  columns[x] = 'x';
  columns[x + 1] = 'y';
  if (kinds[x + 2] !== undefined && kinds[x + 2].filled > 0 && kinds[x + 2].numbers >= 0.6) columns[x + 2] = 'z';
  return columns;
}

/** The columns with one of them changed: a list has one X, so the column that was it gives way. */
export const withColumn = (columns: readonly ListColumn[], at: number, column: ListColumn): ListColumn[] =>
  columns.map((held, i) => (i === at ? column : held === column ? 'skip' : held));

/** A line that says something of the list instead of a point. Only when it can't be read as one: a number may start with `#`. */
const COMMENT = /^\s*(?:#|:|\/\/|\*)/u;

/**
 * The points of a list. `corrections` has the lines the user wrote anew, by their place in the file; an empty one is left out.
 * A line whose height can't be read is a bad line; one without a height is a point without a height.
 */
export function readCoordinateList(text: string, format: ListFormat, corrections: ReadonlyMap<number, string> = new Map()): ListResult {
  const points: FilePoint[] = [];
  const bad: BadLine[] = [];
  const at = Object.fromEntries(LIST_COLUMNS.map((column) => [column, format.columns.indexOf(column)])) as Record<ListColumn, number>;
  if (at.x < 0 || at.y < 0) return { points, bad };

  linesOf(text).forEach((own, i) => {
    const line = i + 1;
    if (line <= format.header) return;
    const written = corrections.get(line) ?? own;
    if (written.trim() === '') return;
    const fields = fieldsOf(written, format.separator);
    const field = (column: ListColumn): string => fields[at[column]] ?? '';
    const value = (column: ListColumn): number => numberIn(field(column), format.decimal);
    const measured = (column: ListColumn): number | null => {
      const text = field(column);
      const number = numberIn(NAMED.exec(text)?.[2] ?? text, format.decimal);
      return Number.isFinite(number) ? number : null;
    };
    const x = value('x');
    const y = value('y');
    const z = field('z') === '' ? null : value('z');
    const problem: LineProblem | null = fields.length <= Math.max(at.x, at.y) ? 'short' : Number.isNaN(x) ? 'x' : Number.isNaN(y) ? 'y' : Number.isNaN(z) ? 'z' : null;
    if (problem !== null) {
      if (!COMMENT.test(written)) bad.push({ line, text: written, problem, value: problem === 'short' ? '' : field(problem) });
      return;
    }
    points.push({ line, number: field('number'), x, y, z, code: field('code'), quality: qualityOf(isFixed(field('solution')), measured('horizontal'), measured('vertical')) });
  });
  return { points, bad };
}

/** Whether a receiver's word for its solution means a fixed one; null when it says nothing known. */
export function isFixed(text: string): boolean | null {
  const word = (NAMED.exec(text)?.[2] ?? text).toLowerCase();
  if (/float|dgps|dgnss|auto|single|stand|sbas|code|no\s*fix|not\s*fix/u.test(word)) return false;
  return word.includes('fix') ? true : null;
}
