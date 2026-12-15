import { defaultDimStyle, type DimStyle } from '@mintplayer/mercator-annotate';
import type { DimStyleInfo } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { add, isUsed, nameProblem, remove, rename, select, setCurrent, setStyle, startState, styleOps } from './dim-styles-state';

// What the style form answers (annotation PRD D4, M10): the ops of the whole form, in the order the worker applies them.

const style = (name: string, over: Partial<DimStyle> = {}): DimStyle => ({ ...defaultDimStyle, name, ...over });
const STYLES: DimStyleInfo[] = [
  { name: 'Plan', style: style('Plan', { dimdec: 2 }), uses: 3 },
  { name: 'Detail', style: style('Detail', { dimdec: 3 }), uses: 0 },
  { name: 'Old', style: style('Old'), uses: 0 },
];

describe('the dimension style form', () => {
  it('answers nothing when nothing was done', () => {
    expect(styleOps(startState(STYLES, 'Plan'), STYLES, 'Plan')).toEqual([]);
  });

  it('renames, changes, makes a copy, sets the current and removes, in that order', () => {
    let s = startState(STYLES, 'Plan');
    s = rename(s, 1, 'Fine');
    s = setStyle(s, 1, { dimdec: 4 });
    s = add(s, 0);
    s = setStyle(s, 3, { dimtxt: 0.5 });
    s = remove(s, 2);
    s = setCurrent(s, 1);
    expect(styleOps(s, STYLES, 'Plan')).toEqual([
      { op: 'rename', name: 'Detail', to: 'Fine' },
      { op: 'change', name: 'Fine', changes: { dimdec: 4 } },
      { op: 'create', name: 'Plan (2)', from: 'Plan', changes: { dimtxt: 0.5 } },
      { op: 'current', name: 'Fine' },
      { op: 'remove', name: 'Old' },
    ]);
  });

  it('keeps a style that a dimension uses', () => {
    const s = startState(STYLES, 'Plan');
    expect(isUsed(s, s.entries[0])).toBe(true);
    expect(remove(s, 0)).toBe(s);
  });

  it('keeps the current style when the page cannot count the uses', () => {
    const blind: DimStyleInfo[] = STYLES.map((i) => ({ ...i, uses: null }));
    const s = startState(blind, 'Detail');
    expect(isUsed(s, s.entries[1])).toBe(true);
    expect(isUsed(s, s.entries[0])).toBe(false);
  });

  it('moves the current style to another when it is removed', () => {
    let s = startState([{ ...STYLES[1] }, { ...STYLES[2] }], 'Detail');
    s = remove(s, 0);
    expect(s.current).toBe(1);
    expect(s.selected).toBe(1);
  });

  it('never removes the last style', () => {
    const s = startState([STYLES[1]], 'Detail');
    expect(remove(s, 0)).toBe(s);
  });

  it('refuses an empty name and one another style has, case aside', () => {
    const s = startState(STYLES, 'Plan');
    expect(nameProblem(s, '  ', 1)).toBe('empty');
    expect(nameProblem(s, 'plan', 1)).toBe('taken');
    expect(nameProblem(s, 'Detail', 1)).toBeNull();
    expect(rename(s, 1, 'PLAN')).toBe(s);
  });

  it('creates a new style from scratch with only what differs from the default', () => {
    let s = startState(STYLES, 'Plan');
    s = add(s, null, 'Fresh');
    s = setStyle(s, s.selected as number, { dimdec: 5 });
    expect(styleOps(s, STYLES, 'Plan')).toEqual([{ op: 'create', name: 'Fresh', from: null, changes: { dimdec: 5 } }]);
  });

  it('does not ask for the current style again when it only got another name', () => {
    let s = startState(STYLES, 'Plan');
    s = rename(s, 0, 'Plan 1:500');
    expect(styleOps(s, STYLES, 'Plan')).toEqual([{ op: 'rename', name: 'Plan', to: 'Plan 1:500' }]);
  });

  it('selects the style being edited', () => {
    expect(select(startState(STYLES, 'Plan'), 2).selected).toBe(2);
  });
});
