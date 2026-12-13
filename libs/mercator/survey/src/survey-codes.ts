// What the code of a survey point says (docs/mercator_surveying_PRD.md D15, F2, F7): which row of a code library it is, and
// what it does to that row's line. The grammar is data, the library's: its codes, its words, and whether a word stands behind
// a space (`ml s`) or against the code (`mls`). Nobody types codes in one case, so case never counts.

/** What a code draws. */
export type CodeKind = 'Point' | 'Line' | 'Area';

/** What a word does at its point. `ArcPoint` is one point of an arc, `ArcStart` and `ArcEnd` are its two ends. */
export type CodeAction = 'Start' | 'End' | 'Close' | 'ArcPoint' | 'ArcStart' | 'ArcEnd';

export type CodeWriting = 'Spaced' | 'Glued';

export interface CodeRow {
  readonly code: string;
  readonly kind: CodeKind;
}

export interface CodeWord {
  readonly word: string;
  readonly action: CodeAction;
}

/** A library as it is read with: `writing` is the survey's own, which need not be the library's. */
export interface CodeTable<R extends CodeRow = CodeRow> {
  readonly writing: CodeWriting;
  readonly rows: readonly R[];
  readonly words: readonly CodeWord[];
}

/** What one code says. */
export interface CodeReading<R extends CodeRow = CodeRow> {
  /** The library's row; null when it holds no such code. */
  readonly row: R | null;
  readonly actions: readonly CodeAction[];
  /** Behind a start: how far to the right of the line a parallel one runs, in metres; negative is to the left. */
  readonly parallels: readonly number[];
  /** What else stands behind the code. */
  readonly text: string;
}

const key = (text: string): string => text.toLowerCase();

/** `-20`, `+20`, `20`, and several in one: `-12-30`. In centimetres. */
const PARALLELS = /^(?:[+-]?\d+(?:[.,]\d+)?)(?:[+-]\d+(?:[.,]\d+)?)*$/u;
const PARALLEL = /[+-]?\d+(?:[.,]\d+)?/gu;

/** The most other codes a typing mistake is said to look like. */
const MOST_SUGGESTED = 3;

export class CodeReader<R extends CodeRow = CodeRow> {
  private readonly rows = new Map<string, R>();
  private readonly words = new Map<string, CodeAction>();
  private readonly read_ = new Map<string, CodeReading<R>>();

  constructor(readonly table: CodeTable<R>) {
    for (const row of table.rows) if (!this.rows.has(key(row.code))) this.rows.set(key(row.code), row);
    for (const { word, action } of table.words) if (!this.words.has(key(word))) this.words.set(key(word), action);
  }

  read(code: string): CodeReading<R> {
    let reading = this.read_.get(code);
    if (reading === undefined) this.read_.set(code, (reading = this.parse(code)));
    return reading;
  }

  /** The same code with other words, in the case it was typed; null when the library has no word for one of them. */
  withActions(code: string, actions: readonly CodeAction[]): string | null {
    const { row, text } = this.read(code);
    if (row === null) return null;
    // The numbers of parallel lines stay with a start, and mean nothing without one.
    return this.write(row, actions, text === '' && actions.includes('Start') ? offsetsOf(code) : text, code);
  }

  /**
   * What an unknown code may have been meant as, the likeliest first: the same code in the other way of writing (`mls` for
   * `ml s`), else the codes one typing mistake away. `used` says how often each row's code (in lower case) is in the survey.
   */
  suggest(code: string, used: ReadonlyMap<string, number>): string[] {
    const other = new CodeReader<R>({ ...this.table, writing: this.table.writing === 'Glued' ? 'Spaced' : 'Glued' }).read(code);
    if (other.row !== null) {
      const written = this.write(other.row, other.actions, other.text, code);
      if (written !== null) return [written];
    }
    const [head, ...rest] = fields(code);
    if (head === undefined) return [];
    const found: { row: R; actions: readonly CodeAction[] }[] = [];
    for (const row of this.rows.values()) {
      if (oneOff(key(head), key(row.code))) found.push({ row, actions: [] });
      if (this.table.writing === 'Glued') for (const [word, action] of this.words) if (oneOff(key(head), key(row.code) + word)) found.push({ row, actions: [action] });
    }
    const times = (row: R): number => used.get(key(row.code)) ?? 0;
    // Two letters are one mistake away from half the library: only what the survey uses is worth saying then.
    const likely = (head.length > 2 ? found : found.filter(({ row }) => times(row) > 0)).sort((a, b) => times(b.row) - times(a.row));
    const written = likely.map(({ row, actions }) => this.write(row, actions, rest.join(' '), code));
    return [...new Set(written.filter((text) => text !== null))].slice(0, MOST_SUGGESTED);
  }

