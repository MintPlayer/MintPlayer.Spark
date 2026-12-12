import { Color } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { STYLE_MODE_GROUPS, styleModeGroupOf, styleModeGroupOfRow, type StyleModeGroup } from './style-modes';

// The ByLayer/ByBlock properties as a mode and the field it shows (docs/mercator_PRD.md §5.55, D72–D74).

const group = (row: StyleModeGroup['row']): StyleModeGroup => styleModeGroupOfRow(row)!;

/** A stored value split and joined again, as the sidebar loads and saves it. */
const roundTrip = (row: StyleModeGroup['row'], value: number | string) => {
  const { mode, fields } = group(row).split(value);
  return group(row).join(mode, fields);
};

describe('style mode groups', () => {
  it('splits each stored value into its mode and field, and joins it back', () => {
    for (const value of [256, 0, 1, Color.fromRgb(255, 128, 0).value]) expect(roundTrip('color', value)).toBe(value);
    for (const value of ['ByLayer', 'ByBlock', 'DASHED']) expect(roundTrip('linetype', value)).toBe(value);
    for (const value of [-1, -2, -3, 0, 25, 211]) expect(roundTrip('lineweight', value)).toBe(value);
    for (const value of [-1, 100, 0, 45, 90]) expect(roundTrip('transparency', value)).toBe(value);
  });

  it('never shows ByLayer or ByBlock as a linetype: they are modes (D72)', () => {
    expect(group('linetype').split('BYLAYER')).toEqual({ mode: 'ByLayer', fields: { Linetype: null } });
    expect(group('linetype').split('byblock')).toEqual({ mode: 'ByBlock', fields: { Linetype: null } });
    expect(group('linetype').join('Value', { Linetype: 'ByLayer' })).toBeNull();
    expect(group('linetype').start('Linetype', 'ByLayer')).toBe('Continuous');
    expect(group('linetype').start('Linetype', 'DASHED')).toBe('DASHED');
  });

  it('shows the field of a specific value only', () => {
    expect(group('linetype').shown('Value')).toBe('Linetype');
    expect(group('lineweight').shown('Default')).toBeNull();
    expect(group('transparency').shown('ByBlock')).toBeNull();
    expect(group('color').shown('TrueColor')).toBe('TrueColor');
    expect(group('color').shown(null)).toBeNull();
  });

  it('takes a lineweight in millimetres, rounded to the nearest supported weight (D74)', () => {
    expect(group('lineweight').split(25)).toEqual({ mode: 'Value', fields: { Lineweight: 0.25 } });
    expect(group('lineweight').join('Value', { Lineweight: 0.27 })).toBe(25);
    expect(group('lineweight').join('Value', { Lineweight: '0.3' })).toBe(30);
    expect(group('lineweight').join('Value', { Lineweight: -1 })).toBeNull();
    expect(group('lineweight').join('Value', { Lineweight: '' })).toBeNull();
    expect(group('lineweight').start('Lineweight', -1)).toBe(0.25);
  });

  it('takes a transparency as a whole percent from 0 to 90', () => {
    expect(group('transparency').join('Value', { Transparency: 12.4 })).toBe(12);
    expect(group('transparency').join('Value', { Transparency: 91 })).toBeNull();
    expect(group('transparency').join('Value', { Transparency: null })).toBeNull();
    expect(group('transparency').start('Transparency', 100)).toBe(0);
  });

  it('starts a colour field from the selection\'s colour', () => {
    expect(group('color').start('ColorIndex', 3)).toBe(3);
    expect(group('color').start('ColorIndex', 256)).toBe(7);
    expect(group('color').start('TrueColor', 1)).toBe('#ff0000');
    expect(group('color').join('Index', { ColorIndex: 0 })).toBeNull();
  });

  it('gives no value while no mode is chosen, whatever its fields hold (a selection that varies)', () => {
    expect(group('color').join(null, { ColorIndex: 3, TrueColor: '#ff0000' })).toBeNull();
    expect(group('linetype').join(null, { Linetype: 'DASHED' })).toBeNull();
    expect(group('lineweight').join(null, { Lineweight: 0.25 })).toBeNull();
    expect(group('transparency').join(null, { Transparency: 10 })).toBeNull();
  });

  it('finds a group by its attributes, with or without a prefix', () => {
    expect(styleModeGroupOf('LineweightMode')?.row).toBe('lineweight');
    expect(styleModeGroupOf('BorderTrueColor', 'Border')?.row).toBe('color');
    expect(styleModeGroupOf('FillTransparency', 'Border')).toBeUndefined();
    expect(styleModeGroupOf('LinetypeScale')).toBeUndefined();
    expect(STYLE_MODE_GROUPS.map((g) => g.row)).toEqual(['color', 'linetype', 'lineweight', 'transparency']);
  });
});
