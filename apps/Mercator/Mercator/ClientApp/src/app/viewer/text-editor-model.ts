import type { MTextColor, MTextParagraph, MTextRun } from '@mintplayer/mercator-snap';

// The MTEXT editor's model (styles PRD D39, S6): the contenteditable's DOM read as paragraphs of runs, which `buildMText`
// makes into MTEXT codes, and paragraphs written as the DOM the editor shows. The DOM carries bold, italic and underline as
// tags, a height in drawing units as `data-h` on a span, and a colour as the span's `style.color`.

interface Format {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  height?: number;
  color?: MTextColor;
}

/** AutoCAD's first nine colour indexes as the editor shows them; any other index is shown mid grey. */
const ACI_RGB: Readonly<Record<number, readonly [number, number, number]>> = {
  1: [255, 0, 0],
  2: [255, 255, 0],
  3: [0, 255, 0],
  4: [0, 255, 255],
  5: [0, 0, 255],
  6: [255, 0, 255],
  7: [255, 255, 255],
  8: [128, 128, 128],
  9: [192, 192, 192],
};

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A colour as CSS: a true colour, or the index's usual one. */
export function cssColor(color: MTextColor): string {
  const [r, g, b] = 'rgb' in color ? color.rgb : (ACI_RGB[color.aci] ?? [128, 128, 128]);
  return `rgb(${r}, ${g}, ${b})`;
}

/** `rgb(r, g, b)` or `#rrggbb` as a colour; null for anything else (a named colour, empty). */
export function parseCssColor(text: string): MTextColor | null {
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(text.trim());
  if (rgb !== null) return { rgb: [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] };
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text.trim());
  return hex === null ? null : { rgb: [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)] };
}

/**
 * The paragraphs as the editor's HTML: a `<div>` each (what a contenteditable makes of Enter), a run in tags for its
 * formats. `cssPerUnit` turns a run's height in drawing units into the pixels it is shown at.
 */
export function paragraphsToHtml(paragraphs: readonly MTextParagraph[], cssPerUnit: number): string {
  return paragraphs
    .map((paragraph) => {
      const runs = paragraph.map((run) => {
        let html = escapeHtml(run.text);
        if (run.underline === true) html = `<u>${html}</u>`;
        if (run.italic === true) html = `<i>${html}</i>`;
        if (run.bold === true) html = `<b>${html}</b>`;
        const style: string[] = [];
        if (run.color !== undefined) style.push(`color: ${cssColor(run.color)}`);
        if (run.height !== undefined) style.push(`font-size: ${(run.height * cssPerUnit).toFixed(2)}px`);
        const data = run.height === undefined ? '' : ` data-h="${run.height}"`;
        return style.length === 0 ? html : `<span${data} style="${style.join('; ')}">${html}</span>`;
      });
      return `<div>${runs.length === 0 ? '<br>' : runs.join('')}</div>`;
    })
    .join('');
}

const sameColor = (a: MTextColor | undefined, b: MTextColor | undefined): boolean => {
  if (a === undefined || b === undefined) return a === b;
  return 'rgb' in a && 'rgb' in b && a.rgb[0] === b.rgb[0] && a.rgb[1] === b.rgb[1] && a.rgb[2] === b.rgb[2];
};

const sameFormat = (a: Format, b: Format): boolean => a.bold === b.bold && a.italic === b.italic && a.underline === b.underline && a.height === b.height && sameColor(a.color, b.color);

const BLOCKS = new Set(['DIV', 'P', 'LI', 'H1', 'H2', 'H3']);

function formatOf(element: HTMLElement, inherited: Format): Format {
  const format: Format = { ...inherited };
  const tag = element.tagName;
  const style = element.style;
  if (tag === 'B' || tag === 'STRONG' || style.fontWeight === 'bold' || Number(style.fontWeight) >= 600) format.bold = true;
  if (tag === 'I' || tag === 'EM' || style.fontStyle === 'italic') format.italic = true;
  if (tag === 'U' || style.textDecoration.includes('underline')) format.underline = true;
  const height = Number(element.dataset['h']);
  if (Number.isFinite(height) && height > 0) format.height = height;
  const colour = tag === 'FONT' && element.getAttribute('color') !== null ? parseCssColor(element.getAttribute('color')!) : parseCssColor(style.color);
  if (colour !== null) format.color = colour;
  return format;
}

/** The paragraphs a contenteditable holds: blocks and line breaks are paragraph breaks, runs of one look are one run. */
export function htmlToParagraphs(root: HTMLElement): MTextParagraph[] {
  const paragraphs: MTextRun[][] = [];
  let current: MTextRun[] | null = null;
  const closeLine = (): void => {
    paragraphs.push(current ?? []);
    current = null;
  };
  const text = (value: string, format: Format): void => {
    if (value === '') return;
    current ??= [];
    const last: MTextRun | undefined = current[current.length - 1];
    if (last !== undefined && sameFormat(last, format)) current[current.length - 1] = { ...last, text: last.text + value };
    else current.push({ text: value, ...format });
  };
  const walk = (node: Node, format: Format): void => {
    if (node.nodeType === 3) {
      text(node.nodeValue ?? '', format);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === 'BR') {
      closeLine();
      return;
    }
    const own = formatOf(node, format);
    const block = BLOCKS.has(node.tagName);
    // A block starts a new paragraph after the text before it, and ends its own.
    if (block && current !== null && (current as MTextRun[]).length > 0) closeLine();
    for (const child of Array.from(node.childNodes)) walk(child, own);
    if (block && current !== null) closeLine();
    else if (block && node.childNodes.length === 0) closeLine();
  };
  for (const child of Array.from(root.childNodes)) walk(child, {});
  if (current !== null) closeLine();
  return paragraphs.length === 0 ? [[]] : paragraphs;
}
