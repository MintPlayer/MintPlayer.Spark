import { SINGLE_SPACING } from './metrics';
import { initialParagraph, scanMText } from './mtext-codes';
import type { MTextFormat, ParagraphProps } from './mtext-codes';
import type { Font, FontRequest, FontSet, LineTextInput, PlacedGlyph, RichTextInput, RunColor, TextEngine, TextLayout, TextRule, TextStyleInfo } from './types';

// Where TEXT's and MTEXT's lines are drawn, in text heights (annotation PRD D3). AutoCAD does not document these; they are ours.
const UNDERLINE_Y = -0.15;
const OVERLINE_Y = 1.2;
const STRIKE_Y = 0.45;
/** The letters of a stacked fraction, as a part of the text's height, and how the stack is built around its bar. */
const STACK_SCALE = 0.7;
const STACK_NUMERATOR_Y = 0.5;
const STACK_DENOMINATOR_Y = -0.25;
const STACK_BAR_Y = 0.37;
const STACK_PAD = 0.05;
/** A tab without a stop to go to: this many text heights. */
const DEFAULT_TAB = 4;
const DEFAULT_DESCENT = 0.3;

/** A thing on a line: a character, a space, a tab, a stack or a break. */
interface Atom {
  kind: 'glyph' | 'space' | 'tab' | 'stack' | 'strut' | 'newline' | 'colbreak';
  char: string;
  font: Font;
  height: number;
  width: number;
  oblique: number;
  /** In drawing units, tracking included. A tab's is set when it is placed. */
  advance: number;
  color: RunColor;
  underline: boolean;
  overline: boolean;
  strike: boolean;
  align: 0 | 1 | 2;
  children?: { atom: Atom; dx: number; dy: number }[];
  rules?: { x1: number; y1: number; x2: number; y2: number }[];
}

/** TEXT's `%%` codes switch these on and off through the text. */
interface Toggles {
  underline: boolean;
  overline: boolean;
  strike: boolean;
}

/** What a character of a text is drawn as, after the `%%` codes. */
type Piece = { char: string } | { toggle: keyof Toggles };

/** `%%c` diameter, `%%d` degree, `%%p` plus-minus, `%%%` percent, `%%nnn` a character by its code, `%%u %%o %%k` toggles. */
function expandPercent(text: string, font: Font): Piece[] {
  const out: Piece[] = [];
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== '%' || chars[i + 1] !== '%') {
      out.push({ char: chars[i] });
      continue;
    }
    const code = (chars[i + 2] ?? '').toLowerCase();
    if (code === 'c') {
      out.push({ char: font.has('⌀') ? '⌀' : 'Ø' });
      i += 2;
    } else if (code === 'd') {
      out.push({ char: '°' });
      i += 2;
    } else if (code === 'p') {
      out.push({ char: '±' });
      i += 2;
    } else if (code === '%') {
      out.push({ char: '%' });
      i += 2;
    } else if (code === 'u') {
      out.push({ toggle: 'underline' });
      i += 2;
    } else if (code === 'o') {
      out.push({ toggle: 'overline' });
      i += 2;
    } else if (code === 'k') {
      out.push({ toggle: 'strike' });
      i += 2;
    } else if (/\d/.test(code) && /^\d{3}$/.test(chars.slice(i + 2, i + 5).join(''))) {
      out.push({ char: String.fromCharCode(Number(chars.slice(i + 2, i + 5).join(''))) });
      i += 4;
    } else {
      out.push({ char: '%' });
    }
  }
  return out;
}

interface AtomLook {
  font: Font;
  height: number;
  width: number;
  oblique: number;
  tracking: number;
  color: RunColor;
  underline: boolean;
  overline: boolean;
  strike: boolean;
  align: 0 | 1 | 2;
}

