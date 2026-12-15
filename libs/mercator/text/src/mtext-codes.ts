// MTEXT's inline codes (annotation PRD D3): a lossless tokenizer, a scanner that resolves the formats that apply to each piece of
// text, and, for the in-place editor, paragraphs of runs where what the editor cannot show is kept as an opaque piece.
// Nothing here throws: a broken code is skipped and kept in the token's `raw`, so that joining the raws gives the input back.
import type { RunColor } from './types';

export type MTextToken =
  | { kind: 'text'; text: string; raw: string }
  | { kind: 'open'; raw: string }
  | { kind: 'close'; raw: string }
  /** A code with an argument up to its semicolon: f F H h W w Q q T t C c A a p S s. */
  | { kind: 'code'; code: string; arg: string; raw: string }
  | { kind: 'toggle'; code: 'L' | 'l' | 'O' | 'o' | 'K' | 'k'; raw: string }
  /** \P a new paragraph, \N a new column, \X a line break. */
  | { kind: 'break'; code: 'P' | 'N' | 'X'; raw: string }
  | { kind: 'stack'; numerator: string; denominator: string; divider: '/' | '^' | '#' | ''; raw: string }
  | { kind: 'nbsp'; raw: string }
  /** \U+XXXX and \M+nXXXX, already as text. */
  | { kind: 'unicode'; text: string; raw: string }
  /** A code that is none of the above, or is broken: it draws nothing. */
  | { kind: 'unknown'; raw: string };

const ARGUMENT_CODES = new Set(['f', 'F', 'H', 'h', 'W', 'w', 'Q', 'q', 'T', 't', 'C', 'c', 'A', 'a', 'p', 'S', 's']);

/** The code pages of `\M+n`: n = 1 Shift-JIS, 2 Big5, 3 GBK, 4 EUC-KR, 5 Johab-like (best effort; a failure keeps `?`). */
const MULTIBYTE_LABELS: Record<string, string> = { '1': 'shift_jis', '2': 'big5', '3': 'gbk', '4': 'euc-kr', '5': 'euc-kr' };

function multibyte(page: string, hex: string): string {
  const label = MULTIBYTE_LABELS[page];
  if (label === undefined) return '?';
  try {
    const bytes = Uint8Array.of(parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16));
    const text = new TextDecoder(label).decode(bytes);
    return text === '' ? '?' : text;
  } catch {
    return '?';
  }
}

/** Splits a stack's `a/b`, `a^b` or `a#b` at the first divider that is not escaped. */
function splitStack(arg: string): { numerator: string; denominator: string; divider: '/' | '^' | '#' | '' } {
  let numerator = '';
  for (let i = 0; i < arg.length; i++) {
    const c = arg[i];
    if (c === '\\' && i + 1 < arg.length) {
      numerator += arg[++i];
    } else if (c === '/' || c === '^' || c === '#') {
      let denominator = '';
      for (let j = i + 1; j < arg.length; j++) {
        if (arg[j] === '\\' && j + 1 < arg.length) denominator += arg[++j];
        else denominator += arg[j];
      }
      return { numerator, denominator, divider: c };
    } else numerator += c;
  }
  return { numerator, denominator: '', divider: '' };
}

