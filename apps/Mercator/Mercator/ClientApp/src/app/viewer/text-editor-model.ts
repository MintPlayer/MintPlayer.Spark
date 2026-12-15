import { buildEditorMText, isOpaque, mtextPlain, scanMText, tokenizeMText, type EditorOpaque, type EditorParagraph, type EditorPiece, type EditorRun, type RunColor } from '@mintplayer/mercator-text';
import { cssFontFamily } from './text-editor-fonts';

// The MTEXT editor's model (annotation PRD D3, M3). The contenteditable's DOM is read as `EditorParagraph`s of `@mintplayer/mercator-text`
// (runs with formats, and what the editor cannot show kept as opaque pieces), and paragraphs are written back as DOM nodes. The
// DOM is only ever built with `createElement` and `createTextNode`, never from a string: the texts come from other people's files.
// Every change of structure (a format on the selection, a paste, a fraction) is made on the paragraphs and written back, so the DOM
// never holds nested or stray spans. A position in the text is an offset: a character is 1, an opaque piece is 1, and the break
// between two paragraphs is 1.

/** What a run carries besides its text. */
export type RunFormat = Omit<EditorRun, 'text'>;

/** A change to a format: a value sets it, null removes it. */
export type FormatPatch = { [K in keyof RunFormat]?: RunFormat[K] | null };

/** The texts that name the opaque pieces, for the people who cannot see them (translated by the component). */
export interface EditorLabels {
  readonly stack: string;
  readonly columnBreak: string;
  readonly lineBreak: string;
  readonly paragraphSettings: string;
  readonly otherCode: string;
}

export const PLAIN_LABELS: EditorLabels = {
  stack: 'Stacked fraction',
  columnBreak: 'Column break',
  lineBreak: 'Line break',
  paragraphSettings: 'Paragraph settings',
  otherCode: 'Formatting code',
};

export type Alignment = 'left' | 'center' | 'right' | 'justify';

const FLAGS = ['bold', 'italic', 'underline', 'overline', 'strike'] as const;
type Flag = (typeof FLAGS)[number];
const FLAG_ATTRIBUTE: Readonly<Record<Flag, string>> = { bold: 'b', italic: 'i', underline: 'u', overline: 'o', strike: 'k' };

/** AutoCAD's first nine colour indexes as the editor shows them; white (7) is shown dark, as the page is light. */
const ACI_RGB: Readonly<Record<number, readonly [number, number, number]>> = {
  1: [255, 0, 0],
  2: [255, 255, 0],
  3: [0, 255, 0],
  4: [0, 255, 255],
  5: [0, 0, 255],
  6: [255, 0, 255],
  7: [17, 17, 17],
  8: [128, 128, 128],
  9: [192, 192, 192],
};

const hex2 = (n: number): string => n.toString(16).padStart(2, '0');

