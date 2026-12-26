import { GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandIo, type CommandOption } from './command-session';
import type { ModifyCommand } from './modify-commands';
import type { SheetOp } from './sheet-ops';
import { pageSetup, PAPER_SIZES, type PageSetup } from './sheet-plans';
import type { SheetTemplate, TemplateText, TemplateTick } from './sheet-template';
import { VIEW_SCALES, type ViewShows, type ViewTurn } from './view-plans';

// The commands of sheets and their views (annotation PRD D9, D10, D22, D24; milestone M5). The sheet commands ask through a form the page
// shows (`io.dialog`); the view commands ask as the drafting commands do. Each hands the worker one op (`sheet-ops.ts`).

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const WHOLE = option('sheet', 'S');
const WINDOW = option('window', 'W');
const ALL = option('all', 'A');
const CURRENT = option('current', 'C');
const FIT = option('fit', 'F');
const TYPED = option('typed', 'T');
const NORTH = option('north', 'N');
const LINE = option('line', 'L');
const ANGLE = option('angle', 'A');
const LOCK = option('lock', 'L');
const UNLOCK = option('unlock', 'U');
const ON = option('on', 'N');
const OFF = option('off', 'F');
const FREEZE = option('freeze', 'F');
const THAW = option('thaw', 'T');
const SHAPE = option('shape', 'S');
const POLYGON = option('polygon', 'P');
const DELETE = option('delete', 'D');
const CLOSE = option('close', 'C');

// ---- Sheets (forms) ----

/** A sheet command that is one form and one op. The form's `data` says what it needs of the page (sizes, scales, the sheet's name). */
function sheetForm<A>(dialog: string, data: unknown, build: (answer: A) => SheetOp | null) {
  return async (io: CommandIo): Promise<void> => {
    const answer = await io.dialog<A>({ prompt: dialog, dialog, data });
    if (answer === null) return;
    const op = build(answer);
    if (op !== null) io.modify(dialog, [], { kind: 'sheet', op });
  };
}

/** NEWSHEET: a sheet's name, paper (an A size, or an A size's short side with any length, D10), margins and plot setup. */
const sheetNew = sheetForm<{ name: string; setup: PageSetup }>('sheetNew', { sizes: PAPER_SIZES, template: pageSetup() }, ({ name, setup }) => ({ op: 'new', name, setup }));
/** A new sheet from a template (D24) of the library or of a drawing, at a scale of the list or typed. */
const sheetFromTemplate = sheetForm<{ template: SheetTemplate; name: string; scale: number | null }>('sheetFromTemplate', { scales: VIEW_SCALES }, ({ template, name, scale }) => ({ op: 'fromTemplate', template, name, scale }));
const sheetRename = sheetForm<{ name: string; to: string }>('sheetRename', null, ({ name, to }) => ({ op: 'rename', name, to }));
const sheetCopy = sheetForm<{ name: string; to: string }>('sheetCopy', null, ({ name, to }) => ({ op: 'copy', name, to }));
const sheetMove = sheetForm<{ name: string; index: number }>('sheetMove', null, ({ name, index }) => ({ op: 'move', name, index }));
const sheetDelete = sheetForm<{ name: string }>('sheetDelete', null, ({ name }) => ({ op: 'delete', name }));
/** PAGESETUP: paper, plot style table, plot origin and whether line weights scale, of one sheet; the page fills the form with what the sheet has. */
const sheetSetup = sheetForm<{ name: string; changes: Partial<PageSetup> }>('sheetSetup', { sizes: PAPER_SIZES }, ({ name, changes }) => ({ op: 'setup', name, changes }));
/** The sheet kept as a template of the library (D24): its title block's texts are first made fields (`titleBlock`). */
/** The page lists the sheet's texts (`sheetTemplateTexts`, run by the worker) in `data.texts`; the user ticks those that differ per plan. */
const sheetSaveTemplate = sheetForm<{ name: string; templateName: string; ticked: TemplateTick[] }>('sheetSaveTemplate', { texts: [] as TemplateText[] }, ({ name, templateName, ticked }) => ({ op: 'saveTemplate', name, templateName, ticked }));

// ---- Views ----

const viewChange = (io: CommandIo, entities: Parameters<CommandIo['modify']>[1], change: Extract<import('./sheet-ops').ViewOp, { op: 'change' }>['change']): void =>
  io.modify('viewChange', entities, { kind: 'view', op: { op: 'change', change } });