/** Splits an MTEXT string into tokens. The tokens' raws, joined, are the string again. */
export function tokenizeMText(value: string): MTextToken[] {
  const tokens: MTextToken[] = [];
  const pushText = (text: string, raw: string): void => {
    const last = tokens[tokens.length - 1];
    if (last?.kind === 'text') tokens[tokens.length - 1] = { kind: 'text', text: last.text + text, raw: last.raw + raw };
    else tokens.push({ kind: 'text', text, raw });
  };
  let i = 0;
  while (i < value.length) {
    const c = value[i];
    if (c === '{') {
      tokens.push({ kind: 'open', raw: c });
      i++;
    } else if (c === '}') {
      tokens.push({ kind: 'close', raw: c });
      i++;
    } else if (c !== '\\') {
      let j = i;
      while (j < value.length && value[j] !== '\\' && value[j] !== '{' && value[j] !== '}') j++;
      pushText(value.slice(i, j), value.slice(i, j));
      i = j;
    } else if (i + 1 >= value.length) {
      tokens.push({ kind: 'unknown', raw: c });
      i++;
    } else {
      const code = value[i + 1];
      if (code === '\\' || code === '{' || code === '}') {
        pushText(code, `\\${code}`);
        i += 2;
      } else if (code === 'L' || code === 'l' || code === 'O' || code === 'o' || code === 'K' || code === 'k') {
        tokens.push({ kind: 'toggle', code, raw: `\\${code}` });
        i += 2;
      } else if (code === 'P' || code === 'N' || code === 'X') {
        tokens.push({ kind: 'break', code, raw: `\\${code}` });
        i += 2;
      } else if (code === '~') {
        tokens.push({ kind: 'nbsp', raw: '\\~' });
        i += 2;
      } else if (code === 'U') {
        const hex = /^\\U\+([0-9A-Fa-f]{4})/.exec(value.slice(i, i + 7));
        if (hex === null) {
          tokens.push({ kind: 'unknown', raw: '\\U' });
          i += 2;
        } else {
          tokens.push({ kind: 'unicode', text: String.fromCharCode(parseInt(hex[1], 16)), raw: hex[0] });
          i += 7;
        }
      } else if (code === 'M') {
        const m = /^\\M\+([1-5])([0-9A-Fa-f]{4})/.exec(value.slice(i, i + 8));
        if (m === null) {
          tokens.push({ kind: 'unknown', raw: '\\M' });
          i += 2;
        } else {
          tokens.push({ kind: 'unicode', text: multibyte(m[1], m[2]), raw: m[0] });
          i += 8;
        }
      } else if (ARGUMENT_CODES.has(code)) {
        const end = value.indexOf(';', i + 2);
        if (end < 0) {
          // Without its semicolon the code would swallow the text: it draws nothing and the text stays.
          tokens.push({ kind: 'unknown', raw: `\\${code}` });
          i += 2;
        } else {
          const arg = value.slice(i + 2, end);
          const raw = value.slice(i, end + 1);
          if (code === 'S' || code === 's') tokens.push({ kind: 'stack', ...splitStack(arg), raw });
          else tokens.push({ kind: 'code', code, arg, raw });
          i = end + 1;
        }
      } else {
        tokens.push({ kind: 'unknown', raw: `\\${code}` });
        i += 2;
      }
    }
  }
  return tokens;
}

/** The raws, joined: the MTEXT string. For an input that was parsed and not changed, the same string. */
export const serializeMTextTokens = (tokens: readonly MTextToken[]): string => tokens.map((t) => t.raw).join('');

/** A text as a token, escaped. */
export const textToken = (text: string): MTextToken => ({ kind: 'text', text, raw: text.replace(/[\\{}]/g, (c) => `\\${c}`) });

// ---------- formats ----------

/** What applies to a piece of text. A group's formats end with the group. */
export interface MTextFormat {
  /** `\f` or `\F`: the typeface or file; undefined for the text style's own. */
  font?: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  overline: boolean;
  strike: boolean;
  /** An absolute height, in drawing units; undefined for the text's own. */
  height?: number;
  /** The product of the relative heights (`\H2x;`), applied to the absolute one or the text's own. */
  heightScale: number;
  /** `\W`: the width factor of the letters, replacing the style's. */
  width?: number;
  /** `\Q`: the lean in radians. */
  oblique?: number;
  /** `\T`: the factor that the spacing of the letters is multiplied by. */
  tracking: number;
  color: RunColor;
  /** `\A`: where taller and shorter letters sit on a line: 0 on the baseline, 1 centred, 2 at the top. */
  align: 0 | 1 | 2;
}

export const initialFormat = (): MTextFormat => ({
  bold: false,
  italic: false,
  underline: false,
  overline: false,
  strike: false,
  heightScale: 1,
  tracking: 1,
  color: undefined,
  align: 0,
});

/** The codes that the editor does not show, written from a format (the canonical form). */
export function extraCodes(format: MTextFormat): string {
  let codes = '';
  if (format.width !== undefined) codes += `\\W${format.width};`;
  if (format.oblique !== undefined) codes += `\\Q${(format.oblique * 180) / Math.PI};`;
  if (format.tracking !== 1) codes += `\\T${format.tracking};`;
  if (format.align !== 0) codes += `\\A${format.align};`;
  return codes;
}

