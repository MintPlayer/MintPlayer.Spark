import { PlotImageTooLargeError, pngLimits } from '@mintplayer/mercator-plot/settings';
import type { Box, ModelAreaChoice, PlotColorMode, PlotFormat, PlotJob, PlotJobSheet, PlotSheetInfo } from './plot-types';

// The choices of the plot dialog and what follows from them (annotation PRD D13 to D16, M7, M13): the paper sizes, the names of the files,
// what a PNG can be, and the job the worker gets. The last choices are kept per drawing, on the device (the page reads and writes them
// through `loadPlotSettings` and `savePlotSettings`). Nothing here knows Angular.

export type PaperName = 'A0' | 'A1' | 'A2' | 'A3' | 'A4';
export type Orientation = 'portrait' | 'landscape';
export type SheetScope = 'open' | 'some' | 'all';

/** ISO 216 in millimetres, portrait: width then height. */
export const PAPERS: Readonly<Record<PaperName, readonly [number, number]>> = {
  A0: [841, 1189],
  A1: [594, 841],
  A2: [420, 594],
  A3: [297, 420],
  A4: [210, 297],
};

export const PAPER_NAMES: readonly PaperName[] = ['A4', 'A3', 'A2', 'A1', 'A0'];

export const PNG_DPIS: readonly number[] = [72, 96, 150, 200, 300, 600];

/** The page of a model-space plot, in millimetres. */
export function paperOf(name: PaperName, orientation: Orientation): { widthMm: number; heightMm: number } {
  const [w, h] = PAPERS[name];
  return orientation === 'portrait' ? { widthMm: w, heightMm: h } : { widthMm: h, heightMm: w };
}

/** What a sheet's paper is called: `A1` and its orientation when it is an ISO size (within 1.5 mm), else null. */
export function isoNameOf(widthMm: number, heightMm: number): { paper: PaperName; orientation: Orientation } | null {
  for (const name of PAPER_NAMES) {
    const [w, h] = PAPERS[name];
    if (Math.abs(widthMm - w) <= 1.5 && Math.abs(heightMm - h) <= 1.5) return { paper: name, orientation: 'portrait' };
    if (Math.abs(widthMm - h) <= 1.5 && Math.abs(heightMm - w) <= 1.5) return { paper: name, orientation: 'landscape' };
  }
  return null;
}

/** The choices that are kept for a drawing. */
export interface PlotSettings {
  target: 'sheets' | 'model';
  sheetScope: SheetScope;
  /** The sheets of the scope `some`, by name. */
  sheetNames: string[];
  format: PlotFormat;
  dpi: number;
  modelArea: ModelAreaChoice;
  /** The scale 1:n of a model plot, or 0 to fit the area on the page. */
  denominator: number;
  paper: PaperName;
  orientation: Orientation;
  marginMm: number;
  /** `''` none (the colours and weights of the screen), `named` the table the drawing names, else the id of an account's table. */
  penId: string;
  color: PlotColorMode;
  lineweights: boolean;
}

export const DEFAULT_PLOT_SETTINGS: Readonly<PlotSettings> = {
  target: 'sheets',
  sheetScope: 'open',
  sheetNames: [],
  format: 'pdf',
  dpi: 150,
  modelArea: 'extents',
  denominator: 0,
  paper: 'A3',
  orientation: 'landscape',
  marginMm: 10,
  penId: '',
  color: 'color',
  lineweights: true,
};

export const NAMED_PEN = 'named';

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const numberIn = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;

/** Settings from what was stored: whatever is not valid any more takes the default, so an old or damaged entry never breaks the dialog. */
export function sanitizeSettings(value: unknown): PlotSettings {
  const d = DEFAULT_PLOT_SETTINGS;
  const o = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    target: oneOf(o['target'], ['sheets', 'model'], d.target),
    sheetScope: oneOf(o['sheetScope'], ['open', 'some', 'all'], d.sheetScope),
    sheetNames: Array.isArray(o['sheetNames']) ? o['sheetNames'].filter((n): n is string => typeof n === 'string').slice(0, 500) : [],
    format: oneOf(o['format'], ['pdf', 'svg', 'png'], d.format),
    dpi: numberIn(o['dpi'], 36, 1200, d.dpi),
    modelArea: oneOf(o['modelArea'], ['window', 'extents', 'screen'], d.modelArea),
    denominator: numberIn(o['denominator'], 0, 1e7, d.denominator),
    paper: oneOf(o['paper'], PAPER_NAMES, d.paper),
    orientation: oneOf(o['orientation'], ['portrait', 'landscape'], d.orientation),
    marginMm: numberIn(o['marginMm'], 0, 100, d.marginMm),
    penId: typeof o['penId'] === 'string' ? o['penId'] : d.penId,
    color: oneOf(o['color'], ['color', 'grey', 'black'], d.color),
    lineweights: typeof o['lineweights'] === 'boolean' ? o['lineweights'] : d.lineweights,
  };
}