/** What a view shows of the model: a window picked there, the drawing's extents or the current view (both asked of the page), at a scale of the list, typed or the one that fits. */
async function askShows(io: CommandIo): Promise<ViewShows | null> {
  const way = await io.choice({ prompt: 'viewShows', options: [WINDOW, ALL, CURRENT], default: 'window' });
  if (way === null) return null;
  let box: { min: Vec2; max: Vec2 } | null = null;
  let current: { center: Vec2; height: number } | null = null;
  if (way === 'window') {
    const a = await io.point({ prompt: 'viewWindowFirst', indicates: true });
    if (!isPoint(a)) return null;
    const b = await io.point({ prompt: 'viewWindowSecond', indicates: true, from: a });
    if (!isPoint(b)) return null;
    box = { min: [Math.min(a[0], b[0]), Math.min(a[1], b[1])], max: [Math.max(a[0], b[0]), Math.max(a[1], b[1])] };
  } else {
    // The extents and the current view are the page's to know.
    const answer = await io.dialog<{ min: Vec2; max: Vec2 } | { center: Vec2; height: number }>({ prompt: 'viewModelBox', dialog: 'viewModelBox', data: { kind: way } });
    if (answer === null) return null;
    if ('min' in answer) box = answer;
    else current = answer;
  }
  const how = await io.choice({ prompt: 'viewScaleChoice', options: [FIT, TYPED], default: 'fit' });
  if (how === null) return null;
  let scale: number | null = null;
  if (how === 'typed') {
    const n = await io.length({ prompt: 'viewScale', default: 500 });
    if (typeof n !== 'number' || !(n > GEOMETRY_TOLERANCE)) return null;
    scale = n;
  }
  if (current !== null) return { kind: 'current', center: current.center, height: current.height, scale };
  return { kind: way as 'window' | 'all', min: box!.min, max: box!.max, scale };
}

async function askTurn(io: CommandIo): Promise<ViewTurn | null> {
  const how = await io.choice({ prompt: 'viewTurn', options: [NORTH, LINE, ANGLE], default: 'north' });
  if (how === null) return null;
  if (how === 'north') return { kind: 'north' };
  if (how === 'angle') {
    const angle = await io.angle({ prompt: 'viewTurnAngle', from: [0, 0], turn: true, default: 0 });
    return typeof angle === 'number' ? { kind: 'angle', angle } : null;
  }
  const from = await io.point({ prompt: 'viewTurnFirst' });
  if (!isPoint(from)) return null;
  const to = await io.point({ prompt: 'viewTurnSecond', from });
  return isPoint(to) ? { kind: 'line', from, to } : null;
}

/** MVIEW (MV): a view by two corners on the sheet, or [Sheet] over the whole sheet inside its margins; then what it shows, its scale and its turn. */
async function viewAdd(io: CommandIo): Promise<void> {
  const first = await io.point({ prompt: 'viewFirst', options: [WHOLE] });
  let place: import('./view-plans').ViewPlace;
  if (isOption(first, 'sheet')) place = { kind: 'sheet' };
  else if (isPoint(first)) {
    const second = await io.point({ prompt: 'viewSecond', from: first });
    if (!isPoint(second)) return;
    place = { kind: 'corners', a: first, b: second };
  } else return;
  const shows = await askShows(io);
  if (shows === null) return;
  const turn = await askTurn(io);
  if (turn === null) return;
  io.modify('viewAdd', [], { kind: 'view', op: { op: 'add', sheet: null, place, shows, turn } });
}

/** VPSCALE: the views' scale, 1:n, typed (the page offers `VIEW_SCALES`). A locked view refuses it. */
async function viewScale(io: CommandIo): Promise<void> {
  const views = await io.select({ prompt: 'selectViews' });
  if (views.length === 0) return;
  const n = await io.length({ prompt: 'viewScale', default: 500 });
  if (typeof n !== 'number' || !(n > GEOMETRY_TOLERANCE)) return;
  viewChange(io, views, { kind: 'scale', scale: n });
}

/** The views turned: north up, along a picked line, or by an angle (D10). */
async function viewTurn(io: CommandIo): Promise<void> {
  const views = await io.select({ prompt: 'selectViews' });
  if (views.length === 0) return;
  const turn = await askTurn(io);
  if (turn !== null) viewChange(io, views, { kind: 'turn', turn });
}

/** VPLOCK: the views locked or unlocked (a locked view keeps its scale and its part of the model). */
async function viewLock(io: CommandIo): Promise<void> {
  const views = await io.select({ prompt: 'selectViews' });
  if (views.length === 0) return;
  const choice = await io.choice({ prompt: 'viewLock', options: [LOCK, UNLOCK], default: 'lock' });
  if (choice !== null) viewChange(io, views, { kind: 'lock', locked: choice === 'lock' });
}

/** The views switched on or off. */
async function viewOnOff(io: CommandIo): Promise<void> {
  const views = await io.select({ prompt: 'selectViews' });
  if (views.length === 0) return;
  const choice = await io.choice({ prompt: 'viewOnOff', options: [ON, OFF], default: 'on' });
  if (choice !== null) viewChange(io, views, { kind: 'on', on: choice === 'on' });
}

