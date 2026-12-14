import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  AppId,
  BlockRecord,
  CadDocument,
  Color,
  DimensionLinear,
  DimensionOverrides,
  EntityPlotStyleType,
  Hatch,
  Line,
  PaperMargin,
  PdfUnderlay,
  PlotRotation,
  RasterImage,
  RasterVariables,
  Viewport,
  ViewportStatusFlags,
  XY,
  XYZ,
  addImage,
  addPaperLayout,
  addPdfUnderlay,
  addViewport,
  copyLayout,
  deleteLayout,
  effectiveDimensionStyle,
  entityPlotStyleName,
  layerPlotStyleName,
  layoutByName,
  layoutsInTabOrder,
  moveLayout,
  pdfDefinitions,
  plotStyleNames,
  readDwg,
  readDxf,
  renameLayout,
  setDimensionOverrides,
  dimensionOverridesOf,
  setEntityPlotStyle,
  setLayerPlotStyle,
  setTextStyleTypeface,
  setViewportClip,
  textStyleIsBold,
  textStyleIsItalic,
  textStyleTypeface,
  writeDwg,
  writeDxf,
} from './index';

// Stage 4's objects (the annotation and plotting PRD): the typeface of a text style, the background of a hatch, named
// plot styles, dimension style overrides, images and PDF underlays made from nothing, and paper layouts. Each is made on
// the new-drawing template with invented values, written and read back in the formats and versions the library writes.

const template = () => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;

const versions = [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1021, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032];

type Format = { name: string; through: (document: CadDocument) => CadDocument };
const formats: Format[] = [
  // The library writes no DWG of R2007 (AC1021).
  ...versions.filter((version) => version !== ACadVersion.AC1021).map((version): Format => ({
    name: `DWG ${version}`,
    through: (document) => {
      document.header.version = version;
      return readDwg(writeDwg(document).data).document;
    },
  })),
  ...versions.map((version): Format => ({
    name: `DXF ${version}`,
    through: (document) => {
      document.header.version = version;
      return readDxf(writeDxf(document).data).document;
    },
  })),
];

const standardApp = (document: CadDocument): AppId => document.appIds.get('ACAD') ?? (() => { const created = new AppId('ACAD'); document.appIds.add(created); return created; })();

const modelOf = (document: CadDocument): BlockRecord => document.modelSpace()!;

describe('text style typeface', () => {
  it('is set, read and cleared as typed values', () => {
    const document = template();
    const style = document.textStyles.get('Standard')!;
    expect(textStyleTypeface(style)).toBe('');
    setTextStyleTypeface(style, standardApp(document), 'Invented Sans', true, false);
    expect([textStyleTypeface(style), textStyleIsBold(style), textStyleIsItalic(style)]).toEqual(['Invented Sans', true, false]);
    setTextStyleTypeface(style, standardApp(document), 'Invented Serif', false, true);
    expect([textStyleTypeface(style), textStyleIsBold(style), textStyleIsItalic(style)]).toEqual(['Invented Serif', false, true]);
    expect(style.extendedData!.length).toBe(1);
    setTextStyleTypeface(style, standardApp(document), '', false, false);
    expect(textStyleTypeface(style)).toBe('');
  });

  for (const format of formats) {
    it(`survives ${format.name}`, () => {
      const document = template();
      setTextStyleTypeface(document.textStyles.get('Standard')!, standardApp(document), 'Invented Sans', true, true);
      const back = format.through(document).textStyles.get('Standard')!;
      expect([textStyleTypeface(back), textStyleIsBold(back), textStyleIsItalic(back)]).toEqual(['Invented Sans', true, true]);
    });
  }
});

describe('hatch background colour', () => {
  for (const version of versions) {
    it(`survives DXF ${version}`, () => {
      const document = template();
      const hatch = new Hatch();
      hatch.backgroundColor = Color.fromIndex(5);
      hatch.owner = modelOf(document);
      modelOf(document).entities.push(hatch);
      document.header.version = version;
      const back = readDxf(writeDxf(document).data).document;
      const found = modelOf(back).entities.find((entity) => entity instanceof Hatch) as Hatch;
      expect(found.backgroundColor?.index).toBe(5);
    });
  }
});