const atomOf = (char: string, look: AtomLook): Atom => ({
  kind: char === ' ' || char === ' ' ? 'space' : char === '\t' ? 'tab' : 'glyph',
  char,
  font: look.font,
  height: look.height,
  width: look.width,
  oblique: look.oblique + look.font.oblique,
  advance: char === '\t' ? 0 : look.font.advance(char) * look.height * look.width * look.tracking,
  color: look.color,
  underline: look.underline,
  overline: look.overline,
  strike: look.strike,
  align: look.align,
});

/** The atoms of a text in one look; the `%%` codes are followed through `toggles`. */
function atomsOf(text: string, look: AtomLook, toggles: Toggles): Atom[] {
  const atoms: Atom[] = [];
  for (const piece of expandPercent(text, look.font)) {
    if ('toggle' in piece) toggles[piece.toggle] = !toggles[piece.toggle];
    else
      atoms.push(
        atomOf(piece.char, {
          ...look,
          underline: look.underline || toggles.underline,
          overline: look.overline || toggles.overline,
          strike: look.strike || toggles.strike,
        }),
      );
  }
  return atoms;
}

const widthOf = (atoms: readonly Atom[]): number => atoms.reduce((sum, a) => sum + a.advance, 0);

const fontRequest = (style: TextStyleInfo, format: MTextFormat | undefined): FontRequest => {
  if (format === undefined) return style.font;
  const named = format.font !== undefined;
  return {
    name: named ? (format.font as string) : style.font.name,
    // A `\f` code replaces the style's file, and with it the style's big font.
    bigFont: named ? undefined : style.font.bigFont,
    bold: named ? format.bold : style.font.bold === true || format.bold,
    italic: named ? format.italic : style.font.italic === true || format.italic,
  };
};

/** Turns a layout upside down or backward: the whole of it, about the origin. */
function mirrored(layout: TextLayout, backward: boolean, upsideDown: boolean): TextLayout {
  if (!backward && !upsideDown) return layout;
  const fx = backward ? -1 : 1;
  const fy = upsideDown ? -1 : 1;
  const glyphs = layout.glyphs.map((g) => ({
    ...g,
    x: g.x * fx,
    y: g.y * fy,
    advance: g.advance * fx,
    ...(backward ? { backward: true } : {}),
    ...(upsideDown ? { upsideDown: true } : {}),
  }));
  const rules = layout.rules.map((r) => ({ ...r, x1: r.x1 * fx, x2: r.x2 * fx, y1: r.y1 * fy, y2: r.y2 * fy }));
  const [x0, y0, x1, y1] = layout.box;
  return { ...layout, glyphs, rules, box: [Math.min(x0 * fx, x1 * fx), Math.min(y0 * fy, y1 * fy), Math.max(x0 * fx, x1 * fx), Math.max(y0 * fy, y1 * fy)] };
}

const EMPTY: TextLayout = { glyphs: [], rules: [], box: [0, 0, 0, 0], width: 0, height: 0, lines: 0 };

