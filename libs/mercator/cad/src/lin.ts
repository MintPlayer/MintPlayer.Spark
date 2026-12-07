// AutoCAD's linetype file, `.lin` (docs/mercator_styles_symbols_PRD.md D3, F11, M14), read and written as a structure.
//
//   *NAME,description
//   A,12,-6,0,-6
//
// `A` is the only alignment. A positive number is a dash, a negative one a gap, 0 a dot; a pattern holds at most 12
// elements. A complex element sits in brackets: `["text",style,S=,R=|A=|U=,X=,Y=]` or `[shape,file.shx,S=,R=|A=|U=,X=,Y=]`.
// A shape needs a compiled .shx, which Mercator never writes: it keeps the shape's name and file as they were read, so a
// file that is read and written again loses nothing.

/** The most elements a pattern holds (AutoCAD's limit). */
export const LIN_MAX_ELEMENTS = 12;

/** How a complex element is turned: relative to the line (R), to the world (A), or kept upright (U). Degrees. */
export interface LinRotation {
  readonly mode: 'relative' | 'absolute' | 'upright';
  readonly angle: number;
}

interface LinComplex {
  readonly scale?: number;
  readonly rotation?: LinRotation;
  readonly x?: number;
  readonly y?: number;
}

/** One element of a pattern. */
export type LinElement =
  | { readonly kind: 'dash'; readonly length: number }
  | ({ readonly kind: 'text'; readonly text: string; readonly style: string } & LinComplex)
  | ({ readonly kind: 'shape'; readonly shape: string; readonly file: string } & LinComplex);

/** A line type of a file. */
export interface LinType {
  readonly name: string;
  readonly description: string;
  readonly elements: readonly LinElement[];
}

/**
 * Why a line type could not be read, by the line of the file it was found on (a header's, where the line type as a whole is at
 * fault). `noHeader`: a pattern line before any `*NAME`; `noPattern`: a header with no pattern line; `badAlignment`: a pattern
 * line that does not start with `A`; `badNumber`: a length that is none; `badComplex`: a bracketed element that cannot be
 * read; `tooManyElements`: more than 12.
 */
export type LinErrorCode = 'noHeader' | 'noPattern' | 'badAlignment' | 'badNumber' | 'badComplex' | 'tooManyElements';

export interface LinError {
  readonly line: number;
  readonly code: LinErrorCode;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

const numberOf = (text: string): number | null => (NUMBER.test(text.trim()) ? Number(text) : null);

/** The text split at its top-level commas: those outside quotes and brackets. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === '[') depth++;
    else if (!quoted && c === ']') depth--;
    else if (!quoted && depth === 0 && c === ',') {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

/** A comment cut off the end of a pattern line: from the first `;` outside quotes. */
function withoutComment(line: string): string {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (!quoted && line[i] === ';') return line.slice(0, i);
  }
  return line;
}

/** A bracketed element, or null when it cannot be read. */
function complexOf(body: string): LinElement | null {
  const parts = splitTop(body);
  if (parts.length < 2) return null;
  const [first, second, ...settings] = parts;
  let scale: number | undefined;
  let rotation: LinRotation | undefined;
  let x: number | undefined;
  let y: number | undefined;
  for (const setting of settings) {
    const equals = setting.indexOf('=');
    const value = equals < 0 ? null : numberOf(setting.slice(equals + 1));
    if (value === null) return null;
    switch (setting.slice(0, equals).trim().toUpperCase()) {
      case 'S':
        scale = value;
        break;
      case 'R':
        rotation = { mode: 'relative', angle: value };
        break;
      case 'A':
        rotation = { mode: 'absolute', angle: value };
        break;
      case 'U':
        rotation = { mode: 'upright', angle: value };
        break;
      case 'X':
        x = value;
        break;
      case 'Y':
        y = value;
        break;
      default:
        return null;
    }
  }
  const options = {
    ...(scale === undefined ? {} : { scale }),
    ...(rotation === undefined ? {} : { rotation }),
    ...(x === undefined ? {} : { x }),
    ...(y === undefined ? {} : { y }),
  };
  if (first.startsWith('"')) {
    if (first.length < 2 || !first.endsWith('"') || second.length === 0 || second.includes('=')) return null;
    return { kind: 'text', text: first.slice(1, -1), style: second, ...options };
  }
  if (first.length === 0 || !/\.shx$/i.test(second)) return null;
  return { kind: 'shape', shape: first, file: second, ...options };
}

