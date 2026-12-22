import { isSurveyPoint, numberParts, ownersOf, replaceCommand, setSurveyPoint, surveyJobsCommand, surveyJobsOf, XYZ, type Entity, type IndexedPoint, type RecordObject } from '@mintplayer/mercator-cad';
import { drawingUnitOf, type Vec2 } from '@mintplayer/mercator-core';
import { isJobCorrection } from '@mintplayer/mercator-formats';
import { layerModeOf } from '@mintplayer/mercator-render';
import { movePointTo, pointNode, vertexSlots, type NodeMove } from '@mintplayer/mercator-snap';
import { joined, rootCommand, rootRecords, type StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import { levelledLine } from './draw-codes';
import type { JobPointMove, JobSwitchCheck, JobSwitchViewRequest, KeptJobs } from './job-switch.protocol';

// The worker's side of a switch of a job's corrections (docs/mercator_field_scans_PRD.md D34): the points that stand where the job put them move
// to where the corrections put them, as dragging them would move them: what shares their nodes goes along, then what is associated with that
// (`associated`: dimensions, associative hatches, the planes and wires that follow), and the corrections are kept in the drawing, all in one command,
// so one undo takes the switch back. Places are computed from the measurements every time, never moved back by a difference (S18).

/** A shape as it is read and as it is now. */
export interface SwitchedShape {
  records: [string, RecordObject][];
  entity: Entity;
}

/** What the switch needs of the worker beside what an import does: the move of the shapes that share the points' nodes. */
export interface JobSwitchHost extends StylesHost {
  /** The entities that name one of the nodes move as well; those not among `moved` join `along`. Returns each that moved with what it is now. */
  moveNodes(owner: string, moved: readonly SwitchedShape[], moves: readonly (NodeMove & { from: Vec2 })[], along: Map<string, SwitchedShape>): Promise<Map<Entity, Entity>>;
}

/** A point stands where the job put it when it is this close, in metres: the places are computed by the same operations, to the bit (S20). */
const SAME = 1e-6;

type Check = Extract<JobSwitchViewRequest, { type: 'checkJobSwitch' }>;
type Switch = Extract<JobSwitchViewRequest, { type: 'switchJob' }>;

/** The corrections the drawing keeps. */
export const keptJobs = (view: Opened): KeptJobs => surveyJobsOf(rootRecords(view), view.rootHandle, isJobCorrection);

interface Found {
  readonly move: JobPointMove;
  readonly point: IndexedPoint;
  readonly kind: 'here' | 'handMoved' | 'locked';
}

/**
 * Which drawn point each move is about. The one at the place the job put it, of that number when two stand there, or of another: the Upload gives
 * a number that came twice another one. Without one there, a point of that number moved by hand since. Each drawn point is taken once.
 */
function findPoints(view: Opened, owner: string, moves: readonly JobPointMove[]): { found: Found[]; absent: number } {
  const { index } = view.points;
  const tolerance = SAME / drawingUnitOf(view.styles.insUnits).metresPerUnit;
  const layers = view.builder.entities([]).document.layers.entries();
  const editable = new Set(layers.filter((layer) => layerModeOf(layer) === 'edit').map((layer) => layer.handle.toString(16).toUpperCase()));
  const cell = Math.max(tolerance * 1000, 1e-9);
  const key = (x: number, y: number): string => `${Math.floor(x / cell)} ${Math.floor(y / cell)}`;
  const byPlace = new Map<string, IndexedPoint[]>();
  for (const point of index.all()) {
    if (point.owner !== owner) continue;
    const at = key(point.x, point.y);
    byPlace.set(at, [...(byPlace.get(at) ?? []), point]);
  }
  const sameHeight = (a: number | null, b: number | null): boolean => (a === null ? b === null : b !== null && Math.abs(a - b) <= tolerance);
  const near = ({ x, y, height }: JobPointMove['from']): IndexedPoint[] =>
    [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => byPlace.get(key(x + i * cell, y + j * cell)) ?? [])).filter(
      (point) => Math.abs(point.x - x) <= tolerance && Math.abs(point.y - y) <= tolerance && sameHeight(point.height, height),
    );
  const taken = new Set<string>();
  const found: Found[] = [];
  let absent = 0;
  for (const move of moves) {
    const there = [...new Set(near(move.from))].filter((point) => !taken.has(point.handle));
    const here = there.find((point) => point.number === move.number) ?? there.at(0);
    const point = here ?? index.byNumber(move.number).find((other) => other.owner === owner && !taken.has(other.handle));
    if (point === undefined) {
      absent++;
      continue;
    }
    taken.add(point.handle);
    found.push({ move, point, kind: !editable.has(point.layer) ? 'locked' : here === undefined ? 'handMoved' : 'here' });
  }
  return { found, absent };
}

