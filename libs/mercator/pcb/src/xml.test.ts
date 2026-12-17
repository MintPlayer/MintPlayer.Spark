import { describe, expect, it } from 'vitest';
import { parseXml } from './generated/xml';

// The XML reader EAGLE's files use (Mercator.Pcb/pg/xml.pg; docs/mercator_pcb_PRD.md §2.4, §5.4).
describe('parseXml', () => {
  it('reads elements, attributes in both quote styles, text and self-closing elements', () => {
    const { root, error } = parseXml(`<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<!-- a comment -->
<eagle version='9.6.2'>
  <drawing a="1" b = "x y">
    <note>hello <b/>world</note>
    <layer number="1" name="Top"/>
    <layer number="16" name="Bottom"/>
  </drawing>
</eagle>
<!-- trailing -->
`);
    expect(error).toBe('');
    expect(root!.name).toBe('eagle');
    expect(root!.attr('version')).toBe('9.6.2');
    const drawing = root!.child('drawing')!;
    expect(drawing.attr('b')).toBe('x y');
    expect(drawing.hasAttr('a')).toBe(true);
    expect(drawing.hasAttr('missing')).toBe(false);
    expect(drawing.attr('missing')).toBe('');
    expect(drawing.number('a', -1)).toBe(1);
    expect(drawing.number('b', -1)).toBe(-1);
    expect(drawing.all('layer').length).toBe(2);
    expect(drawing.all('layer')[1].attr('name')).toBe('Bottom');
    expect(drawing.child('note')!.text).toBe('hello world');
    expect(drawing.child('note')!.children.length).toBe(1);
    expect(drawing.childText('note')).toBe('hello world');
  });

  it('decodes the five entities and numeric references, in text and in attributes', () => {
    const { root, error } = parseXml('<a t="&lt;&amp;&gt;&quot;&apos;">&#65;&#x42;&#x1F600; &amp; more</a>');
    expect(error).toBe('');
    expect(root!.attr('t')).toBe('<&>"\'');
    expect(root!.text).toBe('AB\u{1F600} & more');
  });

  it('keeps CDATA as written and skips comments inside text', () => {
    const { root, error } = parseXml('<a>x<![CDATA[<b> & ]]>y<!-- gone -->z</a>');
    expect(error).toBe('');
    expect(root!.text).toBe('x<b> & yz');
  });

  it('keeps a prefixed name as it is written, and skips a DOCTYPE with an internal subset', () => {
    const { root, error } = parseXml('<!DOCTYPE a [ <!ENTITY e "x>y"> ]><xs:a xs:id="1"><xs:b/></xs:a>');
    expect(error).toBe('');
    expect(root!.name).toBe('xs:a');
    expect(root!.attr('xs:id')).toBe('1');
    expect(root!.children[0].name).toBe('xs:b');
  });

  it('reads a byte order mark and a root that is one self-closing element', () => {
    const { root, error } = parseXml('﻿<a x="1"/>');
    expect(error).toBe('');
    expect(root!.attr('x')).toBe('1');
  });

  it('never throws: a malformed file gives an error with its line and column, and no tree', () => {
    const cases: [string, string][] = [
      ['<a>\n  <b>\n</a>', 'does not match <b> (line 3, column 1)'],
      ['<a>', 'is not closed'],
      ['', 'no root element'],
      ['<a/><b/>', 'More than one root element'],
      ['<a/>text', 'Text after the root element'],
      ['text<a/>', 'Text outside the root element'],
      ['<a x=1/>', 'is not quoted'],
      ['<a x/>', 'has no value'],
      ['<a x="1" x="2"/>', 'given twice'],
      ['<a x="1/>', 'does not end'],
      ['<a>&nbsp;</a>', 'not one of the five'],
      ['<a>&amp</a>', "without its ';'"],
      ['<a>&#0;</a>', 'not a character'],
      ['<a><!-- never</a>', 'comment that does not end'],
      ['<a><![CDATA[ never</a>', 'CDATA section that does not end'],
      ['</a>', 'without its start tag'],
      ['<a', 'does not end'],
      ['<>', 'without an element name'],
    ];
    for (const [text, reason] of cases) {
      const result = parseXml(text);
      expect(result.root, text).toBeNull();
      expect(result.error, text).toContain(reason);
    }
  });

  it('reports the offset of the error', () => {
    const result = parseXml('<a>\n<b></c></a>');
    expect(result.errorAt).toBe(7);
    expect(result.error).toContain('line 2, column 4');
  });
});