/** The part of the Web Storage API that is used, so that a test gives its own. */
export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const settingsKey = (drawingKey: string): string => `mercator.plot.${drawingKey}`;

export function loadPlotSettings(storage: SettingsStorage | null, drawingKey: string): PlotSettings {
  try {
    const text = storage?.getItem(settingsKey(drawingKey));
    return sanitizeSettings(text ? JSON.parse(text) : null);
  } catch {
    return sanitizeSettings(null);
  }
}

export function savePlotSettings(storage: SettingsStorage | null, drawingKey: string, settings: PlotSettings): void {
  try {
    storage?.setItem(settingsKey(drawingKey), JSON.stringify(settings));
  } catch {
    // A full or blocked storage only means the choices are not kept.
  }
}

// ------------------------------------------------------------------------------------------------ the sheets a plot has

/** The sheets of the scope, in the order the drawing has them. `open` is the layout the viewer shows; none when model space is open. */
export function chosenSheets(settings: Pick<PlotSettings, 'sheetScope' | 'sheetNames'>, sheets: readonly PlotSheetInfo[], openName: string | null): PlotSheetInfo[] {
  if (settings.sheetScope === 'all') return [...sheets];
  if (settings.sheetScope === 'some') {
    const wanted = new Set(settings.sheetNames);
    return sheets.filter((s) => wanted.has(s.name));
  }
  const open = sheets.find((s) => s.name === openName);
  return open === undefined ? [] : [open];
}

/** Everything the job needs of the model-space choices. `screen` and `window` need a box, which the page has. */
export interface ModelInputs {
  screenBox: Box | null;
  windowBox: Box | null;
  /** The board in view when it stands in a layout of its own, by its block record; absent for model space. */
  owner?: string;
}

/** The area's box, null for the extents, or `undefined` when the choice needs a box the page does not have yet. */
export function modelWindow(settings: Pick<PlotSettings, 'modelArea'>, inputs: ModelInputs): Box | null | undefined {
  if (settings.modelArea === 'extents') return null;
  const box = settings.modelArea === 'screen' ? inputs.screenBox : inputs.windowBox;
  return box !== null && box[2] > box[0] && box[3] > box[1] ? box : undefined;
}

/**
 * The job of the dialog's choices. Null when it cannot be made: no sheet is chosen, or a model area has no box yet (the dialog says
 * which, from `problemsOf`).
 */
export function buildJob(args: {
  settings: PlotSettings;
  sheets: readonly PlotSheetInfo[];
  openName: string | null;
  model: ModelInputs;
  penBytes: Uint8Array | null;
  title: string;
}): PlotJob | null {
  const { settings } = args;
  let list: PlotJobSheet[];
  if (settings.target === 'model') {
    const window = modelWindow(settings, args.model);
    if (window === undefined) return null;
    const { widthMm, heightMm } = paperOf(settings.paper, settings.orientation);
    list = [{ kind: 'model', ...(args.model.owner === undefined ? {} : { owner: args.model.owner }), window, denominator: settings.denominator > 0 ? settings.denominator : null, widthMm, heightMm, marginMm: settings.marginMm }];
  } else {
    list = chosenSheets(settings, args.sheets, args.openName).map((s) => ({ kind: 'layout', name: s.name }));
  }
  if (list.length === 0) return null;
  return {
    format: settings.format,
    sheets: list,
    dpi: settings.dpi,
    penBytes: args.penBytes,
    color: settings.color,
    lineweights: settings.lineweights,
    title: args.title,
  };
}

/** What is wrong with the choices, as codes the dialog words; empty when a plot can start. */
export type PlotProblem = 'noSheet' | 'noWindow' | 'noScreen' | 'badScale' | 'badMargin';