/** A line's atoms as glyphs and rules, the pen starting at (x, baseline). Returns where the pen ends. */
function emit(atoms: readonly Atom[], x: number, baseline: number, lineHeight: number, glyphs: PlacedGlyph[], rules: TextRule[]): number {
  let pen = x;
  // Rules: a stretch of atoms with the same flag and colour is one line.
  const runs: { x1: number; x2: number; atom: Atom; kind: 'underline' | 'overline' | 'strike'; y: number }[] = [];
  const touch = (kind: 'underline' | 'overline' | 'strike', atom: Atom, x1: number, x2: number, y: number): void => {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind && Math.abs(last.x2 - x1) < 1e-9 && last.y === y && JSON.stringify(last.atom.color) === JSON.stringify(atom.color)) last.x2 = x2;
    else runs.push({ x1, x2, atom, kind, y });
  };
  for (const a of atoms) {
    const dy = a.align === 0 ? 0 : ((lineHeight - a.height) * a.align) / 2;
    const y = baseline + dy;
    if (a.kind === 'glyph' || a.kind === 'space') {
      glyphs.push({ char: a.char, font: a.font, x: pen, y, height: a.height, width: a.width, oblique: a.oblique, advance: a.advance, color: a.color });
    } else if (a.kind === 'stack') {
      for (const c of a.children ?? []) {
        glyphs.push({ char: c.atom.char, font: c.atom.font, x: pen + c.dx, y: y + c.dy, height: c.atom.height, width: c.atom.width, oblique: c.atom.oblique, advance: c.atom.advance, color: c.atom.color });
      }
      for (const r of a.rules ?? []) rules.push({ x1: pen + r.x1, y1: y + r.y1, x2: pen + r.x2, y2: y + r.y2, color: a.color });
    }
    if (a.kind !== 'strut' && a.kind !== 'newline' && a.kind !== 'colbreak') {
      if (a.underline) touch('underline', a, pen, pen + a.advance, y + UNDERLINE_Y * a.height);
      if (a.overline) touch('overline', a, pen, pen + a.advance, y + OVERLINE_Y * a.height);
      if (a.strike) touch('strike', a, pen, pen + a.advance, y + STRIKE_Y * a.height);
    }
    pen += a.advance;
  }
  for (const r of runs) rules.push({ x1: r.x1, y1: r.y, x2: r.x2, y2: r.y, color: r.atom.color });
  return pen;
}

/** A single line of text: TEXT, ATTRIB, ATTDEF. */
function layoutLine(fonts: FontSet, input: LineTextInput): TextLayout {
  const value = typeof input.value === 'string' ? input.value : '';
  const font = fonts.font(input.style.font);
  const finite = (n: number, fallback: number): number => (Number.isFinite(n) ? n : fallback);
  const height = finite(input.height, 0);
  if (value === '' || !(height > 0)) return EMPTY;
  const width = finite(input.style.width, 1) * finite(input.width, 1);
  const oblique = finite(input.style.oblique, 0) + finite(input.oblique, 0);
  const make = (h: number, w: number): Atom[] =>
    atomsOf(value, { font, height: h, width: w, oblique, tracking: 1, color: undefined, underline: false, overline: false, strike: false, align: 0 }, { underline: false, overline: false, strike: false });
  let h = height;
  let w = width <= 0 ? 1 : width;
  let atoms = make(h, w);
  const natural = widthOf(atoms);
  const length = input.length ?? 0;
  if ((input.horizontal === 'aligned' || input.horizontal === 'fit') && length > 0 && natural > 0) {
    const k = length / natural;
    if (input.horizontal === 'aligned') h = height * k;
    else w = w * k;
    atoms = make(h, w);
  }
  const total = widthOf(atoms);
  const x0 = input.horizontal === 'center' || input.horizontal === 'middle' ? -total / 2 : input.horizontal === 'right' ? -total : 0;
  const descent = font.descent ?? DEFAULT_DESCENT;
  const vertical = input.horizontal === 'middle' ? 'middle' : input.vertical;
  const baseline = vertical === 'bottom' ? descent * h : vertical === 'middle' ? -h / 2 : vertical === 'top' ? -h : 0;
  const glyphs: PlacedGlyph[] = [];
  const rules: TextRule[] = [];
  emit(atoms, x0, baseline, h, glyphs, rules);
  return mirrored({ glyphs, rules, box: [x0, baseline, x0 + total, baseline + h], width: total, height: h, lines: 1 }, input.style.backward, input.style.upsideDown);
}

/** One line of a formatted text, before it is placed. */
interface Line {
  atoms: Atom[];
  props: ParagraphProps;
  first: boolean;
  /** The last line of its paragraph: not justified. */
  last: boolean;
  /** The line ends in a column break. */
  columnBreak: boolean;
  startX: number;
  /** Where the line may not go beyond; 0 for no limit. */
  limit: number;
}

interface Paragraph {
  props: ParagraphProps;
  atoms: Atom[];
}