  private parse(code: string): CodeReading<R> {
    const [head = '', ...rest] = fields(code);
    let row = this.rows.get(key(head)) ?? null;
    let actions: CodeAction[] = [];
    if (this.table.writing === 'Spaced') {
      while (row !== null && rest.length > 0 && this.words.has(key(rest[0]))) actions.push(this.words.get(key(rest.shift()!))!);
    } else {
      // A word is split off only when the whole is no code itself, and the longest code counts.
      for (let length = head.length - 1; row === null && length > 0; length--) {
        const shorter = this.rows.get(key(head.slice(0, length)));
        const words = shorter === undefined ? null : this.split(key(head.slice(length)));
        if (shorter !== undefined && words !== null) [row, actions] = [shorter, words];
      }
    }
    const text = rest.join(' ');
    // A sign may stand apart from its number.
    const offsets = fields(text.replace(/([+-]) /gu, '$1'));
    if (!actions.includes('Start') || row?.kind === 'Point' || offsets.length === 0 || !offsets.every((field) => PARALLELS.test(field))) return { row, actions, parallels: [], text };
    const parallels = offsets.flatMap((field) => field.match(PARALLEL) ?? []).map((value) => Number(value.replace(',', '.')) / 100).filter((metres) => metres !== 0);
    return { row, actions, parallels, text: '' };
  }

  /** The actions of words that stand against each other (`be`); null when it is not all words. */
  private split(text: string): CodeAction[] | null {
    if (text === '') return [];
    for (const [word, action] of this.words) {
      if (word === '' || !text.startsWith(word)) continue;
      const rest = this.split(text.slice(word.length));
      if (rest !== null) return [action, ...rest];
    }
    return null;
  }

  private write(row: R, actions: readonly CodeAction[], text: string, like: string): string | null {
    const words: string[] = [];
    for (const action of actions) {
      const word = this.table.words.find((held) => held.action === action)?.word;
      if (word === undefined) return null;
      words.push(word);
    }
    const written = this.table.writing === 'Glued' ? row.code + words.join('') : [row.code, ...words].join(' ');
    const [head = ''] = fields(like);
    const cased = head === head.toLowerCase() ? written.toLowerCase() : head === head.toUpperCase() ? written.toUpperCase() : written;
    return text === '' ? cased : `${cased} ${text}`;
  }
}

const fields = (code: string): string[] => code.trim().split(/\s+/u).filter((field) => field !== '');

/** The numbers behind a start, as they were typed. */
const offsetsOf = (code: string): string => fields(code).filter((field) => PARALLELS.test(field)).join(' ');

/** Whether one letter too many, too few, another one, or two exchanged make the one text of the other. */
function oneOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let from = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  const [restA, restB] = [a.slice(from), b.slice(from)];
  if (restA.slice(1) === restB || restA === restB.slice(1) || restA.slice(1) === restB.slice(1)) return true;
  return restA.length > 1 && restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2);
}

/** How well a library reads a survey. */
export interface CodeFit {
  readonly writing: CodeWriting;
  /** The points whose code the library holds, among those that have one. */
  readonly known: number;
  readonly coded: number;
  /** The points whose code says something of a line. */
  readonly worded: number;
}

/** Reads the survey's codes both ways, and says which one the library reads most of (D15). */
export function codeFit(codes: readonly string[], table: CodeTable): CodeFit {
  const coded = codes.filter((code) => code.trim() !== '');
  const tried = ([table.writing, table.writing === 'Glued' ? 'Spaced' : 'Glued'] as const).map((writing): CodeFit => {
    const reader = new CodeReader({ ...table, writing });
    const readings = coded.map((code) => reader.read(code)).filter(({ row }) => row !== null);
    return { writing, coded: coded.length, known: readings.length, worded: readings.filter(({ actions }) => actions.length > 0).length };
  });
  return fitScore(tried[1]) > fitScore(tried[0]) ? tried[1] : tried[0];
}

// A spaced list read as a glued one has every code, and no word: the words count too.
export const fitScore = ({ known, worded }: CodeFit): number => known + worded;
