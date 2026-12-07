import { describe, expect, it } from 'vitest';
import { loadSizeMode, nextSizeMode, saveSizeMode, scaleChoices, sizeModeKey } from './size-mode';

describe('the Navigate size toggle (styles PRD D30)', () => {
  it('cycles through its four states and returns to the first', () => {
    expect(nextSizeMode('item')).toBe('printed');
    expect(nextSizeMode('printed')).toBe('fixed');
    expect(nextSizeMode('fixed')).toBe('printedMin');
    expect(nextSizeMode('printedMin')).toBe('item');
  });

  it('names a state by a translation key', () => {
    expect(sizeModeKey('printedMin')).toBe('app.sizeModePrintedMin');
  });

  it('is remembered by the browser, and "as each item says" by default', () => {
    localStorage.removeItem('mercator.sizeMode');
    expect(loadSizeMode()).toBe('item');
    saveSizeMode('fixed');
    expect(loadSizeMode()).toBe('fixed');
    localStorage.setItem('mercator.sizeMode', 'nonsense');
    expect(loadSizeMode()).toBe('item');
  });

  it('offers the common scales with the drawing\'s own among them', () => {
    expect(scaleChoices(500)).toEqual([100, 200, 250, 500, 1000, 2000, 5000]);
    expect(scaleChoices(750)).toContain(750);
    expect(scaleChoices(750).indexOf(750)).toBe(scaleChoices(750).findIndex((n) => n > 500));
  });
});