describe('named plot styles', () => {
  it('are made on demand and named through the dictionary', () => {
    const document = template();
    const line = new Line();
    line.owner = modelOf(document);
    modelOf(document).entities.push(line);
    expect(entityPlotStyleName(document, line)).toBe('');
    expect(setEntityPlotStyle(document, line, 'Invented Pen 3')).toBe(true);
    expect(entityPlotStyleName(document, line)).toBe('Invented Pen 3');
    expect(line.plotStyleType).toBe(EntityPlotStyleType.ByObjectId);
    expect(plotStyleNames(document)).toContain('Invented Pen 3');
    expect(setEntityPlotStyle(document, line, '')).toBe(true);
    expect(entityPlotStyleName(document, line)).toBe('');
    const layer = document.layers.get('0')!;
    expect(setLayerPlotStyle(document, layer, 'Invented Pen 3')).toBe(true);
    expect(layerPlotStyleName(document, layer)).toBe('Invented Pen 3');
  });

  for (const format of formats) {
    it(`survive ${format.name}`, () => {
      const document = template();
      const line = new Line();
      line.owner = modelOf(document);
      modelOf(document).entities.push(line);
      setEntityPlotStyle(document, line, 'Invented Pen 3');
      setLayerPlotStyle(document, document.layers.get('0')!, 'Invented Pen 5');
      const back = format.through(document);
      const found = modelOf(back).entities.find((entity) => entity instanceof Line)!;
      // A DXF before R2007 has no group for an entity's plot style, which is the format's limit.
      const dxfBefore2007 = format.name.startsWith('DXF') && Number(format.name.slice(4)) < ACadVersion.AC1021;
      if (!dxfBefore2007) {
        expect(entityPlotStyleName(back, found)).toBe('Invented Pen 3');
      }
      expect(layerPlotStyleName(back, back.layers.get('0')!)).toBe('Invented Pen 5');
    });
  }
});

describe('dimension style overrides', () => {
  const dimensionOf = (document: CadDocument): DimensionLinear => {
    const dimension = new DimensionLinear();
    dimension.style = document.dimensionStyles.get('Standard')!;
    dimension.owner = modelOf(document);
    modelOf(document).entities.push(dimension);
    return dimension;
  };

  it('are coded, read back and applied over the base style', () => {
    const document = template();
    const dimension = dimensionOf(document);
    const base = dimension.style!;
    const overrides = new DimensionOverrides();
    overrides.values.textHeight = 0.5;
    overrides.mark(140);
    overrides.values.decimalSeparator = 44;
    overrides.mark(278);
    overrides.values.linearScaleFactor = 2.5;
    overrides.mark(144);
    setDimensionOverrides(dimension, document, overrides);
    const read = dimensionOverridesOf(dimension, document);
    expect(read.codes.slice().sort((a, b) => a - b)).toEqual([140, 144, 278]);
    expect([read.values.textHeight, read.values.decimalSeparator, read.values.linearScaleFactor]).toEqual([0.5, 44, 2.5]);
    const effective = effectiveDimensionStyle(dimension, document);
    expect([effective.textHeight, effective.decimalSeparator, effective.linearScaleFactor]).toEqual([0.5, 44, 2.5]);
    // The base style is not touched.
    expect(base.textHeight).not.toBe(0.5);
    expect(effective).not.toBe(base);
    setDimensionOverrides(dimension, document, new DimensionOverrides());
    expect(dimensionOverridesOf(dimension, document).isEmpty()).toBe(true);
    expect(effectiveDimensionStyle(dimension, document).textHeight).toBe(base.textHeight);
  });

  for (const format of formats) {
    it(`survive ${format.name}`, () => {
      const document = template();
      const dimension = dimensionOf(document);
      const overrides = new DimensionOverrides();
      overrides.values.textHeight = 0.5;
      overrides.mark(140);
      overrides.values.decimalSeparator = 44;
      overrides.mark(278);
      setDimensionOverrides(dimension, document, overrides);
      const back = format.through(document);
      const found = modelOf(back).entities.find((entity) => entity instanceof DimensionLinear) as DimensionLinear;
      const effective = effectiveDimensionStyle(found, back);
      expect([effective.textHeight, effective.decimalSeparator]).toEqual([0.5, 44]);
    });
  }
});

describe('images and PDF underlays made from nothing', () => {
  const made = (document: CadDocument) => {
    const image = addImage(document, modelOf(document), 'Invented Photo', 'invented-photo.png', 640, 480, new XYZ(10, 20, 0), 0.25)!;
    const underlay = addPdfUnderlay(document, modelOf(document), 'invented-sheet.pdf', '1', new XYZ(5, 6, 0), 2)!;
    const second = addPdfUnderlay(document, modelOf(document), 'invented-sheet.pdf', '1', new XYZ(50, 60, 0), 1)!;
    return { image, underlay, second };
  };

  it('share a definition per file and page, and keep the dictionaries', () => {
    const document = template();
    const { image, underlay, second } = made(document);
    expect(image.definition!.fileName).toBe('invented-photo.png');
    expect(document.imageDefinitions().length).toBe(1);
    expect(pdfDefinitions(document).length).toBe(1);
    expect(underlay.definition).toBe(second.definition);
    expect(underlay.definition!.reactors!.length).toBe(2);
    expect(document.rootDictionary!.get('ACAD_IMAGE_VARS')).toBeInstanceOf(RasterVariables);
    // A second image of the same name gets its own entry.
    addImage(document, modelOf(document), 'Invented Photo', 'other.png', 10, 10, new XYZ(0, 0, 0), 1);
    expect(document.imageDefinitions().length).toBe(2);
  });

  for (const format of formats) {
    it(`are written as AutoCAD expects through ${format.name}`, () => {
      const document = template();
      made(document);
      const back = format.through(document);
      const entities = modelOf(back).entities;
      const image = entities.find((entity) => entity instanceof RasterImage) as RasterImage;
      expect(image.definition!.fileName).toBe('invented-photo.png');
      expect([image.size.x, image.size.y]).toEqual([640, 480]);
      expect(image.definitionReactor).not.toBeNull();
      expect(back.rootDictionary!.get('ACAD_IMAGE_VARS')).toBeInstanceOf(RasterVariables);
      const underlays = entities.filter((entity) => entity instanceof PdfUnderlay) as PdfUnderlay[];
      expect(underlays.length).toBe(2);
      expect(underlays[0].definition).toBe(underlays[1].definition);
      expect([underlays[0].definition!.file, pdfDefinitions(back).length]).toEqual(['invented-sheet.pdf', 1]);
      expect(underlays[0].xScale).toBe(2);
    });
  }
});

