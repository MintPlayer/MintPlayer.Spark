import { describe, expect, it } from 'vitest';
import { JsonKind, parseJson } from './generated/json';

// The JSON reader EasyEDA's files use (Mercator.Pcb/pg/json.pg; docs/mercator_pcb_PRD.md §5.11 I4).
describe('parseJson', () => {
  it('reads every kind of value', () => {
    const { value, error } = parseJson('\uFEFF {"a": 1.5, "b": [true, false, null, "x"], "c": {"d": -2e2}, "e": "t\\n\\u00e9\\ud83d\\ude00\\"", "f": {}, "g": []} ');
    expect(error).toBe('');
    expect(value!.kind).toBe(JsonKind.Object);
    expect(value!.num('a', 0)).toBe(1.5);
    const b = value!.get('b')!;
    expect(b.isArray()).toBe(true);
    expect(b.items.map((i) => i.kind)).toEqual([JsonKind.Bool, JsonKind.Bool, JsonKind.Null, JsonKind.String]);
    expect(b.at(0)!.flag).toBe(true);
    expect(b.at(9)).toBeNull();
    expect(value!.get('c')!.num('d', 0)).toBe(-200);
    expect(value!.str('e')).toBe('t\n\u00e9\u{1F600}"');
    expect(value!.get('f')!.isObject()).toBe(true);
    expect(value!.get('g')!.items.length).toBe(0);
  });

  it('answers fallbacks for what is not there', () => {
    const { value } = parseJson('{"n": "12", "s": 3, "t": true}');
    expect(value!.num('n', 0)).toBe(12);
    expect(value!.num('missing', 7)).toBe(7);
    expect(value!.str('s')).toBe('3');
    expect(value!.str('t')).toBe('true');
    expect(value!.str('missing')).toBe('');
    expect(value!.has('n')).toBe(true);
    expect(value!.has('x')).toBe(false);
    expect(value!.get('n')!.asNumber(0)).toBe(12);
    expect(value!.get('n')!.isString()).toBe(true);
    expect(value!.get('s')!.isNumber()).toBe(true);
    expect(value!.at(0)).toBeNull();
  });

  it('never throws: an error with its offset and no value', () => {
    for (const text of ['', '{', '{"a"}', '{"a":1,}', '[1 2]', '[1,]', '"abc', '"\\x"', '"\\u12"', '{a:1}', '01x', 'tru', '1 2', '{"a":1} x', '"a\nb"', '-', '[']) {
      const r = parseJson(text);
      expect(r.value, text).toBeNull();
      expect(r.error, text).not.toBe('');
    }
    const r = parseJson('[1, 2, x]');
    expect(r.error).toContain('offset 7');
    expect(r.errorAt).toBe(7);
  });

  it('refuses a nesting that would exhaust the stack', () => {
    const r = parseJson('['.repeat(1000) + ']'.repeat(1000));
    expect(r.value).toBeNull();
    expect(r.error).toContain('256');
  });

  it('replaces a lone surrogate', () => {
    expect(parseJson('"\\ud83d"').value!.text).toBe('\uFFFD');
    expect(parseJson('"\\ude00"').value!.text).toBe('\uFFFD');
  });
});