const checkOf = ({ found, absent }: ReturnType<typeof findPoints>): JobSwitchCheck => ({
  here: found.filter(({ kind }) => kind === 'here').length,
  handMoved: found.filter(({ kind }) => kind === 'handMoved').map(({ point }) => point.number),
  locked: found.filter(({ kind }) => kind === 'locked').map(({ point }) => point.number),
  absent,
});

export async function checkJobSwitch(host: StylesHost, { seq, owner, moves }: Check): Promise<void> {
  await host.view.points.read();
  host.post({ type: 'jobSwitchChecked', seq, check: checkOf(findPoints(host.view, owner, moves)) });
}

export async function switchJob(host: JobSwitchHost, request: Switch): Promise<void> {
  try {
    const moved = await switched(host, request);
    host.post({ type: 'jobSwitched', seq: request.seq, refused: moved === null ? 'noRecord' : null, moved: moved ?? 0 });
  } catch (error) {
    host.post({ type: 'jobSwitched', seq: request.seq, refused: 'failed', moved: 0 });
    throw error;
  }
}

/** How many points moved; null when the drawing can't keep the corrections, and nothing changed. */
async function switched(host: JobSwitchHost, { owner, name, moves, handMoved, jobs }: Switch): Promise<number | null> {
  const started = performance.now();
  const { view } = host;
  if (!view.groupRecords.has(view.rootHandle)) return null;
  await view.points.read();
  const chosen = findPoints(view, owner, moves).found.filter(({ kind }) => kind === 'here' || (handMoved && kind === 'handMoved'));
  const targets = new Map(chosen.map(({ point, move }) => [point.handle, move.to]));
  const read = await host.readShapes(
    chosen.map(({ point: { handle, cell } }) => ({ handle, cell: cell === null ? null : (view.cellNumbers.get(cell) ?? null) })),
    true,
  );
  const shapes: SwitchedShape[] = [];
  const nodes: (NodeMove & { from: Vec2 })[] = [];
  for (const { records } of read) {
    const entity = view.builder.detached(records)[0] as Entity;
    const to = targets.get(records[0][0]);
    const before = vertexSlots(entity)[0];
    if (to === undefined || !isSurveyPoint(entity) || before === undefined) continue;
    movePointTo(entity, [to.x, to.y]);
    // Where the job puts it, to the bit: a move by the difference could leave it a last digit off, and off again would not give it back.
    entity.insertPoint = new XYZ(to.x, to.y, entity.insertPoint.z);
    setSurveyPoint(entity, { height: to.height });
    const now = vertexSlots(entity)[0]!;
    nodes.push({ node: pointNode(entity), from: before.at, to: now.at, height: { was: before.height, now: now.height } });
    shapes.push({ records, entity });
  }
  const along = new Map<string, SwitchedShape>();
  if (nodes.length > 0) {
    const moved = await host.moveNodes(owner, shapes, nodes, along);
    for (const shape of shapes) shape.entity = moved.get(shape.entity) ?? shape.entity;
  }
  const changed = [...shapes, ...along.values()];
  for (const shape of changed) {
    // A coded line is flat when its corners are level, as the drawer draws it: a height switched off gives it back as it was.
    shape.entity = levelledLine(shape.entity) ?? shape.entity;
    // The corners of a polyline that is 3D from now on are objects of their own.
    numberParts(shape.entity, view.seed);
  }
  const points = shapes.length === 0 ? null : replaceCommand(name, changed);
  const kept = rootCommand(view, name, (records, root, handle) => surveyJobsCommand(name, records, root, handle, jobs));
  const command = points === null ? kept : joined(points, kept);
  if (command.operations.length === 0) return 0;
  const whole = host.recorded(await host.associated(owner, command));
  await host.applyEdit(whole.operations, ownersOf(whole), started);
  return shapes.length;
}