/**
 * The line types of a `.lin` file's text, and the errors of the ones it could not read, which are left out. A line that starts
 * with `;` is a comment, and a comment may end a pattern line; a description keeps its own text whole.
 */
export function parseLin(text: string): { types: LinType[]; errors: LinError[] } {
  const types: LinType[] = [];
  const errors: LinError[] = [];
  let header: { name: string; description: string; line: number } | null = null;
  let broken = false;
  const close = (): void => {
    if (header !== null && !broken) errors.push({ line: header.line, code: 'noPattern' });
    header = null;
    broken = false;
  };
  const fail = (line: number, code: LinErrorCode): void => {
    errors.push({ line, code });
    broken = true;
  };
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith(';')) return;
    if (trimmed.startsWith('*')) {
      close();
      const comma = trimmed.indexOf(',');
      header = { name: (comma < 0 ? trimmed.slice(1) : trimmed.slice(1, comma)).trim(), description: comma < 0 ? '' : trimmed.slice(comma + 1).trim(), line };
      return;
    }
    if (header === null) {
      errors.push({ line, code: 'noHeader' });
      return;
    }
    if (broken) return;
    const parts = splitTop(withoutComment(trimmed));
    if (parts[0].toUpperCase() !== 'A') return fail(line, 'badAlignment');
    const elements: LinElement[] = [];
    for (const part of parts.slice(1)) {
      if (part.startsWith('[')) {
        const complex = part.endsWith(']') ? complexOf(part.slice(1, -1)) : null;
        if (complex === null) return fail(line, 'badComplex');
        elements.push(complex);
        continue;
      }
      const length = numberOf(part);
      if (length === null) return fail(line, 'badNumber');
      elements.push({ kind: 'dash', length });
    }
    if (elements.length > LIN_MAX_ELEMENTS) return fail(line, 'tooManyElements');
    types.push({ name: header.name, description: header.description, elements });
    header = null;
  });
  close();
  return { types, errors };
}

const format = (value: number): string => String(value);

function complexText(element: Exclude<LinElement, { kind: 'dash' }>): string {
  const head = element.kind === 'text' ? [`"${element.text}"`, element.style] : [element.shape, element.file];
  const settings: string[] = [];
  if (element.scale !== undefined) settings.push(`S=${format(element.scale)}`);
  if (element.rotation !== undefined) settings.push(`${{ relative: 'R', absolute: 'A', upright: 'U' }[element.rotation.mode]}=${format(element.rotation.angle)}`);
  if (element.x !== undefined) settings.push(`X=${format(element.x)}`);
  if (element.y !== undefined) settings.push(`Y=${format(element.y)}`);
  return `[${[...head, ...settings].join(',')}]`;
}

/** The text of a `.lin` file for these line types. Throws for one with more than 12 elements, or a text AutoCAD cannot hold. */
export function writeLin(types: readonly LinType[]): string {
  let out = '';
  for (const type of types) {
    if (type.elements.length > LIN_MAX_ELEMENTS) throw new Error(`The line type ${type.name} has ${type.elements.length} elements; a .lin holds ${LIN_MAX_ELEMENTS}.`);
    const parts = type.elements.map((element) => {
      if (element.kind === 'dash') return format(element.length);
      if (element.kind === 'text' && element.text.includes('"')) throw new Error(`The text "${element.text}" has a quote, which a .lin cannot hold.`);
      return complexText(element);
    });
    out += `*${type.name},${type.description}\nA${parts.map((part) => `,${part}`).join('')}\n`;
  }
  return out;
}
