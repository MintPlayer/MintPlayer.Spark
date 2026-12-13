import { CodeNotes, usableCodes, usableWords, type CodeFeature, type CodeFile, type CodeLineAction, type CodeWord } from './code-file';

// Pythagoras' code file, `.CDF` (docs/mercator_surveying_PRD.md D14, F13): text in the program's own Dutch words. A definition is
// `name = KIND( … )`, with more of them inside, and `;` starts a comment. The comment above a code is its name.

export const isCdf = (text: string): boolean => /^\s*\S+\s*=\s*CDF\s*\(/mu.test(text);

const ACTIONS: Readonly<Record<string, CodeLineAction>> = { START: 'Start', EINDE: 'End', SLUITEN: 'Close', BOOG: 'ArcPoint', EINDE_BOOG: 'ArcEnd' };

/** The four colours the files use, and those beside them. */
const COLOURS: Readonly<Record<string, string>> = {
  ZWART: '#000000',
  WIT: '#000000',
  ROOD: '#ff0000',
  GROEN: '#00ff00',
  BLAUW: '#0000ff',
  GEEL: '#ffff00',
  CYAAN: '#00ffff',
  MAGENTA: '#ff00ff',
};

const KINDS: Readonly<Record<string, 'Point' | 'Line'>> = { POLYLIJN: 'Line', PUNT: 'Point', PUNT_IN_POLYLIJN: 'Point', RECHTHOEK: 'Point', TEKST: 'Point' };

/** A word, a number or a quoted text, with what stands between the brackets behind it. */
interface Term {
  readonly text: string;
  readonly quoted: boolean;
  readonly of: readonly Term[];
}

interface Definition {
  readonly name: string;
  readonly comment: string;
  readonly value: Term;
}

/** The codes of a `.CDF`. Null when the text is none. */
export function readCdf(text: string): CodeFile | null {
  if (!isCdf(text)) return null;
  const notes = new CodeNotes();
  const words: CodeWord[] = [];
  const features: CodeFeature[] = [];
  for (const { name, comment, value } of definitionsOf(text)) {
    const kind = KINDS[value.text];
    if (value.text === 'GLOBALE_OPTIE' || value.text === 'UITGEBREIDE_OPTIE') {
      const option = value.of[0]?.text ?? '';
      const action = value.text === 'GLOBALE_OPTIE' ? ACTIONS[option] : undefined;
      if (action === undefined) notes.add('words', `${name} (${[option, ...(value.of[0]?.of ?? []).map((term) => term.text)].join(' ')})`);
      else words.push({ word: name, action });
    } else if (kind !== undefined) {
      if (value.text !== 'POLYLIJN' && value.text !== 'PUNT') notes.add('asPoint', name);
      features.push(featureOf(name, comment, kind, value, notes));
    } else if (value.text !== 'CDF') {
      notes.add('nothingDrawn', name);
    }
  }
  return { writing: 'Glued', features: usableCodes(features, notes), words: usableWords(words, notes), items: [], notes: notes.all() };
}

function featureOf(code: string, name: string, kind: 'Point' | 'Line', value: Term, notes: CodeNotes): CodeFeature {
  const part = (word: string): readonly Term[] => value.of.find((term) => !term.quoted && term.text === word)?.of ?? [];
  if (part('TEKST').length > 0) notes.add('labels', code);
  const style = part('STIJL');
  // Two texts name an item of a library; two numbers are a style of the program's own, and 0, 0 is none.
  const item = style.length === 2 && style.every((term) => term.quoted) ? `${style[0].text}$${style[1].text}` : null;
  if (value.text !== 'TEKST' && item === null && style.some((term) => term.text !== '0')) notes.add('ownStyle', code);
  // Tenths of a millimetre, as the program's own sample says.
  const width = Number(part('BREEDTE')[0]?.text ?? NaN);
  return {
    code,
    name,
    kind,
    layer: part('LAAG')[0]?.text || null,
    color: colourOf(part('KLEUR'), notes),
    lineWeight: kind === 'Line' && width > 0 ? width / 10 : null,
    lineStyle: kind === 'Line' ? item : null,
    symbol: kind === 'Point' ? item : null,
    symbolSize: null,
  };
}

function colourOf(terms: readonly Term[], notes: CodeNotes): string | null {
  const name = terms[0]?.text.toUpperCase();
  if (name === undefined) return null;
  const colour = COLOURS[name];
  if (colour === undefined) notes.add('colour', name);
  return colour ?? null;
}

/** The definitions of a file, each with the last line of comment above it. */
function definitionsOf(text: string): Definition[] {
  const definitions: Definition[] = [];
  let comment = '';
  let at = 0;
  while (at < text.length) {
    const end = endOfLine(text, at);
    const line = text.slice(at, end);
    const [, name, kind] = /^\s*([^\s=;]+)\s*=\s*([A-Za-z_]+)/u.exec(line) ?? [];
    if (name !== undefined && kind !== undefined) {
      const tokens = new Tokens(text, at + line.indexOf(kind, line.indexOf('=')));
      definitions.push({ name, comment, value: tokens.term() });
      comment = '';
      at = endOfLine(text, tokens.at) + 1;
      continue;
    }
    const said = /^\s*;+(.*)$/u.exec(line)?.[1].trim();
    // A line of dashes is a rule, not a name.
    if (said !== undefined && /\p{L}/u.test(said)) comment = said;
    at = end + 1;
  }
  return definitions;
}

function endOfLine(text: string, at: number): number {
  const end = text.indexOf('\n', at);
  return end === -1 ? text.length : end;
}

/** Reads terms from a place in the text. Anything it doesn't expect it steps over: a file is as its office left it. */
class Tokens {
  constructor(
    private readonly text: string,
    public at: number,
  ) {}

  /** The term here, and the brackets behind it. */
  term(): Term {
    const quoted = this.text[this.at] === '"';
    const text = quoted ? this.quote() : this.word();
    const before = this.at;
    this.skip();
    if (this.text[this.at] !== '(') {
      // What follows on the line is the caller's: a comment, or the next definition's own line.
      this.at = before;
      return { text: quoted ? text : text.toUpperCase(), quoted, of: [] };
    }
    this.at++;
    const of: Term[] = [];
    for (;;) {
      this.skip();
      const next = this.text[this.at];
      if (next === undefined) break;
      if (next === ')') {
        this.at++;
        break;
      }
      if (next === '"' || /[^\s(),=;]/u.test(next)) of.push(this.term());
      else this.at++;
    }
    return { text: quoted ? text : text.toUpperCase(), quoted, of };
  }

  private word(): string {
    const start = this.at;
    while (this.at < this.text.length && /[^\s(),=;"]/u.test(this.text[this.at])) this.at++;
    return this.text.slice(start, this.at);
  }

  private quote(): string {
    const end = this.text.indexOf('"', this.at + 1);
    const stop = end === -1 ? endOfLine(this.text, this.at) : end;
    const text = this.text.slice(this.at + 1, stop);
    this.at = Math.min(stop + 1, this.text.length);
    return text.trim();
  }

  /** Steps over white space and comments. */
  private skip(): void {
    for (;;) {
      while (this.at < this.text.length && /\s/u.test(this.text[this.at])) this.at++;
      if (this.text[this.at] !== ';') return;
      this.at = endOfLine(this.text, this.at);
    }
  }
}