/** A true colour of `\c` has blue in its high byte; the result is 0xRRGGBB. */
const rgbFromCode = (n: number): number => ((n & 255) << 16) | (((n >> 8) & 255) << 8) | ((n >> 16) & 255);
const codeFromRgb = (rgb: number): number => ((rgb >> 16) & 255) | (((rgb >> 8) & 255) << 8) | ((rgb & 255) << 16);

/** Paragraph codes (`\p`): indents in drawing units, alignment and tab stops. */
export interface ParagraphProps {
  /** The first line's indent, relative to `left`. */
  indent: number;
  left: number;
  right: number;
  align: 'left' | 'center' | 'right' | 'justify' | 'distribute';
  /** Tab stops: position from the box's left edge and kind. */
  tabs: { position: number; kind: 'left' | 'center' | 'right' }[];
}

export const initialParagraph = (): ParagraphProps => ({ indent: 0, left: 0, right: 0, align: 'left', tabs: [] });

/**
 * `\pxi-3,l3,r2,qc,t4,r8,c12;`: an optional `x`, then items separated by commas. `i`, `l` and `r` are indents, `q` the
 * alignment (l c r j d), `t` the start of the tab stops, which go on with plain numbers (a prefix `c` or `r` sets their kind).
 */
export function parseParagraphCodes(arg: string, base: ParagraphProps): ParagraphProps {
  const result: ParagraphProps = { ...base, tabs: [...base.tabs] };
  const num = (s: string): number => {
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };
  let inTabs = false;
  for (const item of arg.replace(/^x/, '').split(',')) {
    const text = item.trim();
    if (text === '') continue;
    const key = text[0];
    const rest = text.slice(1);
    if (inTabs && (/^[-+.\d]/.test(text) || ((key === 'c' || key === 'r' || key === 'l') && /^[-+.\d]/.test(rest)))) {
      result.tabs.push({ position: num(/^[-+.\d]/.test(text) ? text : rest), kind: key === 'c' ? 'center' : key === 'r' ? 'right' : 'left' });
      continue;
    }
    inTabs = false;
    if (key === 'i') result.indent = num(rest);
    else if (key === 'l') result.left = num(rest);
    else if (key === 'r') result.right = num(rest);
    else if (key === 'q') result.align = rest[0] === 'c' ? 'center' : rest[0] === 'r' ? 'right' : rest[0] === 'j' ? 'justify' : rest[0] === 'd' ? 'distribute' : 'left';
    else if (key === 't') {
      result.tabs = [];
      inTabs = true;
      if (rest !== '') {
        const kind = rest[0] === 'c' ? 'center' : rest[0] === 'r' ? 'right' : 'left';
        result.tabs.push({ position: num(/^[-+.\d]/.test(rest) ? rest : rest.slice(1)), kind });
      }
    }
    // Anything else (spacing before and after a paragraph) is not drawn.
  }
  result.tabs.sort((a, b) => a.position - b.position);
  return result;
}

/** What the scanner finds, in order. */
export type ScanItem =
  | { kind: 'text'; text: string; format: MTextFormat }
  | { kind: 'stack'; numerator: string; denominator: string; divider: '/' | '^' | '#' | ''; format: MTextFormat; raw: string }
  | { kind: 'break'; code: 'P' | 'N' | 'X'; format: MTextFormat; raw: string }
  | { kind: 'paragraph'; props: ParagraphProps; raw: string };

/**
 * Walks the tokens and gives each piece of text the format that applies to it. A group (`{…}`) keeps its formats to itself;
 * paragraph codes (`\p`) are not formats, and last until the next one.
 */
