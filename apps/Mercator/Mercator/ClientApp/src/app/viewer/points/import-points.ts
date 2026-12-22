import {
  codeMark,
  isSurveyPoint,
  newEntitiesCommand,
  ownersOf,
  planPointImport,
  pointConflicts,
  replaceCommand,
  setPointMarks,
  setPointQuality,
  setPointSource,
  setSurveyPoint,
  SURVEY_APP,
  surveyPointInsert,
  type Entity,
  type ImportedPoint,
  type IndexedPoint,
  type Insert,
  type NumberedDrawing,
  type PointImportPlan,
} from '@mintplayer/mercator-cad';
import { drawingUnitOf } from '@mintplayer/mercator-core';
import { layerModeOf } from '@mintplayer/mercator-render';
import { inCurrentStyle, movePointTo, type PropertyTables } from '@mintplayer/mercator-snap';
import { appIdAdd } from '../styles/styles-apply';
import { hexOf, type StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import { codeDrawer, codesRecord, codeWork, inOneGo, keptCodes, layerForNew, surveyedPoint, type CodeWork, type SurveyedPoint } from './draw-codes';
import type { ImportPointsViewRequest, ImportPointsViewResponse } from './import-points.protocol';
import type { CodesToDraw, FeatureCodes } from './survey-codes.protocol';
import { withRows } from './survey-reading';
import { surveySetup } from './survey-setup';

// The worker's side of an import of survey points (docs/mercator_surveying_PRD.md D8, D12, D15, D30): the plan for the numbers
// the drawing has already, and the one command that adds and moves the points and draws what their codes ask for, so one undo
// takes the whole import back.

/** Points this close stand at the same place, in metres: one point in two lists, whose last decimals were rounded twice. */
const SAME_PLACE = 0.005;

type Import = Extract<ImportPointsViewRequest, { type: 'importPoints' }>;
type Imported = Extract<ImportPointsViewResponse, { type: 'pointsImported' }>;

export async function checkPoints(host: StylesHost, { seq, owner, points }: Extract<ImportPointsViewRequest, { type: 'checkPoints' }>): Promise<void> {
  await host.view.points.read();
  host.post({ type: 'pointsChecked', seq, conflicts: pointConflicts(points, numbered(host, owner)) });
}

export async function importPoints(host: StylesHost, request: Import): Promise<void> {
  const answer = (done: Partial<Imported>): void =>
    host.post({ type: 'pointsImported', seq: request.seq, refused: null, added: 0, moved: 0, renumbered: [], same: [], skipped: [], drawn: null, box: null, ...done });
  try {
    answer(await placed(host, request));
  } catch (error) {
    answer({ refused: 'failed' });
    throw error;
  }
}

async function placed(host: StylesHost, request: Import): Promise<Partial<Imported>> {
  const started = performance.now();
  const { view } = host;
  const name = 'importPoints';
  await view.points.read();

  const opened = view.builder.entities([]).document;
  const owner = opened.blockRecords.entries().find((record) => hexOf(record.handle) === request.owner);
  if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
  // New shapes go on an Edit layer only, and in the current style (styles PRD D43), as a drawn point does.
  const layer = layerForNew(view, request.current);
  if (layer === undefined) return { refused: 'noEditLayer' };

  const plan = planPointImport(request.points, request.existing, numbered(host, request.owner));
  const told = { added: plan.add.length, moved: plan.move.length, renumbered: plan.renumbered, same: plan.same, skipped: plan.skipped };
  if (plan.add.length === 0 && plan.move.length === 0) return told;

  // The points' handles say in which order they were measured: that of the file, which the lines go by.
  const run = plan.add.some((point) => point.code !== '') ? runOf(view, request.owner, plan) : undefined;
  const added = plan.add.map((point) => ({ point, handle: view.seed.take() }));
  const draw = request.draw;
  const work =
    draw === null || run === undefined
      ? null
      : codeWork(view, request.owner, { ...draw, codes: codesOfRun(view, draw, run) }, [...standing(view, request.owner, run, plan), ...added.map(({ point, handle }): SurveyedPoint => ({ handle: hexOf(handle), x: point.x, y: point.y, code: point.code, height: point.height, run, stands: null }))], layer, false);

  const command = await inOneGo(host, name, async (add) => {
    const setup = surveySetup(host, name, request.pointLabels);
    add(setup.command);
    const drawer = work === null ? null : codeDrawer(host, name, owner, work, { block: setup.block, layer }, add);
    const isMarked = (point: ImportedPoint): boolean => point.quality !== undefined || point.checked === true || point.doubts !== undefined || point.source !== undefined;
    if (run !== undefined || plan.add.some(isMarked) || plan.move.some(({ to }) => isMarked(to))) {
      // Both file formats drop the data of an application id the drawing doesn't register.
      const registered = appIdAdd(host, name, SURVEY_APP);
      if (registered !== null) {
        host.prepare(registered.command);
        add(registered.command);
      }
    }
    // The document as all of that left it: an entity refers to its tables' own records.
    const { document } = view.builder.entities([]);
    const tables: PropertyTables = { layer: (name) => document.layers.get(name), lineType: (lineType) => document.lineTypes.get(lineType) };
    const finish = (insert: Insert, handle: string, { quality, checked, code, doubts, source }: ImportedPoint): void => {
      setPointQuality(insert, quality ?? null);
      // A point that a job moves is that job's record from now on (docs/mercator_field_notes_PRD.md D42); a list leaves the link it had.
      if (source !== undefined) setPointSource(insert, source);
      // A point that moves gets the new doubts, and none takes the old ones away.
      setPointMarks(insert, { doubts: doubts ?? null });
      if (checked === true) setPointMarks(insert, { checked: codeMark(code) });
      const own = work?.points.get(handle);
      if (own !== undefined) drawer!.dress(insert, own);
    };

    const entities = added.map(({ point, handle }) => {
      const insert = surveyPointInsert(point, [point.x, point.y], setup.block, setup.style);
      insert.handle = handle;
      insert.owner = owner;
      insert.layer = layer;
      inCurrentStyle([insert], request.current, tables, layer);
      if (run !== undefined) setPointMarks(insert, { run });
      finish(insert, hexOf(handle), point);
      return insert;
    });
    if (entities.length > 0) {
      const created = newEntitiesCommand(name, entities);
      host.placeNew(request.owner, document, entities, created.operations);
      add(created);
    }

    const targets = new Map(plan.move.map(({ point, to }) => [point.handle, to]));
    if (targets.size > 0) {
      const found = await host.readShapes(
        plan.move.map(({ point: { handle, cell } }) => ({ handle, cell: cell === null ? null : (view.cellNumbers.get(cell) ?? null) })),
        true,
      );
      const changed = found.map(({ records }) => {
        const entity = view.builder.detached(records)[0] as Entity;
        const to = targets.get(records[0][0])!;
        if (isSurveyPoint(entity)) {
          movePointTo(entity, [to.x, to.y]);
          // A list without codes says nothing of the code the point has.
          setSurveyPoint(entity, { height: to.height, ...(to.code === '' ? {} : { code: to.code }) }, setup.style);
          finish(entity, records[0][0], to);
        }
        return { records, entity };
      });
      add(replaceCommand(name, changed));
    }
    if (work !== null) {
      add(await drawer!.draw((handle) => targets.has(handle)));
      add(codesRecord(view, name, [work]));
    }
  });

  const whole = host.recorded(await host.associated(request.owner, command));
  await host.applyEdit(whole.operations, ownersOf(whole), started);
  return { ...told, drawn: work?.done ?? null, box: boxOf([...plan.add, ...plan.move.map(({ to }) => to)]) };
}

/**
 * The number of the survey that the points belong to. A list that grew in the field goes on with its own, so a line that was
 * open goes on too. Most of that survey then comes by again; a few fixed points that two surveys share make them no one survey.
 */
function runOf({ points: { index } }: Opened, owner: string, plan: PointImportPlan): number {
  const held = index.all();
  const again = new Map<number, number>();
  for (const { run } of [...plan.move.map(({ point }) => point), ...plan.same.flatMap((number) => index.byNumber(number).filter((point) => point.owner === owner))]) {
    if (run !== undefined) again.set(run, (again.get(run) ?? 0) + 1);
  }
  const [most] = [...again].sort((a, b) => b[1] - a[1]);
  if (most !== undefined && most[1] * 2 >= held.filter((point) => point.run === most[0]).length) return most[0];
  return held.reduce((last, point) => Math.max(last, point.run ?? 0), 0) + 1;
}

/**
 * The codes the survey is drawn with. One that goes on keeps the rows its lines were drawn with: those of the same library stay
 * as they were (D16), and those that another library lacks would take their lines with them.
 */
function codesOfRun(view: Opened, { codes }: CodesToDraw, run: number): FeatureCodes {
  const before = keptCodes(view).find(({ runs }) => runs.includes(run));
  if (before === undefined) return { ...codes, runs: [run] };
  return { ...codes, runs: [run], rows: before.library === codes.library ? withRows(before.rows, codes.rows) : withRows(codes.rows, before.rows) };
}

/** The points of this survey that are in the drawing, as the import leaves them. */
function standing({ points: { index } }: Opened, owner: string, run: number, { move }: PointImportPlan): SurveyedPoint[] {
  const moved = new Map(move.map(({ point, to }) => [point.handle, to]));
  return index.all().filter((point) => point.owner === owner && point.run === run).map((point: IndexedPoint) => {
    const to = moved.get(point.handle);
    return surveyedPoint(to === undefined ? point : { ...point, x: to.x, y: to.y, height: to.height, code: to.code === '' ? point.code : to.code });
  });
}

function numbered({ view }: StylesHost, owner: string): NumberedDrawing {
  const { index } = view.points;
  const layers = view.builder.entities([]).document.layers.entries();
  const editable = new Set(layers.filter((layer) => layerModeOf(layer) === 'edit').map((layer) => layer.handle.toString(16).toUpperCase()));
  return {
    held: (number) => index.byNumber(number).filter((point) => point.owner === owner),
    has: (number) => index.has(number),
    next: (taken) => index.next(taken),
    editable: (point) => editable.has(point.layer),
    tolerance: SAME_PLACE / drawingUnitOf(view.styles.insUnits).metresPerUnit,
  };
}

function boxOf(points: readonly ImportedPoint[]): [number, number, number, number] {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return [minX, minY, maxX, maxY];
}
