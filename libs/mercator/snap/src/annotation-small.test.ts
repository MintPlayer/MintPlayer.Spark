import { DimensionLinear, MText, PdfUnderlay, RasterImage, TextEntity, UnderlayDisplayFlags, Viewport, XY, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { dimensionPoints, frameOf, imageFrame, underlayFrame, viewportFrame } from './frames';
import { fieldKindOf, sheetTexts, tagFromText, titleBlockCandidates } from './title-block';
import { clearPaperHeight, isPaperText, paperHeightOf, rescalePaperText, setPaperHeight, textStyleSpec, typefaceOf, withTypeface, worldToPaper } from './text-styles';
import { METRES_PER_MM, setViewportScale, viewportScaleOf } from './viewport-scale';

// The small parts of round 1 that had no test file of their own: frames, the viewport scale, the title block's texts and the text styles' typeface and paper height.

describe('viewport scale (D22)', () => {
  const view = { height: 20, viewHeight: 10 };

  it('is the model height over the paper height, in the units of one millimetre of paper', () => {
    expect(viewportScaleOf(view)).toBeCloseTo(500, 9);
    expect(viewportScaleOf(view, 1)).toBe(0.5);
    expect(viewportScaleOf({ height: 0, viewHeight: 10 })).toBeNull();
    expect(viewportScaleOf({ height: 10, viewHeight: 0 })).toBeNull();
  });

  it('is set to 1:n by the model height it shows, and refuses what is no scale', () => {
    expect(setViewportScale(view, 1000)).toBe(true);
    expect(view.viewHeight).toBeCloseTo(20 * 1000 * METRES_PER_MM, 12);
    expect(setViewportScale(view, 0)).toBe(false);
    expect(setViewportScale(view, Number.NaN)).toBe(false);
    expect(setViewportScale({ height: 0, viewHeight: 1 }, 100)).toBe(false);
  });
});

describe('frames', () => {
  it('has a viewport\'s rectangle, none for one with a boundary or no size', () => {
    const v = new Viewport();
    v.center = new XYZ(50, 40, 0);
    v.width = 20;
    v.height = 10;
    expect(viewportFrame(v)).toEqual({ corners: [[40, 35], [60, 35], [60, 45], [40, 45]], center: [50, 40] });
    v.height = 0;
    expect(viewportFrame(v)).toBeNull();
  });

  it('has an image\'s corners along its pixel vectors, turned', () => {
    const image = new RasterImage();
    image.insertPoint = new XYZ(0, 0, 0);
    image.size = new XY(10, 4);
    image.uVector = new XYZ(0, 1, 0);
    image.vVector = new XYZ(-1, 0, 0);
    const frame = imageFrame(image)!;
    expect(frame.corners).toEqual([[0, 0], [0, 10], [-4, 10], [-4, 0]]);
    expect(frame.center).toEqual([-2, 5]);
  });

  it('has an underlay\'s clip, or its whole page, turned and scaled as the underlay is; none without either', () => {
    const underlay = new PdfUnderlay();
    underlay.insertPoint = new XYZ(10, 20, 0);
    underlay.xScale = 2;
    underlay.yScale = 2;
    expect(underlayFrame(underlay)).toBeNull();
    underlay.flags = UnderlayDisplayFlags.ClippingOn;
    underlay.clipBoundaryVertices = [new XY(0, 0), new XY(50, 30)];
    expect(underlayFrame(underlay)?.corners).toEqual([[10, 20], [110, 20], [110, 80], [10, 80]]);
    underlay.rotation = Math.PI / 2;
    const turned = underlayFrame(underlay)!;
    expect(turned.corners[1][0]).toBeCloseTo(10, 9);
    expect(turned.corners[1][1]).toBeCloseTo(120, 9);
    expect(frameOf(new TextEntity())).toBeNull();
  });

  it('has the definition points of a dimension, each once', () => {
    const dimension = new DimensionLinear();
    dimension.definitionPoint = new XYZ(5, 5, 0);
    dimension.textMiddlePoint = new XYZ(2, 6, 0);
    dimension.firstPoint = new XYZ(0, 0, 0);
    dimension.secondPoint = new XYZ(5, 5, 0);
    expect(dimensionPoints(dimension)).toEqual([[5, 5], [2, 6], [0, 0]]);
  });
});

describe('the title block\'s texts (D11)', () => {
  const text = (value: string, x: number, y: number): TextEntity => {
    const t = new TextEntity();
    t.value = value;
    t.insertPoint = new XYZ(x, y, 0);
    return t;
  };

  it('knows a scale and a date from other text', () => {
    expect(fieldKindOf('1:500')).toBe('scale');
    expect(fieldKindOf('14/12/2026')).toBe('date');
    expect(fieldKindOf('Plan')).toBeNull();
  });

  it('makes a tag of a text: capitals, accents gone, words joined with an underscore, TEXT when nothing is left', () => {
    expect(tagFromText('Ontworpen door: René')).toBe('ONTWORPEN_DOOR_RENE');
    expect(tagFromText('  ')).toBe('TEXT');
  });

  it('lists the texts from top to bottom, names kept unique, the fields first named for what they are', () => {
    const list = titleBlockCandidates(sheetTexts([{ handle: '1', entity: text('Naam', 5, 5) }, { handle: '2', entity: text('Naam', 5, 15) }, { handle: '3', entity: text('1:250', 5, 30) }]));
    expect(list.map((c) => [c.handle, c.name, c.field])).toEqual([['3', 'SCALE', 'scale'], ['2', 'NAAM', null], ['1', 'NAAM_2', null]]);
  });
});

describe('text styles: typeface and paper height (D1, D2)', () => {
  const apps = new Map([['12', 'ACAD']]);

  it('keeps a typeface with bold and italic in the ACAD data of the record, and takes it away', () => {
    const record = withTypeface({ $t: 'TextStyle', name: 'Plan' }, 'Arial', true, false, apps);
    expect(typefaceOf(record, apps)).toEqual({ typeface: 'Arial', bold: true, italic: false });
    expect(typefaceOf(withTypeface(record, 'Arial', false, true, apps), apps)).toEqual({ typeface: 'Arial', bold: false, italic: true });
    expect(typefaceOf(withTypeface(record, null, false, false, apps), apps).typeface).toBeNull();
    expect(typefaceOf({ $t: 'TextStyle' }, apps)).toEqual({ typeface: null, bold: false, italic: false });
  });

  it('has a spec with plain defaults', () => {
    expect(textStyleSpec({ name: 'X' })).toMatchObject({ name: 'X', fixedHeight: 0, widthFactor: 1, oblique: 0, bold: false, backwards: false });
  });

  it('keeps a text on paper: the paper height is what it keeps, the world height follows the scale; an MTEXT and a plain text alike', () => {
    for (const text of [new TextEntity(), new MText()]) {
      expect(isPaperText(text)).toBe(true);
      expect(paperHeightOf(text)).toBeNull();
      setPaperHeight(text, 3, 200);
      expect(text.height).toBeCloseTo(0.6, 12);
      expect(worldToPaper(text.height, 200)).toBeCloseTo(3, 12);
      expect(rescalePaperText(text, 400)).toBe(true);
      expect(text.height).toBeCloseTo(1.2, 12);
      expect(paperHeightOf(text)).toEqual({ mm: 3, scale: 400 });
      clearPaperHeight(text);
      expect(paperHeightOf(text)).toBeNull();
    }
  });
});
