import { newPenTable, readPenTable, writePenTable } from '@mintplayer/mercator-plot';
import { describe, expect, it } from 'vitest';
import {
  addNamedStyle,
  changedIndices,
  cleanPatch,
  commonOf,
  freeName,
  nameTaken,
  patchStyles,
  penFileName,
  rangeOf,
  readyMade,
  removeNamedStyle,
  renameNamedStyle,
  rgbFromHex,
  rgbToHex,
  swatchOf,
} from './pen-table-model';

describe('changing several styles at once', () => {
  it('changes the selected styles only, and only the fields of the patch', () => {
    const table = newPenTable('ctb');
    table.styles[0].screening = 40;
    const next = patchStyles(table, [0, 2], { color: [10, 20, 30], weightMm: 0.35, end: 'round' });
    expect(next.styles[0]).toMatchObject({ color: [10, 20, 30], weightMm: 0.35, end: 'round', screening: 40 });
    expect(next.styles[2]).toMatchObject({ color: [10, 20, 30], weightMm: 0.35, end: 'round' });
    expect(next.styles[1]).toBe(table.styles[1]);
    // The table that was edited is not touched.
    expect(table.styles[0].weightMm).toBe(0);
    expect(changedIndices(next)).toEqual([0, 2]);
  });

  it('keeps every number in its range', () => {
    expect(cleanPatch({ screening: 250 }).screening).toBe(100);
    expect(cleanPatch({ screening: -4 }).screening).toBe(0);
    expect(cleanPatch({ weightMm: 99 }).weightMm).toBe(10);
    expect(cleanPatch({ weightMm: 0.1234567 }).weightMm).toBe(0.123);
    expect(cleanPatch({ color: [300, -1, 12.4] }).color).toEqual([255, 0, 12]);
  });

  it('shows what the selected styles have in common, and "mixed" where they differ', () => {
    const table = patchStyles(newPenTable('ctb'), [0, 1], { weightMm: 0.25 });
    const same = commonOf(table, [0, 1]);
    expect(same?.weightMm).toBe(0.25);
    const mixed = commonOf(patchStyles(table, [1], { weightMm: 0.5, color: [1, 2, 3] }), [0, 1]);
    expect(mixed).toMatchObject({ weightMm: 'mixed', color: 'mixed', end: 'object' });
    expect(commonOf(table, [])).toBeNull();
  });

  it('writes the edited table as a file that reads back with the same changes', async () => {
    const table = patchStyles(newPenTable('ctb'), [6], { color: [0, 0, 0], grayscale: true, screening: 50, weightMm: 0.3, join: 'bevel' });
    table.description = 'Office';
    const back = await readPenTable(await writePenTable(structuredClone(table)));
    expect(back.description).toBe('Office');
    expect(back.styles[6]).toMatchObject({ color: [0, 0, 0], grayscale: true, screening: 50, weightMm: 0.3, join: 'bevel' });
    expect(back.styles[7].weightMm).toBe(0);
  });
});

describe('named styles of an STB', () => {
  it('adds a style under a free name, renames it and removes it, but never touches Normal', () => {
    const table = newPenTable('stb');
    const added = addNamedStyle(table, 'Road');
    const again = addNamedStyle(added.table, 'Road');
    expect(again.table.styles.map((s) => s.name)).toEqual(['Normal', 'Road', 'Road 2']);
    expect(renameNamedStyle(again.table, 2, 'road').styles[2].name).toBe('Road 2');
    expect(renameNamedStyle(again.table, 2, 'Fence').styles[2].name).toBe('Fence');
    expect(removeNamedStyle(again.table, 0).styles).toHaveLength(3);
    expect(removeNamedStyle(again.table, 1).styles.map((s) => s.name)).toEqual(['Normal', 'Road 2']);
  });
});

describe('names of pen tables in the account', () => {
  const existing = [
    { name: 'Office.ctb', kind: 'ctb' },
    { name: 'Draft', kind: 'stb' },
  ];

  it('treats the extension and the capitals as no difference, and a kind as a difference', () => {
    expect(nameTaken('office', 'ctb', existing)).toBe(true);
    expect(nameTaken('OFFICE.CTB', 'ctb', existing)).toBe(true);
    expect(nameTaken('office', 'stb', existing)).toBe(false);
    expect(nameTaken('Draft.stb', 'stb', existing)).toBe(true);
  });

  it('finds the next free name', () => {
    expect(freeName('Office', 'ctb', existing)).toBe('Office (2)');
    expect(freeName('New', 'ctb', existing)).toBe('New');
    expect(penFileName(' a/b:c ', 'stb')).toBe('a_b_c.stb');
    expect(penFileName('', 'ctb')).toBe('pen-table.ctb');
  });
});

describe('small helpers', () => {
  it('knows the AutoCAD colour of a style and the range of a shift-click', () => {
    expect(swatchOf(0)).toEqual([255, 0, 0]);
    expect(rangeOf(5, 2)).toEqual([2, 3, 4, 5]);
    expect(rgbToHex([255, 0, 16])).toBe('#ff0010');
    expect(rgbFromHex('#FF0010')).toEqual([255, 0, 16]);
    expect(rgbFromHex('red')).toBeNull();
  });

  it('has the ready-made tables the dialog offers', () => {
    expect(readyMade('colors').kind).toBe('ctb');
    expect(readyMade('black').styles.every((s) => s.color?.join() === '0,0,0')).toBe(true);
    expect(readyMade('grey').styles.every((s) => s.grayscale)).toBe(true);
    expect(readyMade('stb').kind).toBe('stb');
  });
});
