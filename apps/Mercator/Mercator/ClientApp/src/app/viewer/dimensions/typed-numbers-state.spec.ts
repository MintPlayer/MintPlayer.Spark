import { dimensionData, type DimensionData } from '@mintplayer/mercator-annotate';
import { typedNumberRows, type TypedNumberRow } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { allTicked, counts, differenceText, idsFor, pruned, toggled, visibleRows } from './typed-numbers-state';

// The typed numbers panel as data (annotation PRD D23). The rows come from the real `typedNumberRows` over invented dimensions.

const dimension = (id: string, length: number, text: string, extra: Partial<DimensionData> = {}): DimensionData =>
  dimensionData({ id, kind: 'aligned', firstPoint: [0, 0, 0], secondPoint: [length, 0, 0], definitionPoint: [length, 3, 0], textMiddlePoint: [length / 2, 3, 0], measurement: length, text, ...extra });

const rows = (): TypedNumberRow[] =>
  typedNumberRows([dimension('a', 12.4, '12.50'), dimension('b', 8, '8.00'), dimension('c', 5.3, '5.00', { typedSettled: true }), dimension('d', 7, '')]);

describe('the typed numbers rows', () => {
  it('lists the dimensions with a typed number, the ones that differ first', () => {
    const list = rows();
    expect(list.map((r) => r.id).sort()).toEqual(['a', 'b', 'c']);
    expect(list.find((r) => r.id === 'a')!.marked).toBe(true);
    expect(list.find((r) => r.id === 'b')!.differs).toBe(false);
    const c = list.find((r) => r.id === 'c')!;
    expect(c.differs).toBe(true);
    expect(c.marked).toBe(false);
  });

  it('shows only the ones that differ when asked, a settled one too', () => {
    expect(visibleRows(rows(), true).map((r) => r.id).sort()).toEqual(['a', 'c']);
    expect(visibleRows(rows(), false)).toHaveLength(3);
  });

  it('counts the numbers, the ones that differ and the ones still marked', () => {
    expect(counts(rows())).toEqual({ total: 3, differing: 2, marked: 1 });
  });
});

describe('the ticks', () => {
  const list = rows();
  const ids = list.map((r) => r.id);

  it('ticks and unticks one row without changing the set when nothing changes', () => {
    const none = new Set<string>();
    const one = toggled(none, 'a', true);
    expect([...one]).toEqual(['a']);
    expect(toggled(one, 'a', true)).toBe(one);
    expect(toggled(none, 'a', false)).toBe(none);
    expect([...toggled(one, 'a', false)]).toEqual([]);
  });

  it('ticks all the listed rows or none', () => {
    expect([...allTicked(list, true)].sort()).toEqual([...ids].sort());
    expect(allTicked(list, false).size).toBe(0);
  });

  it('drops the ticks of rows that left the list', () => {
    const kept = pruned(new Set(ids), list.filter((r) => r.id !== 'a'));
    expect([...kept].sort()).toEqual(ids.filter((id) => id !== 'a').sort());
    const same = new Set(['b']);
    expect(pruned(same, list)).toBe(same);
  });

  it('gives each button the rows it acts on', () => {
    const all = new Set(ids);
    expect(idsFor(list, all, 'measured').sort()).toEqual([...ids].sort());
    expect(idsFor(list, all, 'settle').sort()).toEqual(['a', 'b']);
    expect(idsFor(list, all, 'unsettle')).toEqual(['c']);
    expect(idsFor(list, new Set(), 'measured')).toEqual([]);
  });
});

describe('the difference as text', () => {
  it('has a sign, the decimals of the number and the language is decimal sign', () => {
    const row = { difference: 0.1, decimals: 2, unit: '' };
    expect(differenceText(row, 'en')).toBe('+0.10');
    expect(differenceText({ ...row, difference: -0.3 }, 'nl')).toBe('-0,30');
    expect(differenceText({ ...row, difference: 0.05, decimals: 0, unit: 'm' }, 'fr').replace(/ | /g, ' ')).toBe('+0,05 m');
  });

  it('writes no sign for no difference', () => {
    expect(differenceText({ difference: 0, decimals: 2, unit: '' }, 'en')).toBe('0.00');
  });
});
