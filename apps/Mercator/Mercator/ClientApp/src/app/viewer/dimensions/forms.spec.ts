import { defaultDimStyle, type CoordinateRow, type LegendItem } from '@mintplayer/mercator-annotate';
import { DIM_STYLE_FIELDS } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { answerOf, chosenColumns, moveColumn, setColumn, startForm } from './coordinate-form';
import { csvFileText, csvHead, csvSeparatorOf } from './csv-file';
import { overrideAnswer, startValues, type DimOverridesData } from './dim-overrides';
import { legendAnswer, nameOf, setAll, setName, setOn, startLegend } from './legend-form';

// The answers of the smaller forms (annotation PRD D4, D8): what each one gives the command. Invented data.

describe('the answer of the overrides form', () => {
  const style = { ...defaultDimStyle, dimdec: 2 };
  const data = (over: Partial<DimOverridesData> = {}): DimOverridesData => ({ fields: DIM_STYLE_FIELDS, scale: 500, unitsPerMetre: 1, style, ...over });

  it('answers nothing when nothing differs from the style', () => {
    expect(overrideAnswer(data(), startValues(data()))).toEqual({});
  });

  it('answers the fields that differ from the style', () => {
    expect(overrideAnswer(data(), { ...style, dimdec: 3, dimse1: true })).toEqual({ dimdec: 3, dimse1: true });
  });

  it('answers the style value of a field that stands as in the style again, which takes it out of the override', () => {
    const d = data({ overrides: { dimdec: 3 } });
    expect(startValues(d).dimdec).toBe(3);
    expect(overrideAnswer(d, { ...startValues(d), dimdec: 2 })).toEqual({ dimdec: 2 });
    // Left as it is, the override is answered as it is.
    expect(overrideAnswer(d, startValues(d))).toEqual({ dimdec: 3 });
  });

  it('starts from the default style when the command gives none', () => {
    const d = data({ style: undefined });
    expect(startValues(d)).toEqual(defaultDimStyle);
  });
});

describe('the coordinate table form', () => {
  const rows: CoordinateRow[] = [
    { name: '1', x: 1, y: 2 },
    { name: '2', x: 3, y: 4 },
  ];
  const data = { rows, columns: ['name', 'x', 'y', 'z', 'code'] as const, scale: 500 };

  it('starts with the columns the rows can fill', () => {
    expect(chosenColumns(startForm(data))).toEqual(['name', 'x', 'y']);
    expect(chosenColumns(startForm({ ...data, rows: [{ ...rows[0], z: 5, code: 'gb' }] }))).toEqual(['name', 'x', 'y', 'z', 'code']);
  });

  it('moves a column and answers in the order shown', () => {
    let form = startForm(data);
    form = moveColumn(form, 'y', -1);
    form = setColumn(form, 'name', false);
    form = { ...form, decimalsXy: 3, decimalSeparator: ',', title: ' Points ' };
    expect(answerOf(form)).toEqual({ columns: ['y', 'x'], decimals: { x: 3, y: 3, z: 2 }, decimalSeparator: ',', order: 'input', title: 'Points', textHeightMm: 2.5 });
  });

  it('keeps the first column in place when asked to move up', () => {
    const form = startForm(data);
    expect(moveColumn(form, 'name', -1)).toBe(form);
  });
});

describe('the legend form', () => {
  const items: LegendItem[] = [
    { kind: 'symbol', name: 'Tree', ref: 'TREE' },
    { kind: 'line', name: 'Fence', ref: 'DASHED' },
    { kind: 'hatch', name: 'Grass', ref: 'GRASS' },
  ];
  const data = { items, scale: 500, unitsPerMetre: 1 };

  it('answers the ticked items, in the drawing order, with the names written', () => {
    let form = startLegend(data);
    form = setOn(form, 1, false);
    form = setName(form, 0, '  Old tree ');
    form = { ...form, title: 'Legend' };
    expect(legendAnswer(form)).toEqual({ items: [{ ...items[0], name: 'Old tree' }, items[2]], title: 'Legend', textHeightMm: 2.5 });
  });

  it('falls back to the drawing name for an empty name', () => {
    const form = setName(startLegend(data), 2, '   ');
    expect(nameOf(form.choices[2])).toBe('Grass');
  });

  it('ticks all or none', () => {
    expect(legendAnswer(setAll(startLegend(data), false)).items).toEqual([]);
    expect(legendAnswer(setAll(setAll(startLegend(data), false), true)).items).toHaveLength(3);
  });
});

describe('the CSV file', () => {
  const csv = 'Point;X;Y\r\n1;1,00;2,00\r\n2;3,00;4,00\r\n';

  it('shows the first lines and finds the separator', () => {
    expect(csvHead(csv, 2)).toEqual(['Point;X;Y', '1;1,00;2,00']);
    expect(csvSeparatorOf(csv)).toBe(';');
    expect(csvSeparatorOf('Point,X,Y\r\n')).toBe(',');
    expect(csvSeparatorOf('Point\r\n')).toBeNull();
  });

  it('starts the saved text with a byte order mark so Excel reads it as UTF-8', () => {
    expect(csvFileText(csv).charCodeAt(0)).toBe(0xfeff);
    expect(csvFileText(csv).slice(1)).toBe(csv);
  });
});
