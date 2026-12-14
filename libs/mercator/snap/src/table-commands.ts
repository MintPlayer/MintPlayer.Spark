import type { CoordinateRow, LegendItem, NorthForm } from '@mintplayer/mercator-annotate';
import { isPoint, type CommandIo, type CommandOption } from './command-session';
import type { LabelOp, TableOp } from './dimension-ops';
import { defaultLabelForm, labelOptionsOf, type LabelDialogData, type LabelFormOptions } from './label-plans';
import type { ModifyCommand } from './modify-commands';
import { coordinatesCsv, rowsOfBoundary, type CoordinateDialogAnswer } from './table-plans';
import { paperToDrawing } from './drawing-units';

// The commands of labels, tables, legends, north arrows and scale bars (annotation PRD D7, D8, milestones M4, M11, M6). Each
// asks as AutoCAD's do and hands the worker one op (`dimension-ops.ts`); what the page chooses is a form (`io.dialog`).

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const YES = option('yes', 'Y');
const NO = option('no', 'N');

const labelRun = (io: CommandIo, name: string, op: LabelOp, entities: Awaited<ReturnType<CommandIo['select']>> = []): void =>
  io.modify(name, entities, { kind: 'annotate', annotate: { kind: 'label', op } });
const tableRun = (io: CommandIo, name: string, op: TableOp, entities: Awaited<ReturnType<CommandIo['select']>> = []): void =>
  io.modify(name, entities, { kind: 'annotate', annotate: { kind: 'table', op } });

/**
 * LABELS: a line or a parcel picked (or several), then a form: lengths, corner names, outside or inside, decimals, height in mm on
 * paper. The labels are made at the drawing's scale. They have keys, so they can be made again when the line changes (`labelsRefresh`).
 */
async function labelBoundary(io: CommandIo): Promise<void> {
  const host = io.annotation?.() ?? null;
  const scale = io.drawingScale?.() ?? null;
  if (host === null || scale === null) return io.say('annotationUnavailable');
  const entities = await io.select({ prompt: 'selectBoundaries' });
  const lines = entities.flatMap((e) => host.boundary?.(e) ?? []);
  if (lines.length === 0) return io.say('labelsNoBoundary');
  const data: LabelDialogData = { lines: lines.length, scale, defaults: defaultLabelForm };
  const form = await io.dialog<LabelFormOptions>({ prompt: 'boundaryLabels', dialog: 'boundaryLabels', data });
  if (form === null) return;
  const options = labelOptionsOf(form, scale, host.unitsPerMetre?.() ?? 1);
  for (const line of lines) labelRun(io, 'boundaryLabels', { op: 'make', line, options });
}

/** LABELSREFRESH: the labels of the selected lines are made again; the ones moved by hand stay where they are. */
async function labelsRefresh(io: CommandIo): Promise<void> {
  const host = io.annotation?.() ?? null;
  const scale = io.drawingScale?.() ?? null;
  if (host === null || scale === null) return io.say('annotationUnavailable');
  const entities = await io.select({ prompt: 'selectBoundaries' });
  const lines = entities.flatMap((e) => host.boundary?.(e) ?? []);
  if (lines.length === 0) return io.say('labelsNoBoundary');
  // Each line keeps the options its labels were made with (`labelOptions`); the default form is only for a line that kept none.
  const fallback = labelOptionsOf(defaultLabelForm, scale, host.unitsPerMetre?.() ?? 1);
  const kept = entities.flatMap((e) => {
    const line = host.boundary?.(e) ?? null;
    return line === null ? [] : [{ line, options: host.labelOptions?.(e) ?? fallback }];
  });
  labelRun(io, 'labelsRefresh', { op: 'refresh', lines: kept });
}

