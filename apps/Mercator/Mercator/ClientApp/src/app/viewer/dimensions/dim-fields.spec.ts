import { defaultDimStyle } from '@mintplayer/mercator-annotate';
import { DIM_STYLE_FIELDS, paperDimStyle, defaultPaperSizes } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { ARROW_CHOICES, copyName, differingKeys, DIM_FIELD_GROUPS, fieldPatch, fieldsOfGroup, fieldValue, groupOf, parseNumber } from './dim-fields';

// The fields of the style form (annotation PRD D1, D4): sizes in mm on paper, groups, and what a typed value does.

const field = (key: string) => DIM_STYLE_FIELDS.find((f) => f.key === key)!;

describe('the dimension style fields', () => {
  it('puts every field of the library in one of the six groups', () => {
    const grouped = DIM_FIELD_GROUPS.flatMap((g) => fieldsOfGroup(DIM_STYLE_FIELDS, g));
    expect(grouped).toHaveLength(DIM_STYLE_FIELDS.length);
    expect(groupOf(field('dimdec'))).toBe('numbers');
    expect(groupOf(field('dimlfac'))).toBe('units');
    expect(groupOf(field('dimtxt'))).toBe('text');
    expect(groupOf(field('dimexo'))).toBe('lines');
  });

  it('shows a size in mm on paper whatever the drawing unit is', () => {
    const metres = paperDimStyle(defaultDimStyle, defaultPaperSizes, 500, 1);
    const millimetres = paperDimStyle(defaultDimStyle, defaultPaperSizes, 500, 1000);
    expect(fieldValue(metres, field('dimtxt'), 1)).toBe(2.5);
    expect(fieldValue(millimetres, field('dimtxt'), 1000)).toBe(2.5);
    expect(fieldValue(millimetres, field('dimasz'), 1000)).toBe(2.5);
  });

  it('turns a typed size back into the style own unit', () => {
    expect(fieldPatch(field('dimtxt'), 3.5, 1)).toEqual({ dimtxt: 0.0035 });
    expect(fieldPatch(field('dimtxt'), 3.5, 1000)).toEqual({ dimtxt: 3.5 });
  });

  it('shows the size a style of another program draws at the drawing scale, and keeps its DIMSCALE when a size is typed (found by hand 2026-12-15)', () => {
    // ISO-25 in a drawing in metres at 1:500: 2.5 with DIMSCALE 1 is 2.5 m, 5 mm on paper. The form said 2500 mm.
    const iso = { ...defaultDimStyle, dimscale: 1, dimasz: 2.5, dimtxt: 2.5 };
    expect(fieldValue(iso, field('dimasz'), 1, 500)).toBe(5);
    expect(fieldValue(iso, field('dimtxt'), 1, 250)).toBe(10);
    expect(fieldPatch(field('dimasz'), 3, 1, iso, 500)).toEqual({ dimasz: 1.5 });
    // A style made here shows the same with the scale as without.
    const made = paperDimStyle(defaultDimStyle, defaultPaperSizes, 500, 1);
    expect(fieldValue(made, field('dimtxt'), 1, 500)).toBe(2.5);
  });

  it('refuses what a field cannot take', () => {
    expect(fieldPatch(field('dimtxt'), Number.NaN, 1)).toBeNull();
    expect(fieldPatch(field('dimtxt'), -1, 1)).toBeNull();
    expect(fieldPatch(field('dimscale'), 0, 1)).toBeNull();
    expect(fieldPatch(field('dimrnd'), 0, 1)).toEqual({ dimrnd: 0 });
    expect(fieldPatch(field('dimdec'), 2.5, 1)).toBeNull();
    expect(fieldPatch(field('dimdec'), 3, 1)).toEqual({ dimdec: 3 });
    expect(fieldPatch(field('dimtad'), 9, 1)).toBeNull();
    expect(fieldPatch(field('dimtad'), 4, 1)).toEqual({ dimtad: 4 });
    expect(fieldPatch(field('dimse1'), true, 1)).toEqual({ dimse1: true });
    expect(fieldPatch(field('dimse1'), 'x', 1)).toBeNull();
    expect(fieldPatch(field('dimdsep'), ',', 1)).toEqual({ dimdsep: ',' });
  });

  it('reads a number with a decimal comma', () => {
    expect(parseNumber('2,5')).toBe(2.5);
    expect(parseNumber(' 2.5 ')).toBe(2.5);
    expect(parseNumber('')).toBeNaN();
    expect(parseNumber('abc')).toBeNaN();
  });

  it('lists the fields whose value differs from the style', () => {
    const keys = differingKeys(DIM_STYLE_FIELDS, defaultDimStyle, { dimdec: 3, dimtxt: defaultDimStyle.dimtxt });
    expect([...keys]).toEqual(['dimdec']);
  });

  it('names a copy with the first free number', () => {
    expect(copyName('Plan', new Set(['Plan']))).toBe('Plan (2)');
    expect(copyName('Plan', new Set(['Plan', 'plan (2)']))).toBe('Plan (3)');
  });

  it('offers the arrows by the block name they are stored under', () => {
    expect(ARROW_CHOICES.find((a) => a.kind === 'closed-filled')!.block).toBe('');
    expect(ARROW_CHOICES.find((a) => a.kind === 'oblique')!.block).toBe('_Oblique');
  });
});
