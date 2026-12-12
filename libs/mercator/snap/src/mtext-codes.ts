// MTEXT's inline codes (styles PRD D39): the paragraphs, bold, italic, underline, and height and colour per run that the
// in-place editor offers, built into the string an MTEXT entity stores and parsed back from it. What the editor does not
// offer (stacked fractions, columns, alignment, tabs) is skipped when parsing, and so lost when the text is built again.

/** A run's colour: an AutoCAD colour index, or a true colour, each channel 0 to 255. */
export type MTextColor = { readonly aci: number } | { readonly rgb: readonly [number, number, number] };

/** A piece of a paragraph with one set of formats; what is unset is the style's. */
export interface MTextRun {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  /** An absolute text height, in drawing units. */
  readonly height?: number;
  /** A height as a multiple of the text's own (`\H2x;`), which a file may carry. */
  readonly heightScale?: number;
  readonly color?: MTextColor;
  /** The font bold and italic are asked of (`\f`); the style's when unset. */
  readonly font?: string;
}

/** A paragraph: its runs. An empty one is an empty line. */
export type MTextParagraph = readonly MTextRun[];

/** The code's true-colour integer: blue in the high byte (`\c255;` is red) [U: unverified against AutoCAD, only recalled]. */
const rgbToInt = ([r, g, b]: readonly [number, number, number]): number => r + g * 256 + b * 65536;
const intToRgb = (n: number): readonly [number, number, number] => [n & 255, (n >> 8) & 255, (n >> 16) & 255];

const escaped = (text: string): string => text.replace(/[\\{}]/g, (c) => `\\${c}`);

function formatCodes(run: MTextRun, font: string): string {
  let codes = '';
  if (run.bold === true || run.italic === true) codes += `\\f${run.font ?? font}${run.bold === true ? '|b1' : ''}${run.italic === true ? '|i1' : ''};`;
  if (run.height !== undefined) codes += `\\H${run.height};`;
  else if (run.heightScale !== undefined) codes += `\\H${run.heightScale}x;`;
  if (run.color !== undefined) codes += 'aci' in run.color ? `\\C${run.color.aci};` : `\\c${rgbToInt(run.color.rgb)};`;
  if (run.underline === true) codes += '\\L';
  return codes;
}

/**
 * The MTEXT string for paragraphs: `\P` between them, and each formatted run in a group of its own, so one run's formats
 * never leak into the next. `font` is the style's, what bold and italic are asked of when a run names none.
 */
export function buildMText(paragraphs: readonly MTextParagraph[], font = 'Arial'): string {
  return paragraphs
    .map((paragraph) =>
      paragraph
        .map((run) => {
          const codes = formatCodes(run, font);
          return codes === '' ? escaped(run.text) : `{${codes}${escaped(run.text)}}`;
        })
        .join(''),
    )
    .join('\\P');
}

interface Format {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  height?: number;
  heightScale?: number;
  color?: MTextColor;
  font?: string;
}

const sameColor = (a: MTextColor | undefined, b: MTextColor | undefined): boolean => {
  if (a === undefined || b === undefined) return a === b;
  if ('aci' in a || 'aci' in b) return 'aci' in a && 'aci' in b && a.aci === b.aci;
  return a.rgb[0] === b.rgb[0] && a.rgb[1] === b.rgb[1] && a.rgb[2] === b.rgb[2];
};

const sameFormat = (a: Format, b: Format): boolean =>
  a.bold === b.bold && a.italic === b.italic && a.underline === b.underline && a.height === b.height && a.heightScale === b.heightScale && a.font === b.font && sameColor(a.color, b.color);

/**
 * The paragraphs of an MTEXT string. A group (`{…}`) keeps its formats to itself; `\L` runs to `\l` or the group's end.
 * Neighbouring runs of one look are one run. Codes the editor has no use for are skipped.
 */
export function parseMText(codes: string): MTextParagraph[] {
  const paragraphs: MTextRun[][] = [[]];
  let format: Format = {};
  const stack: Format[] = [];
  let text = '';
  const flush = (): void => {
    if (text === '') return;
    const paragraph = paragraphs[paragraphs.length - 1];
    const last = paragraph[paragraph.length - 1];
    if (last !== undefined && sameFormat(last, format)) paragraph[paragraph.length - 1] = { ...last, text: last.text + text };
    else paragraph.push({ text, ...format });
    text = '';
  };
  const set = (change: Partial<Format>): void => {
    flush();
    format = { ...format, ...change };
  };
  let i = 0;
  while (i < codes.length) {
    const c = codes[i];
    if (c === '{') {
      flush();
      stack.push(format);
      i++;
    } else if (c === '}') {
      flush();
      format = stack.pop() ?? format;
      i++;
    } else if (c !== '\\' || i + 1 >= codes.length) {
      text += c;
      i++;
    } else {
      const code = codes[i + 1];
      i += 2;
      // The codes with arguments end at a semicolon.
      const argument = (): string => {
        const end = codes.indexOf(';', i);
        const value = codes.slice(i, end < 0 ? codes.length : end);
        i = end < 0 ? codes.length : end + 1;
        return value;
      };
      switch (code) {
        case '\\':
        case '{':
        case '}':
          text += code;
          break;
        case 'P':
        case 'p':
          flush();
          paragraphs.push([]);
          break;
        case '~':
          text += ' ';
          break;
        case 'L':
          set({ underline: true });
          break;
        case 'l': {
          flush();
          const { underline: _off, ...rest } = format;
          format = rest;
          break;
        }
        case 'f':
        case 'F': {
          const [name, ...flags] = argument().split('|');
          const change: Partial<Format> = { font: name };
          if (flags.includes('b1')) change.bold = true;
          if (flags.includes('i1')) change.italic = true;
          set(change);
          break;
        }
        case 'H':
        case 'h': {
          const value = argument();
          const n = Number(value.replace(/x$/i, ''));
          if (Number.isFinite(n) && n > 0) set(/x$/i.test(value) ? { heightScale: n } : { height: n });
          break;
        }
        case 'C': {
          const n = Number(argument());
          if (Number.isInteger(n) && n >= 0) set({ color: { aci: n } });
          break;
        }
        case 'c': {
          const n = Number(argument());
          if (Number.isInteger(n) && n >= 0) set({ color: { rgb: intToRgb(n) } });
          break;
        }
        case 'U': {
          const hex = /^\+([0-9A-Fa-f]{4})/.exec(codes.slice(i));
          if (hex === null) break;
          text += String.fromCharCode(parseInt(hex[1], 16));
          i += 5;
          break;
        }
        // Arguments the editor has no use for: alignment, tracking, widening, oblique, stacked fractions.
        case 'A':
        case 'Q':
        case 'T':
        case 'W':
        case 'S':
        case 'a':
        case 'q':
        case 't':
        case 'w':
        case 's':
          argument();
          break;
        // Toggles and breaks with none: overline, strike-through, column and line breaks.
        default:
          break;
      }
    }
  }
  flush();
  return paragraphs;
}

/** The text without its codes: the paragraphs' runs joined, one paragraph to a line. */
export const mtextPlain = (codes: string): string =>
  parseMText(codes)
    .map((paragraph) => paragraph.map((run) => run.text).join(''))
    .join('\n');
