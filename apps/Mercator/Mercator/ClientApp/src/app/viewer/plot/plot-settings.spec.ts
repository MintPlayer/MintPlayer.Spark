import { describe, expect, it } from 'vitest';
import {
  buildJob,
  chosenSheets,
  DEFAULT_PLOT_SETTINGS,
  highestDpi,
  isoNameOf,
  loadPlotSettings,
  mmPerUnitOf,
  modelWindow,
  paperOf,
  plotFileName,
  plotFileNames,
  pngReport,
  previewDpi,
  problemsOf,
  safeFileName,
  sanitizeSettings,
  savePlotSettings,
  settingsKey,
  type PlotSettings,
} from './plot-settings';
import type { PlotSheetInfo } from './plot-types';

const sheet = (name: string, widthMm = 594, heightMm = 841): PlotSheetInfo => ({ name, widthMm, heightMm, rotation: 0, penTableName: null });
const sheets = [sheet('Plan'), sheet('Detail', 841, 594), sheet('Legend', 210, 297)];
const noModel = { screenBox: null, windowBox: null };
const settings = (patch: Partial<PlotSettings> = {}): PlotSettings => ({ ...DEFAULT_PLOT_SETTINGS, sheetNames: [], ...patch });

describe('the sheets of a plot', () => {
  it('takes the open sheet, some sheets in the drawing\'s order, or all', () => {
    expect(chosenSheets(settings({ sheetScope: 'open' }), sheets, 'Detail').map((s) => s.name)).toEqual(['Detail']);
    expect(chosenSheets(settings({ sheetScope: 'open' }), sheets, null)).toEqual([]);
    expect(chosenSheets(settings({ sheetScope: 'some', sheetNames: ['Legend', 'Plan', 'Gone'] }), sheets, null).map((s) => s.name)).toEqual(['Plan', 'Legend']);
    expect(chosenSheets(settings({ sheetScope: 'all' }), sheets, null)).toHaveLength(3);
  });

  it('builds a job of the choices, and none when no sheet is chosen', () => {
    const job = buildJob({ settings: settings({ sheetScope: 'all', format: 'svg', color: 'grey' }), sheets, openName: null, model: noModel, penBytes: null, title: 'Drawing' });
    expect(job?.sheets).toEqual([{ kind: 'layout', name: 'Plan' }, { kind: 'layout', name: 'Detail' }, { kind: 'layout', name: 'Legend' }]);
    expect(job?.format).toBe('svg');
    expect(job?.color).toBe('grey');
    expect(buildJob({ settings: settings({ sheetScope: 'open' }), sheets, openName: null, model: noModel, penBytes: null, title: 'D' })).toBeNull();
  });
});

describe('a model-space plot', () => {
  it('needs a box for the screen and for a window, and none for the extents', () => {
    expect(modelWindow({ modelArea: 'extents' }, noModel)).toBeNull();
    expect(modelWindow({ modelArea: 'screen' }, noModel)).toBeUndefined();
    expect(modelWindow({ modelArea: 'screen' }, { screenBox: [0, 0, 10, 5], windowBox: null })).toEqual([0, 0, 10, 5]);
    // A box with no area is not a window.
    expect(modelWindow({ modelArea: 'window' }, { screenBox: null, windowBox: [3, 3, 3, 9] })).toBeUndefined();
  });

  it('makes its page from the paper, the orientation and the margin, and its scale from 1:n', () => {
    const job = buildJob({
      settings: settings({ target: 'model', modelArea: 'screen', paper: 'A1', orientation: 'landscape', marginMm: 12, denominator: 250 }),
      sheets,
      openName: null,
      model: { screenBox: [0, 0, 100, 50], windowBox: null },
      penBytes: null,
      title: 'D',
    });
    expect(job?.sheets).toEqual([{ kind: 'model', window: [0, 0, 100, 50], denominator: 250, widthMm: 841, heightMm: 594, marginMm: 12 }]);
    expect(paperOf('A4', 'portrait')).toEqual({ widthMm: 210, heightMm: 297 });
    // 1:500 in a drawing in metres: a metre is 2 mm; in millimetres (1000 units to a metre) a unit is 0.002 mm.
    expect(mmPerUnitOf(500, 1)).toBe(2);
    expect(mmPerUnitOf(500, 1000)).toBeCloseTo(0.002, 12);
  });

  it('names what is wrong before a plot starts', () => {
    expect(problemsOf(settings({ target: 'sheets' }), sheets, null, noModel)).toEqual(['noSheet']);
    expect(problemsOf(settings({ target: 'model', modelArea: 'window' }), sheets, null, noModel)).toEqual(['noWindow']);
    expect(problemsOf(settings({ target: 'model', modelArea: 'screen' }), sheets, null, noModel)).toEqual(['noScreen']);
    expect(problemsOf(settings({ target: 'model', denominator: 0.5, marginMm: 200 }), sheets, null, noModel)).toEqual(['badScale', 'badMargin']);
    expect(problemsOf(settings({ target: 'model' }), sheets, null, noModel)).toEqual([]);
  });
});