export function scanMText(value: string): ScanItem[] {
  const items: ScanItem[] = [];
  let format = initialFormat();
  const stack: MTextFormat[] = [];
  let paragraph = initialParagraph();
  const num = (s: string): number | undefined => {
    const n = Number(s);
    return s.trim() !== '' && Number.isFinite(n) ? n : undefined;
  };
  for (const token of tokenizeMText(value.replace(/\r\n?/g, '\n'))) {
    switch (token.kind) {
      case 'text': {
        // A line feed inside the text is a new paragraph, as AutoCAD reads it.
        const parts = token.text.split('\n');
        parts.forEach((part, i) => {
          if (i > 0) items.push({ kind: 'break', code: 'P', format, raw: '\\P' });
          if (part !== '') items.push({ kind: 'text', text: part, format });
        });
        break;
      }
      case 'unicode':
        items.push({ kind: 'text', text: token.text, format });
        break;
      case 'nbsp':
        items.push({ kind: 'text', text: ' ', format });
        break;
      case 'open':
        stack.push(format);
        break;
      case 'close':
        format = stack.pop() ?? format;
        break;
      case 'toggle':
        format = {
          ...format,
          ...(token.code === 'L' ? { underline: true } : token.code === 'l' ? { underline: false } : token.code === 'O' ? { overline: true } : token.code === 'o' ? { overline: false } : token.code === 'K' ? { strike: true } : { strike: false }),
        };
        break;
      case 'break':
        items.push({ kind: 'break', code: token.code, format, raw: token.raw });
        break;
      case 'stack':
        items.push({ kind: 'stack', numerator: token.numerator, denominator: token.denominator, divider: token.divider, format, raw: token.raw });
        break;
      case 'code': {
        const code = token.code.toLowerCase() === 'f' ? 'f' : token.code === 'C' || token.code === 'c' ? token.code : token.code.toUpperCase();
        if (code === 'f') {
          const [name, ...flags] = token.arg.split('|');
          // `\F` may carry only a file name and a code page (`|c0`); bold and italic are the `b` and `i` flags.
          format = { ...format, font: name === '' ? format.font : name, bold: flags.includes('b1'), italic: flags.includes('i1') };
        } else if (code === 'H') {
          const relative = /x$/i.test(token.arg);
          const n = num(token.arg.replace(/x$/i, ''));
          if (n !== undefined && n > 0) format = relative ? { ...format, heightScale: format.heightScale * n } : { ...format, height: n, heightScale: 1 };
        } else if (code === 'W') {
          const n = num(token.arg.replace(/x$/i, ''));
          if (n !== undefined && n > 0) format = { ...format, width: n };
        } else if (code === 'Q') {
          const n = num(token.arg);
          if (n !== undefined && n > -90 && n < 90) format = { ...format, oblique: (n * Math.PI) / 180 };
        } else if (code === 'T') {
          const n = num(token.arg);
          if (n !== undefined && n > 0 && n <= 10) format = { ...format, tracking: n };
        } else if (code === 'C') {
          const n = num(token.arg);
          if (n !== undefined && Number.isInteger(n) && n >= 0) format = { ...format, color: { index: n } };
        } else if (code === 'c') {
          const n = num(token.arg);
          if (n !== undefined && Number.isInteger(n) && n >= 0) format = { ...format, color: { rgb: rgbFromCode(n) } };
        } else if (code === 'A') {
          const n = num(token.arg);
          if (n === 0 || n === 1 || n === 2) format = { ...format, align: n };
        } else if (code === 'P') {
          paragraph = parseParagraphCodes(token.arg, paragraph);
          items.push({ kind: 'paragraph', props: paragraph, raw: token.raw });
        }
        break;
      }
      default:
        break;
    }
  }
  return items;
}

/** The text without its codes: a paragraph to a line, a stack as `a/b`, a column break as a line break. */
export function mtextPlain(value: string): string {
  let text = '';
  for (const item of scanMText(value)) {
    if (item.kind === 'text') text += item.text;
    else if (item.kind === 'stack') text += item.divider === '' ? item.numerator : `${item.numerator}${item.divider === '^' ? '^' : '/'}${item.denominator}`;
    else if (item.kind === 'break') text += '\n';
  }
  return text;
}

// ---------- for the editor ----------

/** A piece of a paragraph with one set of formats; what is unset is the style's. */
export interface EditorRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  overline?: boolean;
  strike?: boolean;
  /** An absolute text height, in drawing units. */
  height?: number;
  /** A height as a multiple of the text's own (`\H2x;`). */
  heightScale?: number;
  color?: RunColor;
  /** The typeface or file that bold and italic are asked of. */
  font?: string;
  /** The codes of `\W`, `\Q`, `\T` and `\A` that apply, as they are written, to keep them when the text is built again. */
  extra?: string;
}

/** What the editor cannot show (a stacked fraction, a column break, a line break `\X`): kept as it is, with a short text to show. */
export interface EditorOpaque {
  opaque: string;
  text: string;
}

export type EditorPiece = EditorRun | EditorOpaque;

export interface EditorParagraph {
  /** The paragraph codes (`\pxqc;`) that open the paragraph, as written. */
  prefix: string;
  pieces: EditorPiece[];
}

