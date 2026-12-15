// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildEditorMText } from '@mintplayer/mercator-text';
import { copiedData, MTEXT_MIME, pastedParagraphs } from './text-editor-paste';

const source = (data: Record<string, string>) => ({ getData: (type: string): string => data[type] ?? '' });

describe('text editor paste (annotation D3)', () => {
  it('keeps text, paragraphs, bold and italic from a web page, and nothing else', () => {
    const html =
      '<html><head><style>p { color: red }</style><script>alert(1)</script></head><body><!--StartFragment-->' +
      '<p style="color: red; font-family: Comic Sans MS; font-size: 40px">Eerste <b>vette</b> <i>schuine</i></p>' +
      '<div onclick="alert(2)">Tweede<img src="x" onerror="alert(3)"><script>alert(4)</script></div><!--EndFragment--></body></html>';
    const out = buildEditorMText(pastedParagraphs(source({ 'text/html': html })));
    expect(out).toBe('Eerste {\\fArial|b1;vette} {\\fArial|i1;schuine}\\PTweede');
    expect(out).not.toMatch(/alert|Comic|\\C|\\c|\\H/);
  });

  it('ignores the editor attributes of a foreign page: it cannot write codes', () => {
    const html = '<body><span data-opaque="\\H99;" data-run data-b="1" data-h="50" data-font="Evil">tekst</span></body>';
    expect(buildEditorMText(pastedParagraphs(source({ 'text/html': html })))).toBe('tekst');
  });

  it('collapses the white space of a page as a browser shows it', () => {
    const html = '<body><p>  een\n   twee  </p><p>drie</p></body>';
    expect(buildEditorMText(pastedParagraphs(source({ 'text/html': html })))).toBe('een twee\\Pdrie');
  });

  it('takes plain text as it is, a backslash too', () => {
    const out = buildEditorMText(pastedParagraphs(source({ 'text/plain': 'a\\Hb\r\nc{d}' })));
    expect(out).toBe('a\\\\Hb\\Pc\\{d\\}');
  });

  it('falls back to the plain text when the page holds no text', () => {
    const out = buildEditorMText(pastedParagraphs(source({ 'text/html': '<img src="x">', 'text/plain': 'platte tekst' })));
    expect(out).toBe('platte tekst');
  });

  it('gives a copy made in the editor back whole, stacks and columns included', () => {
    const codes = 'a \\S1/2; b\\Nc';
    const paragraphs = pastedParagraphs(source({ [MTEXT_MIME]: codes, 'text/plain': 'a 1/2 b' }));
    expect(buildEditorMText(paragraphs)).toBe(codes);
  });

  it('puts the codes and a plain text on the clipboard', () => {
    const paragraphs = pastedParagraphs(source({ [MTEXT_MIME]: '\\S1/2; en {\\fArial|b1;vet}' }));
    const copied = copiedData(paragraphs, 'Arial');
    expect(copied.codes).toContain('\\S1/2;');
    expect(copied.plain).toBe('1/2 en vet');
  });
});