/** The rows of the points or the boundary picked, and where they come from. */
async function coordinateRows(io: CommandIo): Promise<{ rows: readonly CoordinateRow[]; source: Extract<TableOp, { op: 'coordinates' }>['source'] } | null> {
  const host = io.annotation?.() ?? null;
  if (host === null) {
    io.say('annotationUnavailable');
    return null;
  }
  const entities = await io.select({ prompt: 'selectPointsOrBoundary' });
  if (entities.length === 0) return null;
  const line = entities.length === 1 ? (host.boundary?.(entities[0]) ?? null) : null;
  if (line !== null) return { rows: rowsOfBoundary(line), source: { kind: 'boundary', handle: entities[0].handle } };
  const rows = host.points?.(entities) ?? [];
  if (rows.length === 0) {
    io.say('coordinatesNoPoints');
    return null;
  }
  return { rows, source: { kind: 'points', handles: entities.map((e) => e.handle) } };
}

/** COORDTABLE: the table of coordinates from picked points or a boundary, then its form, then its corner. It follows the drawing (D8). */
async function coordinateTable(io: CommandIo): Promise<void> {
  const scale = io.drawingScale?.() ?? null;
  if (scale === null) return io.say('annotationUnavailable');
  const got = await coordinateRows(io);
  if (got === null) return;
  const answer = await io.dialog<CoordinateDialogAnswer>({
    prompt: 'coordinateTable',
    dialog: 'coordinateTable',
    data: { rows: got.rows, columns: ['name', 'x', 'y', 'z', 'code'], scale },
  });
  if (answer === null) return;
  const at = await io.point({ prompt: 'tableCorner' });
  if (!isPoint(at)) return;
  const textHeight = paperToDrawing(answer.textHeightMm, scale, io.annotation?.()?.unitsPerMetre?.() ?? 1);
  tableRun(io, 'coordinateTable', {
    op: 'coordinates',
    rows: got.rows,
    source: got.source,
    options: {
      columns: answer.columns,
      decimals: answer.decimals,
      decimalSeparator: answer.decimalSeparator,
      order: answer.order,
      title: answer.title,
      headers: answer.headers,
      origin: [at[0], at[1], 0],
      minRowHeight: textHeight * 2,
      id: `coordinates-${got.source.kind === 'boundary' ? got.source.handle : got.source.handles.join('-')}`,
    },
  });
}

/** COORDCSV: the same rows as a CSV text, which the page saves as a file (the plan goes in with a text file of coordinates). */
async function coordinatesToCsv(io: CommandIo): Promise<void> {
  const got = await coordinateRows(io);
  if (got === null) return;
  const answer = await io.dialog<CoordinateDialogAnswer>({ prompt: 'coordinateTable', dialog: 'coordinateTable', data: { rows: got.rows, columns: ['name', 'x', 'y', 'z', 'code'], scale: null, csv: true } });
  if (answer === null) return;
  const csv = coordinatesCsv(got.rows, { columns: answer.columns, decimals: answer.decimals, decimalSeparator: answer.decimalSeparator, order: answer.order });
  await io.dialog<null>({ prompt: 'coordinatesCsv', dialog: 'coordinatesCsv', data: { csv, rows: got.rows.length } });
}

/** LEGEND: the items the drawing uses, ticked in a form, then the corner. It is made again when what the drawing uses changes. */
async function legend(io: CommandIo): Promise<void> {
  const host = io.annotation?.() ?? null;
  const scale = io.drawingScale?.() ?? null;
  if (host === null || scale === null) return io.say('annotationUnavailable');
  const items = host.legendItems?.() ?? [];
  if (items.length === 0) return io.say('legendNothingUsed');
  const chosen = await io.dialog<{ readonly items: readonly LegendItem[]; readonly title: string; readonly textHeightMm: number }>({
    prompt: 'legend',
    dialog: 'legend',
    data: { items, scale, unitsPerMetre: host.unitsPerMetre?.() ?? 1 },
  });
  if (chosen === null || chosen.items.length === 0) return;
  const at = await io.point({ prompt: 'tableCorner' });
  if (!isPoint(at)) return;
  tableRun(io, 'legend', { op: 'legend', items: chosen.items, at, id: 'legend', textHeightMm: chosen.textHeightMm, title: chosen.title });
}