/** VPLAYER: layers frozen or thawed in these views only, named with commas between them. */
async function viewFreeze(io: CommandIo): Promise<void> {
  const views = await io.select({ prompt: 'selectViews' });
  if (views.length === 0) return;
  const text = await io.text({ prompt: 'viewLayers' });
  const layers = text.split(',').map((name) => name.trim()).filter((name) => name !== '');
  if (layers.length === 0) return;
  const choice = await io.choice({ prompt: 'viewFreeze', options: [FREEZE, THAW], default: 'freeze' });
  if (choice !== null) viewChange(io, views, { kind: 'freeze', layers, frozen: choice === 'freeze' });
}

/** VPCLIP: a view's boundary made from a closed shape of the sheet, or picked as a polygon, or taken away (D9). */
async function viewClip(io: CommandIo): Promise<void> {
  const [view] = await io.select({ prompt: 'selectView', single: true });
  if (view === undefined) return;
  const how = await io.choice({ prompt: 'viewClip', options: [SHAPE, POLYGON, DELETE], default: 'shape' });
  if (how === null) return;
  if (how === 'delete') return viewChange(io, [view], { kind: 'boundary', boundary: null });
  if (how === 'shape') {
    const [shape] = await io.select({ prompt: 'selectBoundaryShape', single: true });
    if (shape !== undefined) viewChange(io, [view], { kind: 'boundary', boundary: { handle: shape.handle } });
    return;
  }
  const points: Vec2[] = [];
  for (;;) {
    const at = await io.point({ prompt: 'viewClipPoint', indicates: true, from: points[points.length - 1], options: points.length >= 3 ? [CLOSE] : [], enter: points.length >= 3 });
    if (isPoint(at)) points.push(at);
    else if (isOption(at, 'close') || at === null) break;
    else return;
  }
  if (points.length >= 3) viewChange(io, [view], { kind: 'boundary', boundary: { points } });
}

/** The correction factor of the views (D22): 1 leaves texts and line weights as the file says; 2 draws them at half the size. */
async function viewCorrection(io: CommandIo): Promise<void> {
  const views = await io.select({ prompt: 'selectViews' });
  if (views.length === 0) return;
  const factor = await io.length({ prompt: 'viewCorrection', default: 1 });
  if (typeof factor !== 'number') return;
  viewChange(io, views, { kind: 'correction', factor: Math.abs(factor - 1) < 1e-9 ? null : factor });
}

/** What a view shows: a new window picked in the model, the extents or the current view. */
async function viewShow(io: CommandIo): Promise<void> {
  const views = await io.select({ prompt: 'selectViews' });
  if (views.length === 0) return;
  const shows = await askShows(io);
  if (shows !== null) viewChange(io, views, { kind: 'show', shows });
}

export const SHEET_COMMANDS: readonly ModifyCommand[] = [
  { id: 'sheetNew', group: 'annotate', aliases: ['NEWSHEET'], run: sheetNew },
  { id: 'sheetFromTemplate', group: 'annotate', aliases: [], run: sheetFromTemplate },
  { id: 'sheetRename', group: 'annotate', aliases: [], run: sheetRename },
  { id: 'sheetCopy', group: 'annotate', aliases: [], run: sheetCopy },
  { id: 'sheetMove', group: 'annotate', aliases: [], run: sheetMove },
  { id: 'sheetDelete', group: 'annotate', aliases: [], run: sheetDelete },
  { id: 'sheetSetup', group: 'annotate', aliases: ['PAGESETUP'], run: sheetSetup },
  { id: 'sheetSaveTemplate', group: 'annotate', aliases: [], run: sheetSaveTemplate },
  { id: 'viewAdd', group: 'annotate', aliases: ['MV', 'MVIEW'], run: viewAdd },
  { id: 'viewScale', group: 'annotate', aliases: ['VPSCALE'], run: viewScale },
  { id: 'viewTurn', group: 'annotate', aliases: [], run: viewTurn },
  { id: 'viewLock', group: 'annotate', aliases: ['VPLOCK'], run: viewLock },
  { id: 'viewOnOff', group: 'annotate', aliases: [], run: viewOnOff },
  { id: 'viewFreeze', group: 'annotate', aliases: ['VPLAYER'], run: viewFreeze },
  { id: 'viewClip', group: 'annotate', aliases: ['VPCLIP'], run: viewClip },
  { id: 'viewCorrection', group: 'annotate', aliases: [], run: viewCorrection },
  { id: 'viewShow', group: 'annotate', aliases: [], run: viewShow },
];