describe('paper layouts', () => {
  const margin = () => {
    const m = new PaperMargin();
    m.left = 5;
    m.bottom = 6;
    m.right = 7;
    m.top = 8;
    return m;
  };
  const sheet = (document: CadDocument, name: string) =>
    addPaperLayout(document, name, 'ISO_A3_(420.00_x_297.00_MM)', 420, 297, PlotRotation.Degrees90, margin(), 1, 50, 'invented.ctb')!;

  it('are made, renamed, reordered, copied and deleted', () => {
    const document = template();
    const before = document.layouts().length;
    const first = sheet(document, 'Sheet A');
    const second = sheet(document, 'Sheet B');
    expect(document.layouts().length).toBe(before + 2);
    expect(first.associatedBlock!.name).toBe('*Paper_Space0');
    expect(second.associatedBlock!.name).toBe('*Paper_Space1');
    expect(first.associatedBlock!.layoutHandle).toBe(first.handle);
    expect(sheet(document, 'sheet a')).toBeNull();
    const firstViewport = first.associatedBlock!.entities[0] as Viewport;
    expect([firstViewport.id(), firstViewport.representsPaper(), firstViewport.width, firstViewport.height]).toEqual([1, true, 420, 297]);

    expect(renameLayout(document, first, 'Sheet B')).toBe(false);
    expect(renameLayout(document, first, 'Plan')).toBe(true);
    expect(layoutByName(document, 'Plan')).toBe(first);
    expect(layoutByName(document, 'Sheet A')).toBeNull();

    expect(moveLayout(document, second, 1)).toBe(true);
    expect(layoutsInTabOrder(document).map((l) => l.tabOrder)).toEqual(layoutsInTabOrder(document).map((_, i) => i));
    expect(layoutsInTabOrder(document)[1]).toBe(second);

    const copy = copyLayout(document, first, 'Plan copy')!;
    expect([copy.paperWidth, copy.paperHeight, copy.styleSheet, copy.paperRotation]).toEqual([420, 297, 'invented.ctb', PlotRotation.Degrees90]);
    expect(copy.unprintableMargin.right).toBe(7);

    expect(deleteLayout(document, second)).toBe(true);
    expect(document.blockRecords.get('*Paper_Space1')).toBeNull();
    expect(layoutByName(document, 'Sheet B')).toBeNull();
    expect(layoutsInTabOrder(document).map((l) => l.tabOrder)).toEqual(layoutsInTabOrder(document).map((_, i) => i));
    expect(deleteLayout(document, document.layouts().find((l) => !l.isPaperSpace())!)).toBe(false);
  });

  for (const format of formats) {
    it(`survive ${format.name}, with their viewports and clip`, () => {
      const document = template();
      const layout = sheet(document, 'Sheet A');
      const extra = addViewport(document, layout, new XY(100, 100), 150, 100, new XY(1000, 2000), 500)!;
      const clip = new Line();
      setViewportClip(extra, clip);
      expect(extra.status & ViewportStatusFlags.NonRectangularClipping).not.toBe(0);
      const back = format.through(document);
      const found = layoutByName(back, 'Sheet A')!;
      expect([found.paperWidth, found.paperHeight, found.styleSheet, found.paperRotation, found.numeratorScale, found.denominatorScale])
        .toEqual([420, 297, 'invented.ctb', PlotRotation.Degrees90, 1, 50]);
      expect(found.unprintableMargin.left).toBe(5);
      expect(found.associatedBlock!.name).toBe('*Paper_Space0');
      const viewports = found.associatedBlock!.entities.filter((entity) => entity instanceof Viewport) as Viewport[];
      expect(viewports.length).toBe(2);
      expect(viewports[0].representsPaper()).toBe(true);
      expect([viewports[1].width, viewports[1].viewHeight]).toEqual([150, 500]);
      expect(viewports[1].boundary).not.toBeNull();
      expect(layoutsInTabOrder(back).map((l) => l.tabOrder)).toEqual(layoutsInTabOrder(back).map((_, i) => i));
    });
  }
});
