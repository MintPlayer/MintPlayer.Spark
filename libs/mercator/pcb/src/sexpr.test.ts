import { describe, expect, it } from 'vitest';
import { parseSExpr } from './generated/sexpr';

// The S-expression reader both part readers share (Mercator.Pcb/pg/sexpr.pg; docs/mercator_pcb_PRD.md §5.4 L3, L4).
describe('parseSExpr', () => {
  it('reads nested lists, bare atoms and quoted strings, and answers by head', () => {
    const { root, error } = parseSExpr('(footprint "R_0603" (layer "F.Cu")\n  (pad "1" smd roundrect (at -0.8 0) (size 0.9 0.95))\n  (pad "2" smd roundrect (at 0.8 0 90)))');
    expect(error).toBe('');
    expect(root!.head()).toBe('footprint');
    expect(root!.text(1)).toBe('R_0603');
    expect(root!.childText('layer')).toBe('F.Cu');
    const pads = root!.children('pad');
    expect(pads.length).toBe(2);
    expect(pads[0].text(1)).toBe('1');
    expect(pads[0].items[1].quoted).toBe(true);
    expect(pads[0].text(2)).toBe('smd');
    expect(pads[0].items[2].quoted).toBe(false);
    expect(pads[1].child('at')!.number(3, 0)).toBe(90);
    expect(pads[0].child('at')!.number(3, 0)).toBe(0);
  });

  it('unescapes quotes, backslashes and line breaks in strings', () => {
    const { root } = parseSExpr('(text "say \\"hi\\"\\\\ok\\nnext")');
    expect(root!.text(1)).toBe('say "hi"\\ok\nnext');
  });

  it('finds bare flags but not quoted text that spells them', () => {
    const { root } = parseSExpr('(pin input line (name "hide") hide)');
    expect(root!.has('hide')).toBe(true);
    expect(root!.has('input')).toBe(true);
    expect(parseSExpr('(name "hide")').root!.has('hide')).toBe(false);
  });

  it('gives the fallback for a missing or non-numeric atom', () => {
    const { root } = parseSExpr('(at 1.5 abc)');
    expect(root!.number(1, -1)).toBe(1.5);
    expect(root!.number(2, -1)).toBe(-1);
    expect(root!.number(9, -1)).toBe(-1);
  });

  it.each([
    ['(a (b)', 'does not end'],
    ['(a))', "')' without"],
    ['(a) (b)', 'More than one'],
    ['x (a)', 'outside'],
    ['(a "open)', 'does not end'],
    ['   ', 'no expression'],
  ])('refuses %j', (text, message) => {
    const parsed = parseSExpr(text);
    expect(parsed.root).toBeNull();
    expect(parsed.error).toContain(message);
  });
});