/** Where a north arrow or a scale bar follows: a view, asked only where the drawing has one. */
async function followsView(io: CommandIo): Promise<string | null> {
  const host = io.annotation?.() ?? null;
  const view = host?.view?.(null) ?? null;
  if (view === null) return null;
  const follow = await io.choice({ prompt: 'followView', options: [YES, NO], default: 'yes' });
  return follow === 'yes' ? 'current' : null;
}

/** NORTHARROW: the form (arrow, half, compass, circle), the place; it takes the view's turn and follows it when asked. */
async function northArrow(io: CommandIo): Promise<void> {
  const host = io.annotation?.() ?? null;
  const scale = io.drawingScale?.() ?? null;
  if (host === null || scale === null) return io.say('annotationUnavailable');
  const form = await io.choice({
    prompt: 'northForm',
    options: [option('arrow', 'A'), option('half', 'H'), option('compass', 'C'), option('circle', 'O')],
    default: 'arrow',
  });
  if (form === null) return;
  const follow = await followsView(io);
  const view = follow === null ? null : (host.view?.(null) ?? null);
  const at = await io.point({ prompt: 'northPlace' });
  if (!isPoint(at)) return;
  tableRun(io, 'northArrow', {
    op: 'north',
    options: { at: [at[0], at[1], 0], sizeMm: 20, scale: view?.scale ?? scale, unitsPerMetre: host.unitsPerMetre?.() ?? 1, rotation: view?.north ?? 0, form: form as NorthForm, letter: 'N' },
    followView: follow,
  });
}

/** SCALEBAR: the place, and the length on paper; the bar takes the nearest round length and follows its view's scale when asked. */
async function scaleBar(io: CommandIo): Promise<void> {
  const host = io.annotation?.() ?? null;
  const scale = io.drawingScale?.() ?? null;
  if (host === null || scale === null) return io.say('annotationUnavailable');
  const follow = await followsView(io);
  const view = follow === null ? null : (host.view?.(null) ?? null);
  const at = await io.point({ prompt: 'scaleBarPlace' });
  if (!isPoint(at)) return;
  const paper = await io.length({ prompt: 'scaleBarPaperLength', default: 50 });
  tableRun(io, 'scaleBar', {
    op: 'scaleBar',
    options: { at: [at[0], at[1], 0], scale: view?.scale ?? scale, unitsPerMetre: host.unitsPerMetre?.() ?? 1, paperLengthMm: typeof paper === 'number' ? paper : 50, divisions: 4 },
    followView: follow,
  });
}

/** TABLESREFRESH: the tables, legends, north arrows and scale bars that no longer match their source are made again where they stand. */
async function tablesRefresh(io: CommandIo): Promise<void> {
  tableRun(io, 'tablesRefresh', { op: 'refresh', ids: [] });
}

/** PLOTCHECK: the check of a boundary plan (D12). The worker reads the plan into `checkBoundaryPlan`'s data; the form lists the findings and never stops the plot. */
async function plotCheck(io: CommandIo): Promise<void> {
  await io.dialog<null>({ prompt: 'plotCheck', dialog: 'plotCheck', data: {} });
}

export const TABLE_COMMANDS: readonly ModifyCommand[] = [
  { id: 'boundaryLabels', group: 'annotate', aliases: ['LABELS', 'LBL'], run: labelBoundary },
  { id: 'labelsRefresh', group: 'annotate', aliases: ['LABELSREFRESH'], run: labelsRefresh },
  { id: 'coordinateTable', group: 'annotate', aliases: ['COORDTABLE', 'CTAB'], run: coordinateTable },
  { id: 'coordinatesCsv', group: 'annotate', aliases: ['COORDCSV'], run: coordinatesToCsv },
  { id: 'legend', group: 'annotate', aliases: ['LEGEND'], run: legend },
  { id: 'northArrow', group: 'annotate', aliases: ['NORTHARROW', 'NA'], run: northArrow },
  { id: 'scaleBar', group: 'annotate', aliases: ['SCALEBAR', 'SB'], run: scaleBar },
  { id: 'plotCheck', group: 'annotate', aliases: ['PLOTCHECK'], run: plotCheck },
  { id: 'tablesRefresh', group: 'annotate', aliases: ['TABLESREFRESH'], run: tablesRefresh },
];
