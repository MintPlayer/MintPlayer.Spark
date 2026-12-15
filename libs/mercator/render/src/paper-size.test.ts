import { describe, expect, it } from 'vitest';
import { paperSizeOf, sizeInPaperName } from './paper-size';

const layout = (paperSize: string, w = 0, h = 0, pageName = '') => ({ paperWidth: w, paperHeight: h, paperSize, pageName });

describe('the size of a sheet without a page setup', () => {
  it('keeps the size the layout holds', () => {
    expect(paperSizeOf(layout('', 420, 297), null)).toEqual({ widthMm: 420, heightMm: 297, source: 'layout' });
  });

  it('reads the size in the paper\'s name, in millimetres and in inches', () => {
    expect(paperSizeOf(layout('ISO_A0_(1189.00_x_841.00_MM)'), null)).toEqual({ widthMm: 1189, heightMm: 841, source: 'name' });
    const d = paperSizeOf(layout('ANSI_D_(34.00_x_22.00_Inches)'), null);
    expect([Math.round(d.widthMm), Math.round(d.heightMm)]).toEqual([864, 559]);
    expect(sizeInPaperName('Custom_(1200.00_x_594.00_MM)')).toEqual([1200, 594]);
  });

  it('knows a standard paper by its name alone', () => {
    expect(paperSizeOf(layout('A3'), null)).toMatchObject({ widthMm: 297, heightMm: 420, source: 'standard-name' });
    expect(paperSizeOf(layout('', 0, 0, 'Letter'), null)).toMatchObject({ widthMm: 215.9, source: 'standard-name' });
  });

  it('rounds the extents of the shapes up to a standard paper, either way round, and falls back to A3', () => {
    expect(paperSizeOf(layout(''), [400, 280])).toEqual({ widthMm: 420, heightMm: 297, source: 'extents' });
    expect(paperSizeOf(layout(''), [280, 400])).toEqual({ widthMm: 297, heightMm: 420, source: 'extents' });
    expect(paperSizeOf(layout(''), [5000, 3000])).toMatchObject({ widthMm: 1189, source: 'extents' });
    expect(paperSizeOf(layout(''), null)).toEqual({ widthMm: 420, heightMm: 297, source: 'default' });
  });
});
