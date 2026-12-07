import { describe, expect, it } from 'vitest';
import { buildMText, mtextPlain, parseMText, type MTextParagraph } from './mtext-codes';

describe('MTEXT codes (styles PRD D39)', () => {
  it('builds plain paragraphs with \\P', () => {
    expect(buildMText([[{ text: 'one' }], [{ text: 'two' }]])).toBe('one\\Ptwo');
  });

  it('escapes the characters the codes use', () => {
    expect(buildMText([[{ text: 'a\\b{c}' }]])).toBe('a\\\\b\\{c\\}');
  });

  it('builds a run with its formats inside a group', () => {
    expect(buildMText([[{ text: 'x', underline: true }]])).toBe('{\\Lx}');
    expect(buildMText([[{ text: 'x', height: 2.5 }]])).toBe('{\\H2.5;x}');
    expect(buildMText([[{ text: 'x', color: { aci: 1 } }]])).toBe('{\\C1;x}');
  });

  it('bold and italic go through the font code, with the style\'s font', () => {
    expect(buildMText([[{ text: 'x', bold: true }]], 'Arial')).toBe('{\\fArial|b1;x}');
    expect(buildMText([[{ text: 'x', bold: true, italic: true, font: 'Calibri' }]], 'Arial')).toBe('{\\fCalibri|b1|i1;x}');
  });

  it('builds a true colour as an integer, blue first', () => {
    expect(buildMText([[{ text: 'x', color: { rgb: [255, 0, 0] } }]])).toBe('{\\c255;x}');
  });

  it('parses what it builds', () => {
    const paragraphs: MTextParagraph[] = [
      [{ text: 'plain ' }, { text: 'bold', bold: true, font: 'Arial' }, { text: ' and ' }, { text: 'tall', height: 5 }],
      [],
      [{ text: 'blue', color: { rgb: [0, 0, 255] }, underline: true }],
    ];
    expect(parseMText(buildMText(paragraphs))).toEqual(paragraphs);
  });

  it('parses a group\'s formats back to what they were outside it', () => {
    const [paragraph] = parseMText('a{\\Lb}c');
    expect(paragraph).toEqual([{ text: 'a' }, { text: 'b', underline: true }, { text: 'c' }]);
  });

  it('parses an underline that runs to its \\l', () => {
    expect(parseMText('\\Lab\\lcd')[0]).toEqual([{ text: 'ab', underline: true }, { text: 'cd' }]);
  });

  it('parses a relative height as a scale', () => {
    expect(parseMText('{\\H2x;big}')[0]).toEqual([{ text: 'big', heightScale: 2 }]);
  });

  it('parses an ACI colour and a unicode escape, and skips what it does not know', () => {
    expect(parseMText('\\C3;g\\U+00E9\\A1;')[0]).toEqual([{ text: 'gé', color: { aci: 3 } }]);
  });

  it('merges neighbours that look the same', () => {
    expect(parseMText('a{b}c')[0]).toEqual([{ text: 'abc' }]);
  });

  it('gives its plain text, paragraphs on lines', () => {
    expect(mtextPlain('{\\Lhello}\\Pworld')).toBe('hello\nworld');
  });
});
