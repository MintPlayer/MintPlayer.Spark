import { METRIC_SCALE, type LengthScale } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { cornerHeightText, cornerLength, cornerRows, heightToSend, typedHeight } from './corner-list';

// The Properties window's list of corners (docs/mercator_leftovers_PRD.md D30).

// A drawing in millimetres, shown in metres: a length of 1500 drawing units is 1.5 m.
const MILLIMETRES: LengthScale = { unit: 'm', metresPerDrawingUnit: 0.001 };

describe('the corner list', () => {
  it('numbers the corners from 1', () => {
    const rows = cornerRows([
      { x: 1, y: 2, height: null, linked: false },
      { x: 3, y: 4, height: 5, linked: true },
    ]);
    expect(rows.map((row) => [row.number, row.x, row.y, row.height, row.linked])).toEqual([
      [1, 1, 2, null, false],
      [2, 3, 4, 5, true],
    ]);
  });

  it('shows places and heights in the length unit, and no height as empty', () => {
    expect(cornerLength(1500, MILLIMETRES)).toBe('1.5');
    expect(cornerHeightText(1500, MILLIMETRES)).toBe('1.5');
    expect(cornerHeightText(null, METRIC_SCALE)).toBe('');
  });

  it('reads a typed height in the length unit back into drawing units', () => {
    expect(typedHeight('1,5', MILLIMETRES)).toEqual({ ok: true, height: expect.closeTo(1500, 6) });
    expect(typedHeight(' -2.25 ', METRIC_SCALE)).toEqual({ ok: true, height: -2.25 });
  });

  it('takes an empty text as no height', () => {
    expect(typedHeight('', METRIC_SCALE)).toEqual({ ok: true, height: null });
    expect(typedHeight('   ', METRIC_SCALE)).toEqual({ ok: true, height: null });
  });

  it('refuses what is no number', () => {
    for (const text of ['abc', '1.2.3', '12 m', '--1', 'NaN', '1e3']) expect(typedHeight(text, METRIC_SCALE)).toEqual({ ok: false });
  });

  it('sends a height only when it changes something', () => {
    expect(heightToSend('3', 3, METRIC_SCALE)).toBeUndefined();
    expect(heightToSend('3.0001', 3, METRIC_SCALE)).toBeUndefined();
    expect(heightToSend('4', 3, METRIC_SCALE)).toEqual({ height: 4 });
    expect(heightToSend('', 3, METRIC_SCALE)).toEqual({ height: null });
    expect(heightToSend('', null, METRIC_SCALE)).toBeUndefined();
    expect(heightToSend('abc', 3, METRIC_SCALE)).toBeUndefined();
  });
});