/** A colour as CSS; null for the text's own (none, ByBlock 0, ByLayer 256). */
export function cssColor(color: RunColor): string | null {
  if (color === undefined) return null;
  if ('rgb' in color) return `#${hex2((color.rgb >> 16) & 255)}${hex2((color.rgb >> 8) & 255)}${hex2(color.rgb & 255)}`;
  if (color.index === 0 || color.index === 256) return null;
  const [r, g, b] = ACI_RGB[color.index] ?? [128, 128, 128];
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

/** `#rrggbb` or `rgb(r, g, b)` as a true colour; null for anything else. */
export function parseCssColor(text: string): RunColor | null {
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(text.trim());
  if (rgb !== null) return { rgb: ((Number(rgb[1]) & 255) << 16) | ((Number(rgb[2]) & 255) << 8) | (Number(rgb[3]) & 255) };
  const hex = /^#([0-9a-f]{6})$/i.exec(text.trim());
  return hex === null ? null : { rgb: parseInt(hex[1], 16) };
}

const colorAttribute = (color: RunColor): string => (color === undefined ? '' : 'rgb' in color ? `c:${color.rgb}` : `i:${color.index}`);

function colorFromAttribute(text: string): RunColor {
  const m = /^([ic]):(\d+)$/.exec(text);
  if (m === null) return undefined;
  return m[1] === 'i' ? { index: Number(m[2]) } : { rgb: Number(m[2]) };
}

// ---------- lengths and equality ----------

export const pieceLength = (piece: EditorPiece): number => (isOpaque(piece) ? 1 : piece.text.length);
export const paragraphLength = (paragraph: EditorParagraph): number => paragraph.pieces.reduce((sum, piece) => sum + pieceLength(piece), 0);
/** The length of the whole text, the break between two paragraphs counted as 1. */
export const modelLength = (paragraphs: readonly EditorParagraph[]): number => paragraphs.reduce((sum, p) => sum + paragraphLength(p), 0) + Math.max(0, paragraphs.length - 1);

const formatOfRun = (run: EditorRun): RunFormat => {
  const { text: _text, ...format } = run;
  return format;
};

const formatKey = (format: RunFormat): string =>
  JSON.stringify([format.bold === true, format.italic === true, format.underline === true, format.overline === true, format.strike === true, format.height ?? null, format.heightScale ?? null, format.color ?? null, format.font ?? null, format.extra ?? null]);

/** The text of an opaque piece, or of a run; used to compare. */
export const sameFormat = (a: RunFormat, b: RunFormat): boolean => formatKey(a) === formatKey(b);

/** Joins neighbouring runs of one look and drops empty runs. */
export function normalize(paragraphs: readonly EditorParagraph[]): EditorParagraph[] {
  return paragraphs.map((paragraph) => {
    const pieces: EditorPiece[] = [];
    for (const piece of paragraph.pieces) {
      if (isOpaque(piece)) {
        pieces.push(piece);
        continue;
      }
      if (piece.text === '') continue;
      const last = pieces[pieces.length - 1];
      if (last !== undefined && !isOpaque(last) && sameFormat(formatOfRun(last), formatOfRun(piece))) pieces[pieces.length - 1] = { ...last, text: last.text + piece.text };
      else pieces.push(piece);
    }
    return { prefix: paragraph.prefix, pieces };
  });
}

// ---------- paragraph alignment ----------

const ALIGN_CODE: Readonly<Record<Alignment, string>> = { left: 'l', center: 'c', right: 'r', justify: 'j' };

/** The alignment that a paragraph's own codes set; null for none. */
export function ownAlignment(prefix: string): Alignment | null {
  let found: Alignment | null = null;
  for (const item of scanMText(prefix)) {
    if (item.kind === 'paragraph') found = item.props.align === 'distribute' ? 'justify' : item.props.align;
  }
  return found;
}

/** The alignment of every paragraph: its own, or the one before it (paragraph codes last until the next ones). */
export function alignments(paragraphs: readonly EditorParagraph[]): Alignment[] {
  let current: Alignment = 'left';
  return paragraphs.map((paragraph) => {
    current = ownAlignment(paragraph.prefix) ?? current;
    return current;
  });
}

/** A paragraph's prefix with its alignment set: the last `\p` code gets a `q` item in front, or a new code is written. */
export function withAlignment(prefix: string, align: Alignment): string {
  const codes = prefix.match(/\\p[^;]*;/g);
  if (codes === null) return `${prefix}\\pxq${ALIGN_CODE[align]};`;
  const last = codes[codes.length - 1];
  const at = prefix.lastIndexOf(last);
  const rest = last
    .slice(2, -1)
    .replace(/^x/, '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '' && !item.startsWith('q'));
  return `${prefix.slice(0, at)}\\px${['q' + ALIGN_CODE[align], ...rest].join(',')};${prefix.slice(at + last.length)}`;
}

/** Sets the alignment of the paragraphs that the offsets touch; a paragraph that already has it is left as it is. */
export function alignRange(paragraphs: readonly EditorParagraph[], start: number, end: number, align: Alignment): EditorParagraph[] {
  const current = alignments(paragraphs);
  let position = 0;
  return paragraphs.map((paragraph, index) => {
    const from = position;
    const to = position + paragraphLength(paragraph);
    position = to + 1;
    const touched = from <= end && to >= start;
    return touched && current[index] !== align ? { ...paragraph, prefix: withAlignment(paragraph.prefix, align) } : paragraph;
  });
}

// ---------- pieces and ranges ----------

/** The pieces between two offsets of one paragraph; an opaque piece is in when its offset is. */
function cutPieces(pieces: readonly EditorPiece[], lo: number, hi: number): EditorPiece[] {
  const result: EditorPiece[] = [];
  let at = 0;
  for (const piece of pieces) {
    const length = pieceLength(piece);
    if (isOpaque(piece)) {
      if (at >= lo && at < hi) result.push(piece);
    } else {
      const from = Math.max(lo, at) - at;
      const to = Math.min(hi, at + length) - at;
      if (to > from) result.push({ ...piece, text: piece.text.slice(from, to) });
    }
    at += length;
  }
  return result;
}

/** The part of the text between two offsets, as paragraphs. The first one keeps the codes of its paragraph. */
export function sliceModel(paragraphs: readonly EditorParagraph[], from: number, to: number): EditorParagraph[] {
  const result: EditorParagraph[] = [];
  let position = 0;
  for (const paragraph of paragraphs) {
    const length = paragraphLength(paragraph);
    if (from <= position + length && to >= position) {
      result.push({ prefix: paragraph.prefix, pieces: cutPieces(paragraph.pieces, Math.max(from, position) - position, Math.min(to, position + length) - position) });
    }
    position += length + 1;
  }
  return result.length === 0 ? [{ prefix: '', pieces: [] }] : result;
}

/** `after`'s first paragraph is joined to `before`'s last: the codes of the earlier one stay, unless it is empty and has none. */
function join(before: readonly EditorParagraph[], after: readonly EditorParagraph[]): EditorParagraph[] {
  const last = before[before.length - 1];
  const first = after[0];
  const prefix = last.pieces.length === 0 && last.prefix === '' ? first.prefix : last.prefix;
  return [...before.slice(0, -1), { prefix, pieces: [...last.pieces, ...first.pieces] }, ...after.slice(1)];
}

/** Replaces what is between two offsets by paragraphs, and says where the caret goes: after what was put in. */
export function replaceRange(paragraphs: readonly EditorParagraph[], start: number, end: number, insert: readonly EditorParagraph[]): { paragraphs: EditorParagraph[]; caret: number } {
  const total = modelLength(paragraphs);
  const left = sliceModel(paragraphs, 0, Math.min(start, end));
  const right = sliceModel(paragraphs, Math.max(start, end), total);
  const filled = insert.length === 0 ? [{ prefix: '', pieces: [] }] : insert;
  const head = join(left, filled);
  return { paragraphs: normalize(join(head, right)), caret: modelLength(head) };
}

/** Applies a format change to the runs between two offsets; opaque pieces are left alone. */
export function formatRange(paragraphs: readonly EditorParagraph[], start: number, end: number, patch: FormatPatch): EditorParagraph[] {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  let position = 0;
  const result = paragraphs.map((paragraph) => {
    const pieces: EditorPiece[] = [];
    for (const piece of paragraph.pieces) {
      const from = position;
      position += pieceLength(piece);
      if (isOpaque(piece) || hi <= from || lo >= position) {
        pieces.push(piece);
        continue;
      }
      const a = Math.max(lo, from) - from;
      const b = Math.min(hi, position) - from;
      if (a > 0) pieces.push({ ...piece, text: piece.text.slice(0, a) });
      pieces.push(patched({ ...piece, text: piece.text.slice(a, b) }, patch));
      if (b < piece.text.length) pieces.push({ ...piece, text: piece.text.slice(b) });
    }
    position += 1;
    return { prefix: paragraph.prefix, pieces };
  });
  return normalize(result);
}

function patched(run: EditorRun, patch: FormatPatch): EditorRun {
  const next: Record<string, unknown> = { ...run };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined || value === false) delete next[key];
    else next[key] = value;
  }
  return next as unknown as EditorRun;
}

