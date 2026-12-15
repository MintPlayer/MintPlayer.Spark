import { defaultDimStyle, type CoordinateRow } from '@mintplayer/mercator-annotate';
import { defaultLabelForm, defaultLeaderPaperSizes, defaultPaperSizes, leaderStyleAtScale, paperDimStyle } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { partsOf, pictureOf, plainText, type PicturePart } from './annot-picture';
import { coordinateCells, dimensionPicture, labelsPicture, leaderPicture } from './annot-samples';

// The pictures the forms show are made by the real builders (annotation PRD D4, D7): invented sizes, no fonts (the estimate engine).

const texts = (parts: readonly PicturePart[]): string[] => parts.flatMap((p) => (p.k === 'text' ? [p.value] : []));
const style = (over = {}) => ({ ...paperDimStyle({ ...defaultDimStyle, dimdec: 2 }, defaultPaperSizes, 500, 1), ...over });

describe('the pictures of the forms', () => {
  it('draws a sample dimension of 60 mm on paper with its measured text', () => {
    const picture = dimensionPicture(style(), 1)!;
    expect(texts(picture.parts)).toEqual(['30.00']);
    expect(picture.parts.some((p) => p.k === 'line')).toBe(true);
    // Arrows are inserted blocks: their bodies are in the picture as paths.
    expect(picture.parts.some((p) => p.k === 'path' && p.fill)).toBe(true);
  });

  it('follows the style: more decimals, another arrow', () => {
    expect(texts(dimensionPicture(style({ dimdec: 3 }), 1)!.parts)).toEqual(['30.000']);
    const dots = dimensionPicture(style({ dimblk: '_Dot' }), 1)!;
    expect(dots.parts.some((p) => p.k === 'circle' || (p.k === 'path' && p.fill))).toBe(true);
  });

  it('is the same picture for a drawing in millimetres as for one in metres, with the length in the drawing unit', () => {
    const metres = dimensionPicture(style(), 1)!;
    const millimetres = dimensionPicture(paperDimStyle({ ...defaultDimStyle, dimdec: 2 }, defaultPaperSizes, 500, 1000), 1000)!;
    expect(texts(millimetres.parts)).toEqual(['30000.00']);
    expect(millimetres.parts.length).toBe(metres.parts.length);
  });

  it('samples 60 mm on paper at the drawing scale for a style of another program, which read 0,06 (found by hand 2026-12-15)', () => {
    const iso = { ...defaultDimStyle, dimscale: 1, dimdec: 2, dimtxt: 2.5, dimasz: 2.5 };
    expect(texts(dimensionPicture(iso, 1, null, 500)!.parts)).toEqual(['30.00']);
    expect(texts(dimensionPicture(style(), 1, null, 500)!.parts)).toEqual(['30.00']);
  });

  it('draws a sample leader with its text', () => {
    const leader = leaderStyleAtScale(defaultLeaderPaperSizes, 500, {}, 1);
    const picture = leaderPicture(leader, 500, 1)!;
    expect(texts(picture.parts)).toEqual(['Text']);
  });

  it('draws the labels a form asks for on a sample parcel', () => {
    const both = labelsPicture(defaultLabelForm, 500, 1)!;
    expect(texts(both.parts).sort()).toEqual(['1', '2', '25.00', '25.00', '3', '4', '40.00', '40.00']);
    const cornersOnly = labelsPicture({ ...defaultLabelForm, lengths: false }, 500, 1)!;
    expect(texts(cornersOnly.parts).sort()).toEqual(['1', '2', '3', '4']);
    const comma = labelsPicture({ ...defaultLabelForm, corners: false, decimals: 1, decimalSeparator: ',' }, 500, 1)!;
    expect(texts(comma.parts).sort()).toEqual(['25,0', '25,0', '40,0', '40,0']);
  });

  it('writes the first rows of a table as the table does', () => {
    const rows: CoordinateRow[] = [
      { name: 'P10', x: 150000.126, y: 200000.5, z: 12.3456 },
      { name: 'P2', x: 150001, y: 200001 },
    ];
    const options = { columns: ['name', 'x', 'z'] as const, decimals: { x: 2, y: 2, z: 1 }, decimalSeparator: ',', order: 'name' as const };
    expect(coordinateCells(rows, options, 5, defaultDimStyle)).toEqual([
      ['P2', '150001,00', ''],
      ['P10', '150000,13', '12,3'],
    ]);
    expect(coordinateCells(rows, options, 1, defaultDimStyle)).toHaveLength(1);
  });
});

describe('the parts of a picture', () => {
  it('turns the y axis over and keeps a block where it is inserted', () => {
    const parts = partsOf(
      [
        { kind: 'line', a: [0, 0, 0], b: [10, 5, 0] },
        { kind: 'insert', block: 'B', at: [10, 0, 0], rotation: Math.PI / 2, scale: 2 },
      ],
      new Map([['B', [{ kind: 'line', a: [0, 0, 0], b: [-1, 0, 0] }]]]),
    );
    expect(parts[0]).toEqual({ k: 'line', x1: 0, y1: 0, x2: 10, y2: -5 });
    // -x of the block, turned a quarter and doubled, goes from (10,0) to (10,-2) up in the drawing: down on the screen.
    const block = parts[1];
    expect(block.k === 'line' && [block.x1, block.y1, block.x2, block.y2].map((n) => Math.round(n * 1e6) / 1e6)).toEqual([10, 0, 10, 2]);
  });

  it('strips the codes of an MTEXT', () => {
    expect(plainText('{\\fArial|b1;12.50}\\Pm%%d')).toBe('12.50 m°');
  });

  it('fits a viewBox around the parts and gives none for nothing', () => {
    expect(pictureOf([])).toBeNull();
    const picture = pictureOf([{ k: 'line', x1: 0, y1: 0, x2: 10, y2: -10 }], 0)!;
    expect(picture.viewBox).toBe('0 -10 10 10');
  });
});