function layoutRich(fonts: FontSet, input: RichTextInput): TextLayout {
  const value = typeof input.value === 'string' ? input.value : '';
  const baseHeight = Number.isFinite(input.height) ? input.height : 0;
  if (value === '' || !(baseHeight > 0)) return EMPTY;
  const style = input.style;
  const columns = input.columns !== undefined && input.columns.count > 1 && input.columns.width > 0 ? input.columns : undefined;
  const count = columns?.count ?? 1;
  const regionWidth = columns !== undefined ? columns.width : input.boxWidth > 0 ? input.boxWidth : 0;
  const gutter = columns?.gutter ?? 0;

  // 1. The text as paragraphs of atoms.
  const paragraphs: Paragraph[] = [{ props: initialParagraph(), atoms: [] }];
  let props = initialParagraph();
  const toggles: Toggles = { underline: false, overline: false, strike: false };
  const lookOf = (format: MTextFormat, scale = 1): AtomLook => {
    const font = fonts.font(fontRequest(style, format));
    const height = (format.height ?? baseHeight) * format.heightScale * scale;
    return {
      font,
      height,
      width: format.width ?? 1,
      oblique: format.oblique ?? 0,
      tracking: format.tracking,
      color: format.color,
      underline: format.underline,
      overline: format.overline,
      strike: format.strike,
      align: format.align,
    };
  };
  const current = (): Paragraph => paragraphs[paragraphs.length - 1];
  for (const item of scanMText(value)) {
    if (item.kind === 'text') {
      current().atoms.push(...atomsOf(item.text, lookOf(item.format), toggles));
    } else if (item.kind === 'paragraph') {
      props = item.props;
      // Codes at the start of a paragraph are the paragraph's; a later one begins the rest.
      if (current().atoms.length === 0) current().props = props;
    } else if (item.kind === 'break') {
      const look = lookOf(item.format);
      if (item.code === 'P') {
        // An empty paragraph still has the height of its text.
        if (current().atoms.length === 0) current().atoms.push({ ...atomOf('', look), kind: 'strut', advance: 0 });
        paragraphs.push({ props, atoms: [] });
      } else current().atoms.push({ ...atomOf('', look), kind: item.code === 'N' ? 'colbreak' : 'newline', advance: 0 });
    } else {
      current().atoms.push(stackAtom(item.numerator, item.denominator, item.divider, lookOf(item.format), toggles));
    }
  }
  if (current().atoms.length === 0 && paragraphs.length > 1) current().atoms.push({ ...atomOf('', lookOf(initialFormatLike())), kind: 'strut', advance: 0 });
  const defaultTab = DEFAULT_TAB * baseHeight;

  // 2. Lines: words wrap at the region's width.
  const tabAdvance = (x: number, p: ParagraphProps): number => {
    const stop = p.tabs.find((t) => t.position > x + 1e-9);
    return stop !== undefined ? stop.position - x : defaultTab - (x % defaultTab);
  };
  const place = (atoms: readonly Atom[], startX: number): number => {
    let x = startX;
    for (const a of atoms) {
      if (a.kind === 'tab') a.advance = tabAdvance(x, currentProps);
      x += a.advance;
    }
    return x;
  };
  let currentProps = initialParagraph();
  const lines: Line[] = [];
  for (const paragraph of paragraphs) {
    const p = paragraph.props;
    currentProps = p;
    const limitFor = regionWidth > 0 ? regionWidth - p.right : 0;
    let first = true;
    let cur: Atom[] = [];
    const startOf = (isFirst: boolean): number => p.left + (isFirst ? p.indent : 0);
    const finish = (columnBreak: boolean, last: boolean): void => {
      lines.push({ atoms: cur, props: p, first, last, columnBreak, startX: startOf(first), limit: limitFor });
      first = false;
      cur = [];
    };
    for (const atom of paragraph.atoms) {
      if (atom.kind === 'newline') {
        finish(false, false);
        continue;
      }
      if (atom.kind === 'colbreak') {
        finish(true, true);
        continue;
      }
      if (cur.length === 0 && !first && atom.kind === 'space') continue;
      cur.push(atom);
      if (limitFor <= 0 || atom.kind === 'space' || atom.kind === 'strut') continue;
      const startX = startOf(first);
      if (place(cur, startX) <= limitFor + 1e-9) continue;
      // Too long: back to the last space that has text before it.
      let at = -1;
      for (let i = cur.length - 2; i > 0; i--) {
        if (cur[i].kind === 'space' && cur.slice(0, i).some((a) => a.kind !== 'space')) {
          at = i;
          break;
        }
      }
      if (at < 0) continue;
      let head = cur.slice(0, at + 1);
      const tail = cur.slice(at + 1);
      while (head.length > 0 && head[head.length - 1].kind === 'space') head = head.slice(0, -1);
      cur = head;
      finish(false, false);
      cur = tail;
    }
    finish(false, true);
  }
  // A column break at the very end gives no empty line.
  while (lines.length > 1 && lines[lines.length - 1].atoms.length === 0 && lines[lines.length - 1].last && lines[lines.length - 2].columnBreak) lines.pop();

  // 3. Where each line goes: x by the paragraph's alignment, baselines by the spacing, columns by their heights.
  const factor = Number.isFinite(input.lineSpacing) && input.lineSpacing > 0 ? input.lineSpacing : 1;
  const nominal = SINGLE_SPACING * factor * baseHeight;
  const heightOf = (line: Line): number => Math.max(0, ...line.atoms.map((a) => a.height));
  interface Placed {
    line: Line;
    column: number;
    baseline: number;
    height: number;
    x: number;
    extra: number;
  }
  const placed: Placed[] = [];
  let column = 0;
  let used = 0;
  let previous: Placed | undefined;
  const naturalRegion = regionWidth > 0 ? regionWidth : Math.max(0, ...lines.map((l) => (currentProps = l.props, place(l.atoms, l.startX))));
  for (const line of lines) {
    currentProps = line.props;
    const natural = place(line.atoms, line.startX);
    const height = heightOf(line) || baseHeight;
    const pitch = previous === undefined ? 0 : input.exactSpacing ? nominal : Math.max(nominal, SINGLE_SPACING * factor * height);
    const limitHeight = columns?.heights[column] ?? 0;
    if (previous !== undefined && column < count - 1 && ((previous.line.columnBreak) || (limitHeight > 0 && used + pitch > limitHeight + 1e-9))) {
      column++;
      used = 0;
      previous = undefined;
    }
    const baseline = previous === undefined ? -height : previous.baseline - pitch;
    used = -baseline;
    const right = naturalRegion - line.props.right;
    const space = Math.max(0, right - line.startX);
    const text = natural - line.startX;
    let x = line.startX;
    let extra = 0;
    const align = line.props.align;
    if (align === 'center') x = line.startX + (space - text) / 2;
    else if (align === 'right') x = line.startX + space - text;
    else if ((align === 'justify' && !line.last) || align === 'distribute') extra = space - text;
    const item: Placed = { line, column, baseline, height, x, extra };
    placed.push(item);
    previous = item;
  }

  // 4. Out into glyphs, with the attachment point at the origin.
  const regionTotal = columns !== undefined ? count * columns.width + (count - 1) * gutter : naturalRegion;
  const col = (input.attachment - 1) % 3;
  const row = Math.floor((input.attachment - 1) / 3);
  const left = col === 1 ? -regionTotal / 2 : col === 2 ? -regionTotal : 0;
  const columnHeights = new Array<number>(count).fill(0);
  for (const p of placed) columnHeights[p.column] = Math.max(columnHeights[p.column], -p.baseline);
  const totalHeight = Math.max(...columnHeights);
  const shift = row === 1 ? totalHeight / 2 : row === 2 ? totalHeight : 0;
  const glyphs: PlacedGlyph[] = [];
  const rules: TextRule[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of placed) {
    const origin = left + p.column * ((columns?.width ?? 0) + gutter);
    currentProps = p.line.props;
    place(p.line.atoms, p.line.startX);
    // Justified lines share the extra room between their spaces.
    const spaces = p.line.atoms.filter((a) => a.kind === 'space').length;
    let pen = origin + p.x;
    const lineStart = pen;
    if (p.extra > 0 && spaces > 0) {
      const share = p.extra / spaces;
      const parts: Atom[][] = [[]];
      for (const a of p.line.atoms) {
        parts[parts.length - 1].push(a);
        if (a.kind === 'space') parts.push([]);
      }
      pen = origin + p.line.startX;
      const widen = (a: Atom): Atom => (a.kind === 'space' ? { ...a, advance: a.advance + share } : a);
      pen = emit(p.line.atoms.map(widen), pen, p.baseline + shift, p.height, glyphs, rules);
    } else if (p.line.atoms.length > 0) {
      pen = emit(p.line.atoms, pen, p.baseline + shift, p.height, glyphs, rules);
    }
    if (p.line.atoms.some((a) => a.kind !== 'strut')) {
      minX = Math.min(minX, lineStart);
      maxX = Math.max(maxX, pen);
    }
  }
  if (!Number.isFinite(minX)) {
    minX = left;
    maxX = left;
  }
  return { glyphs, rules, box: [minX, shift - totalHeight, maxX, shift], width: maxX - minX, height: totalHeight, lines: placed.length };
}