/** What the runs between two offsets have in common; a value that differs is `null`. With no run in it, nothing is set. */
export interface SelectionFormat {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly overline: boolean;
  readonly strike: boolean;
  readonly font: string | null | undefined;
  readonly height: number | null | undefined;
  readonly runs: number;
}

export function selectionFormat(paragraphs: readonly EditorParagraph[], start: number, end: number): SelectionFormat {
  const runs: EditorRun[] = [];
  for (const paragraph of sliceModel(paragraphs, Math.min(start, end), Math.max(start, end))) {
    for (const piece of paragraph.pieces) if (!isOpaque(piece)) runs.push(piece);
  }
  const all = (flag: Flag): boolean => runs.length > 0 && runs.every((run) => run[flag] === true);
  const common = <T>(read: (run: EditorRun) => T | undefined): T | null | undefined => {
    if (runs.length === 0) return undefined;
    const first = read(runs[0]);
    return runs.every((run) => read(run) === first) ? first : null;
  };
  return { bold: all('bold'), italic: all('italic'), underline: all('underline'), overline: all('overline'), strike: all('strike'), font: common((r) => r.font), height: common((r) => r.height), runs: runs.length };
}

// ---------- stacked fractions ----------

/** The stack code that a selected `a/b` becomes; null when the text is not a simple fraction (a code's own characters stay out). */
export function stackCodeFor(text: string): { raw: string; text: string } | null {
  const m = /^\s*([^/\\;{}^#\s]+)\s*\/\s*([^/\\;{}^#\s]+)\s*$/.exec(text);
  return m === null ? null : { raw: `\\S${m[1]}/${m[2]};`, text: `${m[1]}/${m[2]}` };
}

/** A piece that the editor cannot show and keeps as it is. */
export const opaquePiece = (raw: string, text: string): EditorOpaque => ({ opaque: raw, text });

// ---------- the DOM, read ----------

const BLOCKS = new Set(['DIV', 'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'TABLE', 'SECTION', 'ARTICLE']);
/** Elements whose text is never text: a pasted page's code, styles and pictures. */
const SKIPPED = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'IMG', 'CANVAS', 'VIDEO', 'AUDIO', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA']);

function withElement(format: RunFormat, element: HTMLElement, trusted: boolean): RunFormat {
  const next: Record<string, unknown> = { ...format };
  const set = (key: Flag, on: boolean): void => {
    if (on) next[key] = true;
    else delete next[key];
  };
  const data = element.dataset;
  if (trusted && data['run'] !== undefined) {
    for (const flag of FLAGS) {
      const value = data[FLAG_ATTRIBUTE[flag]];
      if (value === '1') set(flag, true);
      else if (value === '0') set(flag, false);
    }
    const height = Number(data['h']);
    if (data['h'] !== undefined && Number.isFinite(height) && height > 0) next['height'] = height;
    const scale = Number(data['hs']);
    if (data['hs'] !== undefined && Number.isFinite(scale) && scale > 0) next['heightScale'] = scale;
    if (data['font'] !== undefined) {
      if (data['font'] === '') delete next['font'];
      else next['font'] = data['font'];
    }
    if (data['color'] !== undefined) {
      const color = colorFromAttribute(data['color']);
      if (color === undefined) delete next['color'];
      else next['color'] = color;
    }
    if (data['extra'] !== undefined) {
      if (data['extra'] === '') delete next['extra'];
      else next['extra'] = data['extra'];
    }
    return next as RunFormat;
  }
  const tag = element.tagName;
  const style = element.style;
  const weight = style.fontWeight;
  if (weight !== '') set('bold', weight === 'bold' || weight === 'bolder' || Number(weight) >= 600);
  else if (tag === 'B' || tag === 'STRONG') set('bold', true);
  if (style.fontStyle !== '') set('italic', style.fontStyle === 'italic' || style.fontStyle === 'oblique');
  else if (tag === 'I' || tag === 'EM' || tag === 'CITE') set('italic', true);
  const decoration = `${style.textDecoration} ${style.getPropertyValue('text-decoration-line')}`;
  if (tag === 'U' || tag === 'INS' || decoration.includes('underline')) set('underline', true);
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || decoration.includes('line-through')) set('strike', true);
  if (trusted && decoration.includes('overline')) set('overline', true);
  return next as RunFormat;
}

/**
 * The paragraphs that a contenteditable (or a pasted page's body) holds. A block is a paragraph, a `<br>` that has something after it
 * is a break, a run of one look is one run. `trusted` is for the editor's own DOM, whose `data-` attributes carry the formats and
 * the opaque pieces; with it off (a pasted page) every `data-` attribute is ignored, only bold, italic, underline and strikethrough
 * are kept and the whitespace is collapsed as a browser shows it.
 */
export function readEditor(root: HTMLElement, trusted = true): EditorParagraph[] {
  const paragraphs: EditorParagraph[] = [];
  let current: EditorParagraph | null = null;
  let blockPrefix = '';
  const close = (): void => {
    if (current !== null) paragraphs.push(current);
    current = null;
  };
  const open = (prefix: string): EditorParagraph => {
    if (current !== null && current.pieces.length > 0) close();
    current ??= { prefix, pieces: [] };
    if (prefix !== '' && current.prefix === '') current.prefix = prefix;
    return current;
  };
  const add = (text: string, format: RunFormat): void => {
    const paragraph = current ?? open(blockPrefix);
    const last = paragraph.pieces[paragraph.pieces.length - 1];
    if (last !== undefined && !isOpaque(last) && sameFormat(formatOfRun(last), format)) last.text += text;
    else paragraph.pieces.push({ ...format, text });
  };
  const walk = (node: Node, format: RunFormat): void => {
    if (node.nodeType === 3) {
      let text = (node.nodeValue ?? '').replace(/ /g, ' ');
      if (!trusted) text = text.replace(/\s+/g, ' ');
      const parts = text.split(/\r\n|\r|\n/);
      parts.forEach((part, i) => {
        if (i > 0) close();
        if (part !== '') add(part, format);
      });
      return;
    }
    if (!(node instanceof HTMLElement) || SKIPPED.has(node.tagName.toUpperCase())) return;
    if (node.tagName === 'BR') {
      // A `<br>` that ends its block only keeps the block open: it is not a break.
      if (node.nextSibling !== null) {
        const prefix = current?.prefix ?? blockPrefix;
        close();
        current = { prefix, pieces: [] };
      }
      return;
    }
    if (trusted && node.dataset['opaque'] !== undefined) {
      (current ?? open(blockPrefix)).pieces.push({ opaque: node.dataset['opaque'], text: node.dataset['text'] ?? '' });
      return;
    }
    const own = withElement(format, node, trusted);
    if (BLOCKS.has(node.tagName)) {
      const saved = blockPrefix;
      blockPrefix = trusted ? (node.dataset['prefix'] ?? '') : '';
      open(blockPrefix);
      for (const child of Array.from(node.childNodes)) walk(child, own);
      close();
      blockPrefix = saved;
    } else for (const child of Array.from(node.childNodes)) walk(child, own);
  };
  for (const child of Array.from(root.childNodes)) walk(child, {});
  close();
  if (!trusted) {
    for (const paragraph of paragraphs) {
      const first = paragraph.pieces[0];
      if (first !== undefined && !isOpaque(first)) first.text = first.text.replace(/^ +/, '');
      const last = paragraph.pieces[paragraph.pieces.length - 1];
      if (last !== undefined && !isOpaque(last)) last.text = last.text.replace(/ +$/, '');
    }
  }
  const result = normalize(paragraphs);
  return result.length === 0 ? [{ prefix: '', pieces: [] }] : result;
}

// ---------- the DOM, written ----------

export interface RenderOptions {
  /** The text's own height, in drawing units: a run's height is shown relative to it, in `em`. */
  readonly baseHeight: number;
  readonly labels: EditorLabels;
}

const SHOWN_AS = (raw: string): 'stack' | 'column' | 'line' | 'paragraph' | 'other' => {
  if (raw.startsWith('\\S') || raw.startsWith('\\s')) return 'stack';
  if (raw === '\\N') return 'column';
  if (raw === '\\X') return 'line';
  if (raw.startsWith('\\p')) return 'paragraph';
  return 'other';
};

function renderOpaque(doc: Document, piece: EditorOpaque, labels: EditorLabels): HTMLElement {
  const span = doc.createElement('span');
  const kind = SHOWN_AS(piece.opaque);
  span.className = `opaque opaque-${kind}`;
  span.setAttribute('contenteditable', 'false');
  span.setAttribute('role', 'img');
  span.dataset['opaque'] = piece.opaque;
  span.dataset['text'] = piece.text;
  if (kind === 'stack') {
    const token = tokenizeMText(piece.opaque)[0];
    const numerator = token?.kind === 'stack' ? token.numerator : piece.text;
    const denominator = token?.kind === 'stack' ? token.denominator : '';
    const top = doc.createElement('span');
    top.className = 'stack-top';
    top.textContent = numerator;
    const bottom = doc.createElement('span');
    bottom.className = 'stack-bottom';
    bottom.textContent = denominator;
    span.append(top, bottom);
    span.setAttribute('aria-label', `${labels.stack}: ${numerator}/${denominator}`);
  } else {
    span.setAttribute('aria-label', kind === 'column' ? labels.columnBreak : kind === 'line' ? labels.lineBreak : kind === 'paragraph' ? labels.paragraphSettings : labels.otherCode);
  }
  return span;
}

/** Writes a run's format into a span: the `data-` attributes the reader takes it from, and the style that shows it. */
export function renderRun(doc: Document, run: EditorRun, options: RenderOptions): HTMLElement {
  const span = doc.createElement('span');
  span.dataset['run'] = '';
  for (const flag of FLAGS) if (run[flag] === true) span.dataset[FLAG_ATTRIBUTE[flag]] = '1';
  if (run.height !== undefined) span.dataset['h'] = String(run.height);
  if (run.heightScale !== undefined) span.dataset['hs'] = String(run.heightScale);
  if (run.font !== undefined) span.dataset['font'] = run.font;
  if (run.color !== undefined) span.dataset['color'] = colorAttribute(run.color);
  if (run.extra !== undefined) span.dataset['extra'] = run.extra;
  const style = span.style;
  if (run.bold === true) style.fontWeight = '700';
  if (run.italic === true) style.fontStyle = 'italic';
  const lines = [run.underline === true ? 'underline' : '', run.overline === true ? 'overline' : '', run.strike === true ? 'line-through' : ''].filter((x) => x !== '');
  if (lines.length > 0) style.setProperty('text-decoration', lines.join(' '));
  if ((run.height !== undefined || run.heightScale !== undefined) && options.baseHeight > 0) {
    style.fontSize = `${(((run.height ?? options.baseHeight) / options.baseHeight) * (run.heightScale ?? 1)).toFixed(3)}em`;
  }
  const family = cssFontFamily(run.font);
  if (family !== '') style.fontFamily = family;
  const colour = run.color === undefined ? null : cssColor(run.color);
  if (colour !== null) style.color = colour;
  span.appendChild(doc.createTextNode(run.text));
  return span;
}

/** The paragraphs as the editor's nodes: a `<div>` each (what Enter makes), the codes of the paragraph in `data-prefix`. */
export function renderParagraphs(doc: Document, paragraphs: readonly EditorParagraph[], options: RenderOptions): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  const align = alignments(paragraphs);
  paragraphs.forEach((paragraph, index) => {
    const div = doc.createElement('div');
    if (paragraph.prefix !== '') div.dataset['prefix'] = paragraph.prefix;
    div.style.textAlign = align[index];
    for (const piece of paragraph.pieces) div.appendChild(isOpaque(piece) ? renderOpaque(doc, piece, options.labels) : renderRun(doc, piece, options));
    if (paragraph.pieces.length === 0) div.appendChild(doc.createElement('br'));
    fragment.appendChild(div);
  });
  return fragment;
}

/** Replaces what the root holds. */
export function writeEditor(root: HTMLElement, paragraphs: readonly EditorParagraph[], options: RenderOptions): void {
  root.replaceChildren(renderParagraphs(root.ownerDocument, paragraphs, options));
}

// ---------- offsets and the selection ----------

function pointOffset(root: HTMLElement, node: Node, offset: number): number {
  const doc = root.ownerDocument;
  const range = doc.createRange();
  range.setStart(root, 0);
  range.setEnd(node, offset);
  const holder = doc.createElement('div');
  holder.appendChild(range.cloneContents());
  return modelLength(readEditor(holder));
}

/** The two ends of a range as offsets into the text. */
export function rangeOffsets(root: HTMLElement, range: Range): { start: number; end: number } {
  return { start: pointOffset(root, range.startContainer, range.startOffset), end: pointOffset(root, range.endContainer, range.endOffset) };
}

const isOpaqueNode = (node: Node): boolean => node instanceof HTMLElement && node.dataset['opaque'] !== undefined;

function childLength(node: Node): number {
  if (isOpaqueNode(node)) return 1;
  return node.nodeName === 'BR' ? 0 : (node.textContent ?? '').length;
}

/** The place in the editor's own DOM (as `writeEditor` makes it) that an offset stands for. */
export function locate(root: HTMLElement, offset: number): { node: Node; offset: number } {
  let rest = offset;
  for (const paragraph of Array.from(root.children)) {
    const children = Array.from(paragraph.childNodes);
    const length = children.reduce((sum, child) => sum + childLength(child), 0);
    if (rest > length) {
      rest -= length + 1;
      continue;
    }
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      const size = childLength(child);
      if (isOpaqueNode(child)) {
        if (rest === 0) return { node: paragraph, offset: i };
        rest -= 1;
      } else if (size > 0 && rest <= size) {
        const text = child.nodeType === 3 ? child : child.firstChild;
        if (text !== null) return { node: text, offset: rest };
      } else rest -= size;
    }
    return { node: paragraph, offset: paragraph.childNodes.length === 1 && paragraph.firstChild?.nodeName === 'BR' ? 0 : paragraph.childNodes.length };
  }
  return { node: root, offset: root.childNodes.length };
}

// ---------- what goes back to the drawing ----------

/** How the paragraphs read, for comparing what the editor opened with what it holds now. */
export const editorSignature = (paragraphs: readonly EditorParagraph[]): string => JSON.stringify(paragraphs);

/**
 * The codes to give back (D3): the string the editor opened on when nothing was changed, so that opening and confirming never
 * alters a text; otherwise the paragraphs as MTEXT codes. `font` is the style's, which bold and italic are asked of.
 */
export function committedCodes(original: string, opened: string, paragraphs: readonly EditorParagraph[], font: string): string {
  return editorSignature(paragraphs) === opened ? original : buildEditorMText(paragraphs, font);
}

/** The plain text of some paragraphs, as the clipboard's text: a paragraph to a line, a stack as `a/b`. */
export function plainText(paragraphs: readonly EditorParagraph[]): string {
  return mtextPlain(buildEditorMText(paragraphs)).replace(/\n$/, '');
}

/** A text as paragraphs of plain runs, a line each. */
export function plainParagraphs(text: string): EditorParagraph[] {
  return text.split(/\r\n|\r|\n/).map((line) => ({ prefix: '', pieces: line === '' ? [] : [{ text: line }] }));
}
