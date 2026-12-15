import { describe, expect, it } from 'vitest';
import { buildEditorMText, isOpaque, mtextPlain, parseEditorMText, parseParagraphCodes, scanMText, serializeMTextTokens, textToken, tokenizeMText } from './mtext-codes';
import { initialParagraph } from './mtext-codes';

const SAMPLES = [
  'plain',
  '{\\fArial|b1|i0;bold} and \\L under\\l \\P next',
  '\\pxi-3,l3,qc,t4,c8;A\\PB',
  '\\S1/2; \\S2^3; \\S4#5; \\A1; \\H2x; \\W0.8; \\Q15; \\T1.2; \\C3; \\c16711680;',
  'esc \\\\ \\{ \\} and \\~ nbsp \\U+00E9 \\M+1824A',
  'broken \\H \\z \\Sx \\ and { unclosed',
  '\\N\\X\\K\\k\\O\\o',
  'line\nfeed',
  '',
];

describe('tokenizeMText', () => {
  it('gives the input back, byte for byte, for any text', () => {
    for (const s of SAMPLES) expect(serializeMTextTokens(tokenizeMText(s))).toBe(s);
  });

  it('changes one piece and leaves the rest', () => {
    const tokens = tokenizeMText('\\S1/2; and {\\C1;red}');
    const edited = tokens.map((t) => (t.kind === 'text' && t.text === ' and ' ? textToken(' or {x} ') : t));
    expect(serializeMTextTokens(edited)).toBe('\\S1/2;' + ' or \\{x\\} ' + '{\\C1;red}');
  });

  it('reads stacks, with an escaped divider', () => {
    const t = tokenizeMText('\\S1\\/2/3;')[0];
    expect(t).toMatchObject({ kind: 'stack', numerator: '1/2', denominator: '3', divider: '/' });
  });
});

describe('scanMText', () => {
  it('ends a group\'s formats with the group', () => {
    const items = scanMText('{\\L\\H3;a}b');
    expect(items[0]).toMatchObject({ kind: 'text', text: 'a', format: { underline: true, height: 3 } });
    expect(items[1]).toMatchObject({ kind: 'text', text: 'b', format: { underline: false } });
    expect(items[1]).not.toHaveProperty('format.height');
  });

  it('turns underline, overline and strike on and off', () => {
    const items = scanMText('\\La\\lb\\Oc\\Kd\\k\\o');
    const flags = items.map((i) => (i.kind === 'text' ? [i.format.underline, i.format.overline, i.format.strike] : []));
    expect(flags).toEqual([[true, false, false], [false, false, false], [false, true, false], [false, true, true]]);
  });

  it('reads the paragraph codes', () => {
    const p = parseParagraphCodes('xi-3,l3,r1,qj,t4,c8,r12', initialParagraph());
    expect(p).toMatchObject({ indent: -3, left: 3, right: 1, align: 'justify' });
    expect(p.tabs).toEqual([{ position: 4, kind: 'left' }, { position: 8, kind: 'center' }, { position: 12, kind: 'right' }]);
  });

  it('gives the plain text', () => {
    expect(mtextPlain('{\\fArial;a}\\Pb \\S1/2;')).toBe('a\nb 1/2');
  });
});

describe('the editor view', () => {
  it('keeps what the editor cannot show, in place', () => {
    const source = 'x \\S1/2; \\N{\\fArial|b1;bold}\\P\\pxqc;second';
    const paragraphs = parseEditorMText(source);
    expect(paragraphs).toHaveLength(2);
    const opaque = paragraphs[0].pieces.filter(isOpaque);
    expect(opaque.map((o) => o.opaque)).toEqual(['\\S1/2;', '\\N']);
    expect(opaque[0].text).toBe('1/2');
    expect(paragraphs[1].prefix).toBe('\\pxqc;');
    const rebuilt = buildEditorMText(paragraphs);
    // The same structure again: parsing what was built gives the same paragraphs.
    expect(parseEditorMText(rebuilt)).toEqual(paragraphs);
    expect(rebuilt).toContain('\\S1/2;');
    expect(rebuilt).toContain('\\pxqc;');
  });

  it('keeps width, oblique and tracking of a run', () => {
    const paragraphs = parseEditorMText('\\W0.5;\\T2;a');
    expect(paragraphs[0].pieces[0]).toMatchObject({ text: 'a', extra: '\\W0.5;\\T2;' });
    expect(parseEditorMText(buildEditorMText(paragraphs))).toEqual(paragraphs);
  });

  it('keeps a true colour', () => {
    const paragraphs = parseEditorMText('\\c255;a');
    expect(paragraphs[0].pieces[0]).toMatchObject({ color: { rgb: 0xff0000 } });
    expect(buildEditorMText(paragraphs)).toContain('\\c255;');
  });
});