/** The format of text with no codes, for a paragraph that is empty at the end. */
function initialFormatLike(): MTextFormat {
  return { bold: false, italic: false, underline: false, overline: false, strike: false, heightScale: 1, tracking: 1, color: undefined, align: 0 };
}

/** A stacked fraction (`\Sa/b;`), tolerance (`a^b`) or slashed (`a#b`): two small texts, one over the other. */
function stackAtom(numerator: string, denominator: string, divider: '/' | '^' | '#' | '', look: AtomLook, toggles: Toggles): Atom {
  const h = look.height;
  const small: AtomLook = { ...look, height: h * STACK_SCALE };
  const top = atomsOf(numerator, small, toggles);
  const bottom = atomsOf(denominator, small, toggles);
  const children: { atom: Atom; dx: number; dy: number }[] = [];
  const rules: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const pad = STACK_PAD * h;
  const nw = widthOf(top);
  const dw = widthOf(bottom);
  let width: number;
  const put = (atoms: Atom[], x: number, dy: number): void => {
    let pen = x;
    for (const a of atoms) {
      if (a.kind !== 'tab') children.push({ atom: a, dx: pen, dy });
      pen += a.advance;
    }
  };
  if (divider === '#') {
    // A slanted bar: the top left and the bottom right.
    const slash = 0.3 * h;
    put(top, pad, STACK_NUMERATOR_Y * h);
    put(bottom, pad + nw + slash, STACK_DENOMINATOR_Y * h);
    rules.push({ x1: pad + nw, y1: STACK_DENOMINATOR_Y * h, x2: pad + nw + slash, y2: (STACK_NUMERATOR_Y + STACK_SCALE) * h });
    width = nw + dw + slash + 2 * pad;
  } else {
    const inner = Math.max(nw, dw);
    put(top, pad + (inner - nw) / 2, STACK_NUMERATOR_Y * h);
    put(bottom, pad + (inner - dw) / 2, STACK_DENOMINATOR_Y * h);
    if (divider === '/') rules.push({ x1: pad, y1: STACK_BAR_Y * h, x2: pad + inner, y2: STACK_BAR_Y * h });
    width = inner + 2 * pad;
  }
  return { ...atomOf('', look), kind: 'stack', advance: width, children, rules };
}

/** The layout of TEXT and MTEXT. Never throws: a broken code or a missing font draws less, not nothing at all. */
export function createTextEngine(fonts: FontSet): TextEngine {
  return {
    line(input) {
      try {
        return layoutLine(fonts, input);
      } catch {
        return EMPTY;
      }
    },
    rich(input) {
      try {
        return layoutRich(fonts, input);
      } catch {
        return EMPTY;
      }
    },
  };
}
