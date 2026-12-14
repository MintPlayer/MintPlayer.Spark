// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildEditorMText, parseEditorMText } from '@mintplayer/mercator-text';
import {
  alignRange,
  committedCodes,
  cssColor,
  editorSignature,
  formatRange,
  locate,
  ownAlignment,
  parseCssColor,
  PLAIN_LABELS,
  rangeOffsets,
  readEditor,
  renderParagraphs,
  replaceRange,
  selectionFormat,
  stackCodeFor,
  withAlignment,
  writeEditor,
} from './text-editor-model';

const OPTIONS = { baseHeight: 2.5, labels: PLAIN_LABELS };

/** The editor as the page makes it: a div holding what `writeEditor` writes. */
const editorOf = (codes: string): HTMLElement => {
  const root = document.createElement('div');
  writeEditor(root, parseEditorMText(codes), OPTIONS);
  return root;
};

const ROUNDTRIPS = [
  'plain text',
  '{\\fArial|b1;vet} en {\\C1;rood} en \\Londer\\l',
  'een \\S1/2; en \\S3#4; en \\S2^3;\\Peen tweede\\Nkolom\\Xregel',
  '\\pxqc;{\\H2x;groot}\\P\\pxqr,i-3;rechts',
  '{\\W0.8;\\T1.2;\\A1;gesmald} en {\\Q15;schuin}',
  'twee\\P\\Pmet lege alinea',
  '\\Oover\\o en \\Kdoor\\k, {\\c255;blauw}',
];

describe('text editor model: nothing is lost (annotation D3)', () => {
  it.each(ROUNDTRIPS)('opening and confirming %j gives back the same codes', (codes) => {
    const root = editorOf(codes);
    const opened = editorSignature(readEditor(root));
    expect(committedCodes(codes, opened, readEditor(root), 'Arial')).toBe(codes);
  });

  it.each(ROUNDTRIPS)('the DOM reads back as the paragraphs it was written from: %j', (codes) => {
    expect(readEditor(editorOf(codes))).toEqual(parseEditorMText(codes).map((p) => ({ ...p })));
  });

  it('keeps stacks, column and line breaks through an edit of other text', () => {
    const codes = 'a \\S1/2; b\\Nc\\Xd';
    const paragraphs = parseEditorMText(codes);
    const edited = formatRange(paragraphs, 0, 1, { bold: true });
    const out = buildEditorMText(edited);
    expect(out).toContain('\\S1/2;');
    expect(out).toContain('\\N');
    expect(out).toContain('\\X');
    expect(out).toContain('|b1');
  });

  it('keeps the width, lean, spacing and alignment codes of a run when its text is changed', () => {
    const codes = '{\\W0.8;\\T1.2;\\A1;smal}';
    const result = replaceRange(parseEditorMText(codes), 4, 4, [{ prefix: '', pieces: [{ text: 'x' }] }]);
    expect(buildEditorMText(result.paragraphs)).toContain('\\W0.8;');
  });

  it('writes a stack as a fraction with a name for a screen reader', () => {
    const piece = renderParagraphs(document, parseEditorMText('\\S1/2;'), OPTIONS).querySelector<HTMLElement>('[data-opaque]');
    expect(piece?.getAttribute('contenteditable')).toBe('false');
    expect(piece?.getAttribute('aria-label')).toBe('Stacked fraction: 1/2');
    expect(piece?.querySelector('.stack-top')?.textContent).toBe('1');
    expect(piece?.querySelector('.stack-bottom')?.textContent).toBe('2');
  });

  it('never turns the text into markup', () => {
    const hostile = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const root = editorOf(hostile.replace(/[\\{}]/g, ''));
    expect(root.querySelector('img, script')).toBeNull();
    expect(root.textContent).toContain('<img');
  });
});