export function problemsOf(settings: PlotSettings, sheets: readonly PlotSheetInfo[], openName: string | null, model: ModelInputs): PlotProblem[] {
  const found: PlotProblem[] = [];
  if (settings.target === 'sheets') {
    if (chosenSheets(settings, sheets, openName).length === 0) found.push('noSheet');
  } else {
    if (modelWindow(settings, model) === undefined) found.push(settings.modelArea === 'screen' ? 'noScreen' : 'noWindow');
    if (settings.denominator !== 0 && !(settings.denominator >= 1)) found.push('badScale');
    const { widthMm, heightMm } = paperOf(settings.paper, settings.orientation);
    if (!(settings.marginMm * 2 < Math.min(widthMm, heightMm))) found.push('badMargin');
  }
  return found;
}

// ------------------------------------------------------------------------------------------------ names of files

/** A name that every system takes as a file name: no path characters, no control characters, no dots or spaces at the end. */
export function safeFileName(name: string): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim();
  return cleaned === '' ? 'drawing' : cleaned.slice(0, 120);
}

/** The drawing's name without its file extension (`plan.dwg` is `plan`). */
export const drawingBaseName = (name: string): string => safeFileName(name.replace(/\.(dwg|dxf)$/i, ''));

export const EXTENSIONS: Readonly<Record<PlotFormat, string>> = { pdf: '.pdf', svg: '.svg', png: '.png' };

/** The file name of the plot: the drawing's name and, when one sheet goes in the file, the sheet's. */
export function plotFileName(drawing: string, sheet: string | null, format: PlotFormat): string {
  const base = drawingBaseName(drawing);
  return sheet === null ? `${base}${EXTENSIONS[format]}` : `${safeFileName(`${base} - ${sheet}`)}${EXTENSIONS[format]}`;
}

/**
 * The names of the files a job makes: one PDF for all the sheets, or an SVG or PNG for each sheet. `stem` is what the user typed (empty
 * for the drawing's name). Two sheets that would get one name are told apart by a number.
 */
export function plotFileNames(stem: string, drawing: string, sheetNames: readonly string[], format: PlotFormat): string[] {
  const base = stem.trim() === '' ? drawingBaseName(drawing) : safeFileName(stem.replace(/\.(pdf|svg|png)$/i, ''));
  if (format === 'pdf') return [`${base}${EXTENSIONS.pdf}`];
  if (sheetNames.length === 1 && stem.trim() !== '') return [`${base}${EXTENSIONS[format]}`];
  const used = new Map<string, number>();
  return sheetNames.map((sheet) => {
    const name = safeFileName(`${base} - ${sheet}`);
    const seen = used.get(name.toLowerCase()) ?? 0;
    used.set(name.toLowerCase(), seen + 1);
    return `${seen === 0 ? name : `${name} (${seen + 1})`}${EXTENSIONS[format]}`;
  });
}

// ------------------------------------------------------------------------------------------------ what a PNG can be

export type PngReport =
  | { ok: true; widthPx: number; heightPx: number; strips: number; megapixels: number }
  | { ok: false; reason: 'width' | 'height' | 'empty'; widthPx: number; heightPx: number; limit: number };

/** What a page makes at `dpi`, said before the plot (from the plot library's limits): the pixels, or the limit it is over. */
export function pngReport(widthMm: number, heightMm: number, dpi: number): PngReport {
  try {
    const limits = pngLimits(widthMm, heightMm, { dpi });
    return { ok: true, widthPx: limits.widthPx, heightPx: limits.heightPx, strips: limits.strips, megapixels: Math.round((limits.widthPx * limits.heightPx) / 100_000) / 10 };
  } catch (error) {
    if (error instanceof PlotImageTooLargeError) return { ok: false, reason: error.reason, widthPx: error.widthPx, heightPx: error.heightPx, limit: error.limit };
    throw error;
  }
}

/** The highest of the dpis that fits, for a page: what the dialog offers as "the most this sheet can have". */
export function highestDpi(widthMm: number, heightMm: number): number {
  const fits = PNG_DPIS.filter((dpi) => pngReport(widthMm, heightMm, dpi).ok);
  return fits.length === 0 ? 0 : Math.max(...fits);
}

/** The resolution of a preview: the longest side of the picture is about `longestPx` pixels, never over 150 dpi. */
export function previewDpi(widthMm: number, heightMm: number, longestPx = 900): number {
  const inches = Math.max(widthMm, heightMm) / 25.4;
  return Math.max(10, Math.min(150, longestPx / Math.max(inches, 1e-6)));
}

/** The scale of a model plot, as millimetres on the page for one drawing unit, from 1:n. */
export const mmPerUnitOf = (denominator: number, unitsPerMetre: number): number => 1000 / (denominator * unitsPerMetre);