describe('the size of a PNG, said before the plot', () => {
  it('fits an A0 sheet at 300 dpi in strips', () => {
    const report = pngReport(841, 1189, 300);
    expect(report).toMatchObject({ ok: true, widthPx: 9933, heightPx: 14043 });
    expect(report.ok && report.strips).toBeGreaterThan(1);
  });

  it('says which limit an A0 sheet is over at 600 dpi, and what still fits', () => {
    const report = pngReport(841, 1189, 600);
    expect(report).toMatchObject({ ok: false, reason: 'width', widthPx: 19866, limit: 16384 });
    expect(highestDpi(841, 1189)).toBe(300);
    expect(highestDpi(210, 297)).toBe(600);
  });

  it('makes a preview of about 900 pixels on its longest side, never over 150 dpi', () => {
    const dpi = previewDpi(841, 1189);
    expect((1189 / 25.4) * dpi).toBeCloseTo(900, 0);
    expect(previewDpi(50, 50)).toBe(150);
  });
});

describe('the names of the files', () => {
  it('leaves out what no system takes in a name', () => {
    expect(safeFileName('plan: A/B?*.')).toBe('plan_ A_B__');
    expect(safeFileName('   ')).toBe('drawing');
    expect(plotFileName('survey.DWG', 'Sheet 1', 'pdf')).toBe('survey - Sheet 1.pdf');
    expect(plotFileName('survey.dxf', null, 'png')).toBe('survey.png');
  });

  it('writes one PDF for all sheets, and one SVG or PNG for each, told apart when the names are the same', () => {
    expect(plotFileNames('', 'plan.dwg', ['A', 'B'], 'pdf')).toEqual(['plan.pdf']);
    expect(plotFileNames('', 'plan.dwg', ['A', 'B'], 'svg')).toEqual(['plan - A.svg', 'plan - B.svg']);
    expect(plotFileNames('', 'plan.dwg', ['A', 'a'], 'png')).toEqual(['plan - A.png', 'plan - a (2).png']);
    expect(plotFileNames('Final.pdf', 'plan.dwg', ['A'], 'pdf')).toEqual(['Final.pdf']);
    expect(plotFileNames('Final', 'plan.dwg', ['A'], 'svg')).toEqual(['Final.svg']);
  });

  it('knows an ISO paper in either orientation', () => {
    expect(isoNameOf(841, 594)).toEqual({ paper: 'A1', orientation: 'landscape' });
    expect(isoNameOf(297.5, 420)).toEqual({ paper: 'A3', orientation: 'portrait' });
    expect(isoNameOf(300, 300)).toBeNull();
  });
});

describe('the choices kept for a drawing', () => {
  it('replaces what is not valid by the default, so an old entry never breaks the dialog', () => {
    const clean = sanitizeSettings({ format: 'tiff', dpi: 5, paper: 'A9', color: 'grey', sheetNames: ['x', 3], lineweights: 'yes', denominator: 250 });
    expect(clean).toMatchObject({ format: 'pdf', dpi: DEFAULT_PLOT_SETTINGS.dpi, paper: DEFAULT_PLOT_SETTINGS.paper, color: 'grey', sheetNames: ['x'], lineweights: true, denominator: 250 });
    expect(sanitizeSettings(null)).toEqual({ ...DEFAULT_PLOT_SETTINGS, sheetNames: [] });
  });

  it('keeps them per drawing in the storage it is given', () => {
    const held = new Map<string, string>();
    const storage = { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v) };
    savePlotSettings(storage, 'drawing-1', settings({ format: 'png', dpi: 300 }));
    expect(held.has(settingsKey('drawing-1'))).toBe(true);
    expect(loadPlotSettings(storage, 'drawing-1')).toMatchObject({ format: 'png', dpi: 300 });
    expect(loadPlotSettings(storage, 'drawing-2')).toMatchObject({ format: 'pdf' });
    held.set(settingsKey('broken'), '{not json');
    expect(loadPlotSettings(storage, 'broken').format).toBe('pdf');
  });
});