describe('text editor model: formats and paragraphs', () => {
  it('sets and removes a format on a range, and joins what is alike again', () => {
    const paragraphs = parseEditorMText('abcdef');
    const bold = formatRange(paragraphs, 2, 4, { bold: true });
    expect(bold[0].pieces.map((p) => ('text' in p ? p.text : ''))).toEqual(['ab', 'cd', 'ef']);
    expect(formatRange(bold, 2, 4, { bold: false })[0].pieces).toHaveLength(1);
    expect(selectionFormat(bold, 2, 4)).toMatchObject({ bold: true, italic: false, runs: 1 });
    expect(selectionFormat(bold, 0, 6).bold).toBe(false);
  });

  it('sets a font, a height and a colour', () => {
    const out = buildEditorMText(formatRange(parseEditorMText('abc'), 0, 3, { font: 'Times New Roman', height: 4, color: { rgb: 0xff0000 } }));
    expect(out).toContain('\\fTimes New Roman;');
    expect(out).toContain('\\H4;');
    expect(out).toContain('\\c255;');
  });

  it('reads and writes the alignment in the paragraph codes', () => {
    expect(withAlignment('', 'center')).toBe('\\pxqc;');
    expect(withAlignment('\\pxi-3,ql;', 'right')).toBe('\\pxqr,i-3;');
    expect(ownAlignment('\\pxqj;')).toBe('justify');
    const aligned = alignRange(parseEditorMText('een\\Ptwee'), 4, 5, 'center');
    expect(buildEditorMText(aligned)).toBe('een\\P\\pxqc;twee');
  });

  it('leaves a paragraph that has the alignment as it is, and a following one carries it', () => {
    const paragraphs = parseEditorMText('\\pxqc;een\\Ptwee');
    expect(alignRange(paragraphs, 5, 5, 'center')).toEqual(paragraphs);
  });

  it('makes a stack from a simple fraction only', () => {
    expect(stackCodeFor('1/2')).toEqual({ raw: '\\S1/2;', text: '1/2' });
    expect(stackCodeFor(' 3 / 4 ')?.raw).toBe('\\S3/4;');
    expect(stackCodeFor('a;b/c')).toBeNull();
    expect(stackCodeFor('1/2/3')).toBeNull();
    expect(stackCodeFor('12')).toBeNull();
  });

  it('replaces a range over two paragraphs and says where the caret goes', () => {
    const result = replaceRange(parseEditorMText('abc\\Pdef'), 1, 5, [{ prefix: '', pieces: [{ text: 'X' }] }]);
    expect(buildEditorMText(result.paragraphs)).toBe('aXef');
    expect(result.caret).toBe(2);
  });

  it('colours go both ways', () => {
    expect(parseCssColor('#ff0000')).toEqual({ rgb: 0xff0000 });
    expect(parseCssColor('rgb(1, 2, 3)')).toEqual({ rgb: 0x010203 });
    expect(parseCssColor('red')).toBeNull();
    expect(cssColor({ index: 1 })).toBe('#ff0000');
    expect(cssColor({ index: 256 })).toBeNull();
    expect(cssColor(undefined)).toBeNull();
  });
});

describe('text editor model: the selection', () => {
  it('turns a range into offsets and back', () => {
    const root = editorOf('abc\\Pd\\S1/2;ef');
    const second = root.children[1];
    const range = document.createRange();
    range.setStart(root.children[0].firstChild!.firstChild!, 1);
    range.setEnd(second.lastChild!.firstChild!, 1);
    const { start, end } = rangeOffsets(root, range);
    expect(start).toBe(1);
    // abc (3) + break (1) + d (1) + the stack (1) + e (1).
    expect(end).toBe(7);
    const at = locate(root, 7);
    expect(at.node.textContent).toBe('ef');
    expect(at.offset).toBe(1);
  });

  it('puts a caret in an empty paragraph', () => {
    const root = editorOf('\\P');
    const at = locate(root, 1);
    expect(at.node).toBe(root.children[1]);
    expect(at.offset).toBe(0);
  });
});

describe('text editor model: what a browser makes of Enter and Ctrl+B', () => {
  it('reads blocks, trailing breaks and tags', () => {
    const root = document.createElement('div');
    root.appendChild(document.createTextNode('eerst'));
    const div = document.createElement('div');
    const bold = document.createElement('b');
    bold.textContent = 'vet';
    div.append(bold, document.createElement('br'));
    const empty = document.createElement('div');
    empty.appendChild(document.createElement('br'));
    root.append(div, empty);
    const paragraphs = readEditor(root);
    expect(paragraphs.map((p) => p.pieces.length)).toEqual([1, 1, 0]);
    expect(buildEditorMText(paragraphs)).toBe('eerst\\P{\\fArial|b1;vet}\\P');
  });
});