export const isOpaque = (piece: EditorPiece): piece is EditorOpaque => 'opaque' in piece;

const sameFormat = (a: MTextFormat, b: MTextFormat): boolean =>
  a.font === b.font &&
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.underline === b.underline &&
  a.overline === b.overline &&
  a.strike === b.strike &&
  a.height === b.height &&
  a.heightScale === b.heightScale &&
  a.width === b.width &&
  a.oblique === b.oblique &&
  a.tracking === b.tracking &&
  a.align === b.align &&
  JSON.stringify(a.color) === JSON.stringify(b.color);

function runOf(text: string, f: MTextFormat): EditorRun {
  const run: EditorRun = { text };
  if (f.bold) run.bold = true;
  if (f.italic) run.italic = true;
  if (f.underline) run.underline = true;
  if (f.overline) run.overline = true;
  if (f.strike) run.strike = true;
  if (f.height !== undefined) run.height = f.height;
  if (f.heightScale !== 1) run.heightScale = f.heightScale;
  if (f.color !== undefined) run.color = f.color;
  if (f.font !== undefined) run.font = f.font;
  const extra = extraCodes(f);
  if (extra !== '') run.extra = extra;
  return run;
}

/**
 * The paragraphs of an MTEXT string for the editor: runs of one look, and the stacked fractions, column breaks and line breaks as
 * opaque pieces where they stand. {@link buildEditorMText} writes them back without losing any of it.
 */
export function parseEditorMText(value: string): EditorParagraph[] {
  const paragraphs: EditorParagraph[] = [{ prefix: '', pieces: [] }];
  let last: MTextFormat | undefined;
  for (const item of scanMText(value)) {
    const current = paragraphs[paragraphs.length - 1];
    if (item.kind === 'paragraph') {
      // Only a code that opens its paragraph is its prefix; later ones are kept in place.
      if (current.pieces.length === 0) current.prefix += item.raw;
      else current.pieces.push({ opaque: item.raw, text: '' });
    } else if (item.kind === 'break') {
      if (item.code === 'P') {
        paragraphs.push({ prefix: '', pieces: [] });
        last = undefined;
      } else current.pieces.push({ opaque: item.raw, text: item.code === 'N' ? '↵' : ' ' });
    } else if (item.kind === 'stack') {
      current.pieces.push({ opaque: item.raw, text: item.divider === '' ? item.numerator : `${item.numerator}${item.divider === '^' ? '^' : '/'}${item.denominator}` });
      last = undefined;
    } else {
      const piece = current.pieces[current.pieces.length - 1];
      if (last !== undefined && sameFormat(last, item.format) && piece !== undefined && !isOpaque(piece)) piece.text += item.text;
      else current.pieces.push(runOf(item.text, item.format));
      last = item.format;
    }
  }
  return paragraphs;
}

const escapeText = (text: string): string => text.replace(/[\\{}]/g, (c) => `\\${c}`);

/** A run's codes: its own, in a group, so that one run's formats never leak into the next. */
function runCodes(run: EditorRun, font: string): string {
  let codes = '';
  if (run.bold === true || run.italic === true || run.font !== undefined) {
    codes += `\\f${run.font ?? font}${run.bold === true ? '|b1' : ''}${run.italic === true ? '|i1' : ''};`;
  }
  if (run.height !== undefined) codes += `\\H${run.height};`;
  if (run.heightScale !== undefined) codes += `\\H${run.heightScale}x;`;
  if (run.color !== undefined) codes += 'index' in run.color ? `\\C${run.color.index};` : `\\c${codeFromRgb(run.color.rgb)};`;
  if (run.underline === true) codes += '\\L';
  if (run.overline === true) codes += '\\O';
  if (run.strike === true) codes += '\\K';
  return codes + (run.extra ?? '');
}

/** The MTEXT string for paragraphs of runs and opaque pieces. `font` is the style's: what bold and italic are asked of. */
export function buildEditorMText(paragraphs: readonly EditorParagraph[], font = 'Arial'): string {
  return paragraphs
    .map(
      (paragraph) =>
        paragraph.prefix +
        paragraph.pieces
          .map((piece) => {
            if (isOpaque(piece)) return piece.opaque;
            const codes = runCodes(piece, font);
            return codes === '' ? escapeText(piece.text) : `{${codes}${escapeText(piece.text)}}`;
          })
          .join(''),
    )
    .join('\\P');
}
