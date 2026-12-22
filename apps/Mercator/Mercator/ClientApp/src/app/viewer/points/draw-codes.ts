import {
  codeMark,
  currentLayer,
  draftEntity,
  eraseCommand,
  isIndexedLine,
  isSolidLine,
  isSurveyPoint,
  LINK_RECORD,
  lineForm,
  lineMarkOf,
  LwPolyline,
  MOST_LINKED_VERTICES,
  newEntitiesCommand,
  numberParts,
  ownersOf,
  planLines,
  Polyline3D,
  polyline3D,
  replaceCommand,
  setLineMark,
  setPointMarks,
  setSurveyPoint,
  SURVEY_APP,
  surveyCodesCommand,
  surveyCodesOf,
  withSurveyCodes,
  XYZ,
  type BlockRecord,
  type Command,
  type DrawnPoint,
  type Entity,
  type IndexedLine,
  type IndexedPoint,
  type Insert,
  type Layer,
  type LineToDraw,
} from '@mintplayer/mercator-cad';
import { drawingUnitOf } from '@mintplayer/mercator-core';
import { codedSurvey, CodeReader } from '@mintplayer/mercator-survey';
import { DrawContext, layerModeOf } from '@mintplayer/mercator-render';
import { inCurrentStyle, like, setLinks, type PropertyChange, type PropertyTables, type SelectedEntity } from '@mintplayer/mercator-snap';
import type { CodeFeatureRow } from '../../codes/code-rows';
import { editLayerFor } from '../layer-mode-edit';
import { appIdAdd, applyStyleUses } from '../styles/styles-apply';
import { emptyCommand, HEAD_PLACE, hexOf, joined, rootCommand, rootRecords, type StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import { modelPrintScaleOf } from '../styles/print-scale';
import { codeDresser, CodeLayers, codeLayers, usesOfRows, type CodeDresser, type PlainPoint } from './code-dress';
import type { CodesDrawn, CodesToDraw, FeatureCodes, LineOutline, SurveyCodesViewRequest } from './survey-codes.protocol';
import { surveySetup } from './survey-setup';

// Drawing lines and symbols from the codes of survey points, in the worker (docs/mercator_surveying_PRD.md D15 to D18). An
// import and "Redraw lines from codes" do the same: `codeWork` finds what the codes ask for beside what is drawn, and
// `carryOut` does it, so a preview shows just what will be done.

/** Closer than this is the same place, in metres. */
const SAME_PLACE = 0.0005;

type Redraw = Extract<SurveyCodesViewRequest, { type: 'planCodes' | 'drawCodes' }>;
type Line = LineToDraw<CodeFeatureRow>;

/** A point of the drawing, or one that an import is adding. */
export interface SurveyedPoint extends DrawnPoint {
  /** Null for one that is being added. */
  readonly stands: Pick<IndexedPoint, 'cell' | 'layer'> | null;
}

export const surveyedPoint = (point: IndexedPoint): SurveyedPoint => ({ ...point, stands: point });

interface PointWork {
  readonly point: SurveyedPoint;
  /** Null for a point without a symbol of its own. */
  readonly row: CodeFeatureRow | null;
  /** Whether it has to look otherwise than it does. */
  readonly dress: boolean;
  /** The code it is drawn with from now on; null for one the codes say nothing of. */
  readonly drawn: string | null;
}

/** What the codes of a survey, or of several, ask for. The drawing is as it was. */
export interface CodeWork {
  readonly draw: CodesToDraw;
  readonly add: readonly Line[];
  /** `restyle` is for a line whose code looks otherwise in the library now, `reshape` for one that runs otherwise. */
  readonly change: readonly { readonly line: IndexedLine; readonly to: Line; readonly restyle: boolean; readonly reshape: boolean }[];
  readonly remove: readonly IndexedLine[];
  /** The points that change, by their handles. */
  readonly points: ReadonlyMap<string, PointWork>;
  /** The codes of the survey, as the drawing keeps them. */
  readonly codes: FeatureCodes;
  readonly done: CodesDrawn;
  readonly byHand: readonly IndexedLine[];
}

/** The codes the drawing keeps. Mercator wrote them, so a row has what a library's row has. */
export const keptCodes = (view: Opened): FeatureCodes[] => surveyCodesOf(rootRecords(view), view.rootHandle) as FeatureCodes[];

const selected = (view: Opened, { handle, cell }: { readonly handle: string; readonly cell: string | null }): SelectedEntity => ({ handle, cell: cell === null ? null : (view.cellNumbers.get(cell) ?? null) });

const editLayers = (view: Opened): ReadonlyMap<string, boolean> =>
  new Map(
    view.builder
      .entities([])
      .document.layers.entries()
      .map((layer) => [hexOf(layer.handle), layerModeOf(layer) === 'edit']),
  );

const lineStyleOf = ({ layer, color, lineWeight, lineStyle }: CodeFeatureRow): string => JSON.stringify([layer, color, lineWeight, lineStyle]);
const pointStyleOf = (row: CodeFeatureRow | null): string => (row === null ? '' : JSON.stringify([row.layer, row.color, row.symbol, row.symbolSize]));

/**
 * What the codes of `points`, in the order of measurement, ask for in the sketch `owner`. `current` is the layer of what has
 * none of its own, and undefined when no layer can be edited.
 */
export function codeWork(view: Opened, owner: string, draw: CodesToDraw, points: readonly SurveyedPoint[], current: Layer | null | undefined, all: boolean): CodeWork {
  const reader = new CodeReader(draw.codes);
  const kept = keptCodes(view);
  const before = new Map(kept.flatMap((codes) => {
    const own = new CodeReader(codes);
    return codes.runs.map((run) => [run, own] as const);
  }));
  const rowsBefore = draw.codes.runs.flatMap((run) => before.get(run) ?? []);
  const lineRowBefore = (code: string): CodeFeatureRow | null => rowsBefore.map((own) => own.read(code).row).find((row) => row !== null && row.kind !== 'Point') ?? null;

  const perMetre = 1 / drawingUnitOf(view.styles.insUnits).metresPerUnit;
  const plan = planLines(
    points,
    codedSurvey(points, reader).lines,
    view.points.index.lines.all().filter((line) => line.owner === owner),
    { perMetre, tolerance: SAME_PLACE * perMetre, drewLines: (row) => lineRowBefore(row.code) !== null, all },
  );

  // What lies on a layer that can't be edited stays as it is, and its points as they were: a later redraw finds them again.
  const layers = new CodeLayers(view, current);
  const editable = editLayers(view);
  const locked = new Set<string>();
  const held = new Set<string>();
  const isLocked = (name: string | null): boolean => {
    if (name !== null) locked.add(name);
    return name !== null;
  };
  const isFixed = (layer: string): boolean => isLocked(editable.get(layer) === true ? null : String(view.layerRecords.get(layer)?.['name'] ?? ''));
  const holdPoints = ({ points: own }: Line): void => own.forEach((handle) => held.add(handle));

  const add = plan.add.filter((line) => {
    if (!isLocked(layers.lockedOf(line.row))) return true;
    holdPoints(line);
    return false;
  });
  const isRestyled = ({ line, to }: { line: IndexedLine; to: Line }): boolean => {
    const row = lineRowBefore(line.code);
    return row !== null && lineStyleOf(row) !== lineStyleOf(to.row) && layers.lockedOf(to.row) === null;
  };
  const change = [...plan.change.map((pair) => ({ ...pair, restyle: isRestyled(pair), reshape: true })), ...plan.same.filter(isRestyled).map((pair) => ({ ...pair, restyle: true, reshape: false }))].filter(({ line, to }) => {
    if (!isFixed(line.layer)) return true;
    holdPoints(to);
    return false;
  });
  const remove = plan.remove.filter((line) => !isFixed(line.layer));

  const work = new Map<string, PointWork>();
  const used = new Set<CodeFeatureRow>();
  let dressed = 0;
  for (const point of points) {
    const { row } = reader.read(point.code);
    if (row !== null) used.add(row);
    const own = row?.kind === 'Point' ? row : null;
    const was = point.drawn === undefined ? null : (before.get(point.run ?? null)?.read(point.drawn).row ?? null);
    const dress = pointStyleOf(own) !== pointStyleOf(was?.kind === 'Point' ? was : null) || (all && own !== null);
    const now = row === null ? null : codeMark(point.code);
    const drawn = held.has(point.handle) ? (point.drawn ?? null) : now;
    if (!dress && drawn === (point.drawn ?? null)) continue;
    if (point.stands !== null && isFixed(point.stands.layer)) continue;
    if (dress && own !== null) isLocked(layers.lockedOf(own));
    if (dress && point.stands !== null) dressed++;
    work.set(point.handle, { point, row: own, dress, drawn });
  }

  return {
    draw,
    add,
    change,
    remove,
    points: work,
    codes: { ...draw.codes, rows: draw.codes.rows.filter((row) => used.has(row)) },
    byHand: plan.byHand,
    done: {
      added: add.length,
      changed: change.length,
      removed: remove.length,
      same: plan.same.length - change.filter(({ reshape }) => !reshape).length,
      points: dressed,
      byHand: plan.byHand.map((line) => selected(view, line)),
      erased: plan.erased.length,
      locked: [...locked],
    },
  };
}

/** The rows of what is drawn or dressed anew. */
const rowsOf = (work: CodeWork): Set<CodeFeatureRow> =>
  new Set([...work.add.map((line) => line.row), ...work.change.filter((change) => change.restyle).map((change) => change.to.row), ...[...work.points.values()].flatMap(({ dress, row }) => (dress && row !== null ? [row] : []))]);

/** What draws a survey: made by `codeDrawer`, when all it needs of the drawing is there. */
export interface CodeDrawer {
  /** Gives a point what its code asks for, in place: one that is being added, or a copy of one that stands. */
  readonly dress: (insert: Insert, work: PointWork) => void;
  /** Draws the lines, and dresses the points that `isDone` doesn't name. */
  readonly draw: (isDone: (handle: string) => boolean) => Promise<Command>;
}

/**
 * Gives the drawing the layers, symbols, line styles and application ids the work needs, and tells each piece of the command
 * to `add` at once, so a failure can take them back. They are in the document when this returns.
 */
export function codeDrawer(host: StylesHost, name: string, owner: BlockRecord, work: CodeWork, plain: PlainPoint, add: (command: Command) => void): CodeDrawer {
  const { view } = host;
  const prepared = (command: Command | undefined): void => {
    if (command === undefined || command.operations.length === 0) return;
    host.prepare(command);
    add(command);
  };
  const rows = rowsOf(work);
  const uses = usesOfRows(work.draw.uses, rows);
  const styles = uses.builtIn.length + uses.library.length === 0 ? null : applyStyleUses(host, name, uses, modelPrintScaleOf(view));
  prepared(styles?.command);
  add(codeLayers(host, name, rows));
  if (work.points.size > 0 || work.add.length > 0 || work.change.length > 0) prepared(appIdAdd(host, name, SURVEY_APP)?.command);
  if (work.add.length > 0 || work.change.length > 0) prepared(appIdAdd(host, name, LINK_RECORD)?.command);

  const dresser = codeDresser(host, styles?.names ?? new Map(), plain);
  const dress: CodeDrawer['dress'] = (insert, { point, row, dress: anew, drawn }) => {
    if (anew) dresser.point(insert, row);
    setPointMarks(insert, { run: point.run, drawn });
  };
  return {
    dress,
    draw: async (isDone) => {
      let command = lines(host, name, owner, work, dresser);
      const changed = await changedLines(host, work, dresser);
      if (changed.length > 0) command = joined(command, replaceCommand(name, changed));
      if (work.remove.length > 0) {
        const gone = await host.readShapes(work.remove.map((line) => selected(view, line)), true);
        command = joined(command, eraseCommand(name, gone.map(({ records }) => records)));
      }
      const others = [...work.points.values()].filter(({ point }) => point.stands !== null && !isDone(point.handle));
      if (others.length > 0) {
        const found = await host.readShapes(others.map(({ point }) => selected(view, { handle: point.handle, cell: point.stands!.cell })), true);
        command = joined(command, replaceCommand(name, found.map(({ records }) => {
          const entity = view.builder.detached(records)[0] as Entity;
          const own = work.points.get(records[0][0]);
          if (own !== undefined && isSurveyPoint(entity)) dress(entity, own);
          return { records, entity };
        })));
      }
      return command;
    },
  };
}

/** The lines that come, each after the line it lies beside: that one's handle is in its mark. */
function lines(host: StylesHost, name: string, owner: BlockRecord, { add }: CodeWork, dresser: CodeDresser): Command {
  if (add.length === 0) return emptyCommand(name);
  const { view } = host;
  const handles = new Map<Line, string>();
  const entities = add.map((line) => {
    const entity = lineEntity(line);
    entity.handle = view.seed.take();
    entity.owner = owner;
    handles.set(line, hexOf(entity.handle));
    dresser.line(entity, line.row);
    numberParts(entity, view.seed);
    mark(entity, line, handles);
    return entity;
  });
  const command = newEntitiesCommand(name, entities);
  host.placeNew(hexOf(owner.handle), view.builder.entities([]).document, entities, command.operations);
  return command;
}

async function changedLines(host: StylesHost, { change }: CodeWork, dresser: CodeDresser) {
  if (change.length === 0) return [];
  const targets = new Map(change.map((one) => [one.line.handle, one]));
  const found = await host.readShapes(change.map(({ line }) => selected(host.view, line)), true);
  return found.flatMap(({ records }) => {
    const entity = host.view.builder.detached(records)[0] as Entity;
    const target = targets.get(records[0][0]);
    if (target === undefined || !(entity instanceof LwPolyline || entity instanceof Polyline3D)) return [];
    const drawn = lineEntity(target.to);
    let result: LwPolyline | Polyline3D;
    if (entity instanceof LwPolyline && drawn instanceof LwPolyline) {
      entity.vertices = drawn.vertices;
      entity.isClosed = drawn.isClosed;
      entity.elevation = drawn.elevation;
      result = entity;
    } else {
      // A flat line that becomes 3D, a 3D one that becomes flat, or one 3D line for another: the new one stands in the old one's place, with its handle, what other programs keep on it, its links and its mark (D32).
      result = like(drawn, entity);
      result.handle = entity.handle;
      result.extendedData = entity.extendedData === null ? null : [...entity.extendedData];
      result.xDictionary = entity.xDictionary;
      if (result.xDictionary !== null) result.xDictionary.owner = result;
      if (entity instanceof Polyline3D && result instanceof Polyline3D) keepParts(entity, result);
    }
    if (target.restyle) dresser.line(result, target.to.row);
    numberParts(result, host.view.seed);
    mark(result, target.to, new Map());
    return [{ records, entity: result }];
  });
}

/** The corners of a 3D polyline that stand in the place of another one's keep its corners' handles and its end mark's, as far as it has them. */
function keepParts(from: Polyline3D, to: Polyline3D): void {
  to.vertices.forEach((vertex, index) => {
    const old = from.vertices[index];
    if (old === undefined) return;
    vertex.handle = old.handle;
    vertex.layer = old.layer;
  });
  if (from.seqend !== null && to.seqend !== null) {
    to.seqend.handle = from.seqend.handle;
    to.seqend.layer = from.seqend.layer;
  }
}

/** The polyline a line is drawn as (D32): a 3D one when its points are at different heights, else a flat one at their height. */
function lineEntity({ vertices, heights, solid, closed }: Line): LwPolyline | Polyline3D {
  if (solid) {
    return polyline3D(
      vertices.map(([x, y], i) => new XYZ(x, y, heights[i])),
      closed,
    );
  }
  const flat = draftEntity({ kind: 'polyline', vertices, closed }) as LwPolyline;
  flat.elevation = heights[0] ?? 0;
  return flat;
}

/**
 * A coded line whose corners a move of its points left level, as the drawer draws such a line (D32): flat at their height, in the 3D one's
 * place. A switch of a job's corrections gives a line back so (docs/mercator_field_scans_PRD.md S18): a height that made it 3D, switched off,
 * leaves it as it was drawn. Null for any other shape: one that isn't a coded line, one whose corners aren't level, one that is flat already.
 */
export function levelledLine(entity: Entity): LwPolyline | null {
  if (!(entity instanceof Polyline3D) || lineMarkOf(entity) === null) return null;
  const corners = entity.vertices.map(({ location }) => location);
  const vertices = corners.map(({ x, y }) => [x, y, 0] as const);
  const heights = corners.map(({ z }) => z);
  if (isSolidLine(heights, vertices)) return null;
  const flat = draftEntity({ kind: 'polyline', vertices, closed: entity.isClosed() }) as LwPolyline;
  flat.elevation = heights[0] ?? 0;
  const result = like(flat, entity);
  result.handle = entity.handle;
  result.extendedData = entity.extendedData === null ? null : [...entity.extendedData];
  result.xDictionary = entity.xDictionary;
  if (result.xDictionary !== null) result.xDictionary.owner = result;
  return result;
}

/** Links the line to its points, and has it remember its code and its form. */
function mark(entity: LwPolyline | Polyline3D,{ row, vertices, closed, points, beside }: Line, handles: ReadonlyMap<Line, string>): void {
  setLinks(entity, new Map(points.slice(0, MOST_LINKED_VERTICES).map((point, i) => [i, { node: `H${point}`, at: [vertices[i][0], vertices[i][1]] }])));
  const measured = beside === null ? undefined : isIndexedLine(beside.line) ? beside.line.handle : handles.get(beside.line as Line);
  setLineMark(entity, { code: row.code, form: lineForm(vertices, closed, beside !== null), beside: beside === null || measured === undefined ? null : { metres: beside.metres, line: measured } });
}

/**
 * Keeps the codes of these surveys in the drawing (D16), beside those of its others. A drawing without a dictionary of its own,
 * which another program wrote, can't keep them.
 */
export function codesRecord(view: Opened, name: string, works: readonly CodeWork[]): Command {
  const surveys = works.map((work) => work.codes).filter((codes) => codes.rows.length > 0);
  if (surveys.length === 0) return emptyCommand(name);
  const codes = surveys.reduce<FeatureCodes[]>(withSurveyCodes, keptCodes(view));
  return rootCommand(view, name, (records, root, handle) => surveyCodesCommand(name, records, root, handle, codes));
}

/** The layer new shapes go on, as the user's current style has it: null for a drawing without layers, undefined when none can be edited. */
export function layerForNew(view: Opened, current: readonly PropertyChange[]): Layer | null | undefined {
  const { document } = view.builder.entities([]);
  const tables: PropertyTables = { layer: (layer) => document.layers.get(layer), lineType: (lineType) => document.lineTypes.get(lineType) };
  return editLayerFor(inCurrentStyle([], current, tables, currentLayer(document)), new DrawContext(document).layers);
}

async function worksOf({ view }: StylesHost, { owner, draw, current, all }: Redraw): Promise<CodeWork[]> {
  await view.points.read();
  const layer = layerForNew(view, current);
  const points = view.points.index.all().filter((point) => point.owner === owner);
  return draw.map((one) => codeWork(view, owner, one, points.filter((point) => one.codes.runs.includes(point.run ?? null)).map(surveyedPoint), layer, all));
}

const NOTHING: CodesDrawn = { added: 0, changed: 0, removed: 0, same: 0, points: 0, byHand: [], erased: 0, locked: [] };

const allDone = (works: readonly CodeWork[]): CodesDrawn =>
  works.reduce(
    (sum, { done }) => ({
      added: sum.added + done.added,
      changed: sum.changed + done.changed,
      removed: sum.removed + done.removed,
      same: sum.same + done.same,
      points: sum.points + done.points,
      byHand: [...sum.byHand, ...done.byHand],
      erased: sum.erased + done.erased,
      locked: [...new Set([...sum.locked, ...done.locked])],
    }),
    NOTHING,
  );

const outlineOf = ({ vertices, closed }: LineOutline): LineOutline => ({ vertices, closed });

export async function planCodes(host: StylesHost, request: Extract<SurveyCodesViewRequest, { type: 'planCodes' }>): Promise<void> {
  const works = await worksOf(host, request);
  const reshaped = works.flatMap((work) => work.change.filter(({ reshape }) => reshape));
  host.post({
    type: 'codesPlanned',
    seq: request.seq,
    done: allDone(works),
    add: [...works.flatMap((work) => work.add), ...reshaped.map(({ to }) => to)].map(outlineOf),
    remove: [...works.flatMap((work) => work.remove), ...reshaped.map(({ line }) => line)].map(outlineOf),
    byHand: works.flatMap((work) => work.byHand).map(outlineOf),
  });
}

export async function drawCodes(host: StylesHost, request: Extract<SurveyCodesViewRequest, { type: 'drawCodes' }>): Promise<void> {
  try {
    host.post({ type: 'codesDrawn', seq: request.seq, done: await drawn(host, request) });
  } catch (error) {
    host.post({ type: 'codesDrawn', seq: request.seq, done: null });
    throw error;
  }
}

async function drawn(host: StylesHost, request: Extract<SurveyCodesViewRequest, { type: 'drawCodes' }>): Promise<CodesDrawn> {
  const started = performance.now();
  const { view } = host;
  const { name } = request;
  const works = await worksOf(host, request);
  const owner = view.builder.entities([]).document.blockRecords.entries().find((record) => hexOf(record.handle) === request.owner);
  if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
  const layer = layerForNew(view, request.current) ?? null;
  const command = await inOneGo(host, name, async (add) => {
    for (const work of works) {
      const setup = surveySetup(host, name, request.pointLabels);
      add(setup.command);
      add(await codeDrawer(host, name, owner, work, { block: setup.block, layer }, add).draw(() => false));
    }
    add(codesRecord(view, name, works));
  });
  if (command.operations.length > 0) {
    const whole = host.recorded(await host.associated(request.owner, command));
    await host.applyEdit(whole.operations, ownersOf(whole), started);
  }
  return allDone(works);
}

/**
 * The command that `work` puts together, piece by piece. Its layers, blocks and application ids are in the document before the
 * command is applied, so when it fails they are taken out again.
 */
export async function inOneGo(host: StylesHost, name: string, work: (add: (command: Command) => void) => Promise<void>): Promise<Command> {
  let command = emptyCommand(name);
  try {
    await work((piece) => (command = joined(command, piece)));
    return command;
  } catch (error) {
    host.prepare({ name, operations: command.inverses, inverses: command.operations });
    throw error;
  }
}

/** Sets the codes of points, or that a problem with one is none, as one undoable command. Points on a layer that can't be edited stay as they are. */
export async function changeCodes(host: StylesHost, { name, changes, pointLabels }: Extract<SurveyCodesViewRequest, { type: 'changeCodes' }>): Promise<void> {
  const started = performance.now();
  const { view } = host;
  await view.points.read();
  const editable = editLayers(view);
  const targets = new Map(changes.map((change) => [change.handle, change]));
  const points = changes.flatMap(({ handle }) => view.points.index.get(handle) ?? []);
  const changing = points.filter((point) => editable.get(point.layer) === true);
  const said = changing.length < points.length ? [`codesKept:${points.length - changing.length}`] : [];
  if (changing.length === 0) return host.applyEdit([], [], started, [], said);

  const command = await inOneGo(host, name, async (add) => {
    const setup = surveySetup(host, name, pointLabels);
    add(setup.command);
    const registered = changes.some((change) => change.checked !== undefined || change.doubts !== undefined) ? appIdAdd(host, name, SURVEY_APP) : null;
    if (registered !== null) {
      host.prepare(registered.command);
      add(registered.command);
    }
    const found = await host.readShapes(changing.map((point) => selected(view, point)), true);
    add(replaceCommand(name, found.map(({ records }) => {
      const entity = view.builder.detached(records)[0] as Entity;
      const { code, checked, doubts } = targets.get(records[0][0])!;
      if (isSurveyPoint(entity)) {
        if (code !== undefined) setSurveyPoint(entity, { code }, setup.style);
        if (checked !== undefined) setPointMarks(entity, { checked });
        if (doubts !== undefined) setPointMarks(entity, { doubts });
      }
      return { records, entity };
    })));
  });
  const whole = host.recorded(command);
  await host.applyEdit(whole.operations, ownersOf(whole), started, [], said);
}
