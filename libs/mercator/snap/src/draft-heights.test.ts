import { blockModelSpaceName, BlockRecord, CadDocument, Circle, Face3D, faceCorners, Layer, Line, LwPolyline, Point, Polyline3D, XYZ, type Draft, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet, type PlaceHeight } from './cell-snaps';
import { CommandSession, type CommandHost, type CommandRun, type Modification } from './command-session';
import { cornerHeights } from './corner-heights';
import { heightsAlong, placedEntity, type PlacedCorner } from './draft-heights';
import { DRAFTING_COMMANDS } from './drafting-commands';
import { gripCommand } from './grip-commands';
import type { MeasureContext } from './measure-tool';
import type { SnappedPlace } from './nodes';
import { EntityGeometry } from './primitives';
import { SelectionSet } from './selection';

// What the drawing tools do with heights (docs/mercator_leftovers_PRD.md D7, D28, D29).

describe('placedEntity', () => {
  const corners = (...all: PlacedCorner[]) => all;
  const polyline = (closed: boolean, ...vertices: [number, number, number][]): Draft => ({ kind: 'polyline', vertices, closed });

  it('gives a line its two heights', () => {
    const { entity } = placedEntity({ kind: 'line', from: [0, 0], to: [4, 0] }, corners([0, 0, 1], [4, 0, 2]));
    expect((entity as Line).startPoint).toEqual(new XYZ(0, 0, 1));
    expect((entity as Line).endPoint).toEqual(new XYZ(4, 0, 2));
  });

  it('draws what it always drew when no corner was given a height', () => {
    expect(placedEntity(polyline(false, [0, 0, 0], [4, 0, 0]), []).entity).toBeInstanceOf(LwPolyline);
  });

  it('keeps a polyline flat at one height, and makes it 3D at several', () => {
    const level = placedEntity(polyline(false, [0, 0, 0], [4, 0, 0]), corners([0, 0, 2], [4, 0, 2])).entity;
    expect(level).toBeInstanceOf(LwPolyline);
    expect((level as LwPolyline).elevation).toBe(2);
    const sloped = placedEntity(polyline(true, [0, 0, 0], [4, 0, 0], [4, 4, 0]), corners([0, 0, 2], [4, 0, 3], [4, 4, null])).entity;
    expect(sloped).toBeInstanceOf(Polyline3D);
    expect((sloped as Polyline3D).isClosed()).toBe(true);
    expect(cornerHeights(sloped)).toEqual([2, 3, null]);
  });

  it('gives a 3D face the height of every corner, also of two above each other', () => {
    const wall: Draft = { kind: 'face', corners: [[0, 0], [4, 0], [4, 0], [0, 0]] };
    const { entity } = placedEntity(wall, corners([0, 0, 1], [4, 0, 2], [4, 0, 5], [0, 0, 6]));
    expect(faceCorners(entity as Face3D).map(({ x, z }) => [x, z])).toEqual([[0, 1], [4, 2], [4, 5], [0, 6]]);
  });

  it('keeps a polyline with an arc flat at its first corner, and says so', () => {
    const placed = placedEntity(polyline(false, [0, 0, 0.5], [4, 0, 0]), corners([0, 0, 2], [4, 0, 3]));
    expect(placed.flat).toBe(true);
    expect((placed.entity as LwPolyline).elevation).toBe(2);
  });

  it('gives a rectangle and a circle the one height they were given', () => {
    const square = placedEntity(polyline(true, [0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]), corners([0, 0, 6])).entity;
    expect((square as LwPolyline).elevation).toBe(6);
    const circle = placedEntity({ kind: 'circle', center: [1, 1], radius: 2 }, corners([1, 1, 6])).entity;
    expect((circle as Circle).center).toEqual(new XYZ(1, 1, 6));
  });

  it('has the last height given at a place that was given twice', () => {
    expect(
      heightsAlong(
        [
          [0, 0],
          [4, 0],
        ],
        corners([0, 0, 1], [0, 0, 5], [4, 0, 2]),
      ),
    ).toEqual([5, 2]);
  });

  it('keeps both heights of a way out and back over one place', () => {
    expect(
      heightsAlong(
        [
          [0, 0],
          [4, 0],
          [0, 0],
        ],
        corners([0, 0, 1], [4, 0, 2], [0, 0, 3]),
      ),
    ).toEqual([1, 2, 3]);
  });
});

// ---- the session ----

/** A drawing with points at (0,0) of 10, at (4,0) of 20 and 30, and a line from (10,0,1) to (20,0,3). */
function context(): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('W');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const entries: [string, Entity][] = [];
  const put = (entity: Entity) => {
    entity.layer = layer;
    entity.owner = model;
    model.entities.push(entity);
    entries.push([String(entries.length + 1), entity]);
  };
  for (const [x, y, z] of [[0, 0, 10], [4, 0, 20], [4, 0, 30]]) {
    const p = new Point();
    p.location = new XYZ(x, y, z);
    put(p);
  }
  const line = new Line();
  line.startPoint = new XYZ(10, 0, 1);
  line.endPoint = new XYZ(20, 0, 3);
  put(line);
  const snaps = new SnapCellSet();
  snaps.add(4, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), entries));
  return { radius: 0.1, snaps, drawn: [4] };
}

const where = context();
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const commandOf = (id: string): CommandRun => DRAFTING_COMMANDS.find((command) => command.id === id)!.run;

function start(run: CommandRun, options: { measured?: boolean } = {}) {
  const drawn: { drafts: readonly Draft[]; links: readonly SnappedPlace[]; corners: readonly PlacedCorner[] }[] = [];
  const modified: Modification[] = [];
  const host: CommandHost = {
    draw: (_name, drafts, links = [], corners = []) => drawn.push({ drafts, links, corners }),
    modify: (_name, _entities, change) => modified.push(change),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
    surveyPoints: () => options.measured !== false,
    heightsAt: (at): PlaceHeight[] => where.snaps.heightsAt(at, 0.0005, where.drawn),
  };
  const session = new CommandSession('test', run, host);
  const pick = async (x: number, y: number) => {
    await settle();
    session.hover([x, y], where);
    session.pick([x, y], where);
    await settle();
  };
  const enter = async () => {
    await settle();
    session.enter();
    await settle();
  };
  return { session, drawn, modified, host, pick, enter };
}

describe('the height of a corner (D28, D29)', () => {
  it('takes the height of the point it is put on, and carries it to an empty place', async () => {
    const { drawn, pick, enter } = start(commandOf('line'));
    await pick(0, 0);
    await pick(50, 50);
    await enter();
    expect(drawn[0].corners).toEqual([
      [0, 0, 10],
      [50, 50, 10],
    ]);
  });

  it('takes the height of a line at the place that was clicked', async () => {
    const { session, drawn, pick, enter } = start(commandOf('line'));
    session.once = 'midpoint';
    await pick(15, 0);
    await pick(50, 50);
    await enter();
    expect(drawn[0].corners[0][2]).toBeCloseTo(2, 9);
  });

  it('draws a 3D face that stands upright: the same corners again, higher', async () => {
    const { session, drawn } = start(commandOf('face3d'));
    for (const text of ['0,0,1', '8,0,1', '8,0,1', '8,0,4', '0,0,4']) {
      await settle();
      expect(session.type(text, () => null)).toBe(true);
    }
    await session.ended;
    const [{ drafts, corners }] = drawn;
    expect(faceCorners(placedEntity(drafts[0], corners).entity as Face3D).map(({ x, z }) => [x, z])).toEqual([[0, 1], [8, 1], [8, 4], [0, 4]]);
  });

  it('asks which height where points lie above each other, and goes on with the one chosen', async () => {
    const { session, drawn, pick, enter } = start(commandOf('line'));
    await pick(4, 0);
    expect(session.heightChoice()?.heights.map((place) => place.height)).toEqual([20, 30]);
    expect(session.heightBox()).toBeNull();
    expect(session.chooseHeight(1)).toBe(true);
    expect(session.heightChoice()).toBeNull();
    await pick(0, 0);
    await enter();
    expect(drawn[0].corners).toEqual([
      [4, 0, 30],
      [0, 0, 10],
    ]);
    expect(drawn[0].links[0]).toEqual([4, 0, 30]);
  });

  it('takes the click back on Escape, and on a click elsewhere', async () => {
    const { session, pick, drawn } = start(commandOf('line'));
    await pick(4, 0);
    expect(session.releaseHeld()).toBe(true);
    expect(session.request?.prompt).toBe('firstPoint');
    await pick(4, 0);
    await pick(0, 0);
    expect(session.heightChoice()).toBeNull();
    expect(session.request?.prompt).toBe('firstPoint');
    expect(drawn).toEqual([]);
  });

  it('lets a typed Z win, for this corner, and carries it on', async () => {
    const { session, drawn, pick, enter } = start(commandOf('polyline'));
    await settle();
    expect(session.typeHeight('7,5')).toBe(true);
    expect(session.heightBox()).toEqual({ height: 7.5, typed: true, several: false });
    await pick(4, 0);
    expect(session.heightChoice()).toBeNull();
    session.hover([30, 30], where);
    expect(session.heightBox()).toEqual({ height: 7.5, typed: false, several: false });
    await pick(0, 0);
    expect(session.typeHeight('')).toBe(true);
    await pick(60, 0);
    await enter();
    expect(drawn[0].corners).toEqual([
      [4, 0, 7.5],
      [0, 0, 10],
      [60, 0, null],
    ]);
  });

  it('reads x,y,z from the command line, also relative, and refuses a Z that is no number', async () => {
    const { session, drawn, enter } = start(commandOf('line'));
    await settle();
    expect(session.type('1,2,3', () => null)).toBe(true);
    await settle();
    expect(session.type('@5,0,4', () => null)).toBe(true);
    await settle();
    expect(session.type('9,9,x', () => null)).toBe(false);
    expect(session.typeHeight('x')).toBe(false);
    await enter();
    expect(drawn[0].corners).toEqual([
      [1, 2, 3],
      [6, 2, 4],
    ]);
  });

  it('forgets a corner that Undo takes back', async () => {
    const { session, drawn, pick, enter } = start(commandOf('polyline'));
    await pick(0, 0);
    await pick(4, 4);
    session.typeHeight('99');
    await pick(8, 8);
    expect(session.type('U', () => null)).toBe(true);
    await pick(9, 0);
    await enter();
    expect(drawn[0].corners).toEqual([
      [0, 0, 10],
      [4, 4, 10],
      [9, 0, 10],
    ]);
  });

  it('comes back to its start at the height it started with', async () => {
    const { session, drawn, pick, enter } = start(commandOf('polyline'));
    await settle();
    session.typeHeight('5');
    await pick(50, 50);
    session.typeHeight('6');
    await pick(60, 50);
    await pick(50, 50);
    await enter();
    expect(drawn[0].corners.map(([, , height]) => height)).toEqual([5, 6, 5]);
  });

  it('goes on from the last drawn end at its height', async () => {
    const { session, host, drawn, pick, enter } = start(commandOf('line'));
    await pick(0, 0);
    session.typeHeight('12');
    await pick(50, 0);
    await enter();
    const { end } = { end: host.last };
    expect(end?.height).toBe(12);
    const next = new CommandSession('line', commandOf('line'), host);
    await settle();
    next.enter();
    await settle();
    next.pick([60, 5], where);
    await settle();
    expect(drawn[1].corners).toEqual([
      [50, 0, 12],
      [60, 5, 12],
    ]);
  });

  it('gives a survey point the height of what it lies on, and no height on an empty place', async () => {
    const { session, drawn, pick } = start(commandOf('point'));
    await pick(0, 0);
    await pick(50, 50);
    await settle();
    session.typeHeight('3');
    await pick(51, 50);
    expect(drawn.map(({ drafts }) => (drafts[0] as Extract<Draft, { kind: 'point' }>).survey?.height)).toEqual([10, null, 3]);
  });

  it('asks for no height where nothing is measured: a sheet, a style drawing', async () => {
    const { session, drawn, pick, enter } = start(commandOf('line'), { measured: false });
    await pick(4, 0);
    expect(session.heightBox()).toBeNull();
    expect(session.type('1,2,3', () => null)).toBe(false);
    await pick(0, 0);
    await enter();
    expect(drawn[0].corners).toEqual([]);
    expect(drawn[0].links).toEqual([
      [4, 0],
      [0, 0],
    ]);
  });

  it('takes the height of a point that was named by its number', async () => {
    const { session, drawn, enter, pick } = start(commandOf('line'));
    await settle();
    session.givePoint([4, 0], { handle: '3', cell: 4 }, 30);
    await pick(0, 0);
    await enter();
    expect(drawn[0].corners[0]).toEqual([4, 0, 30]);
  });
});

describe('the height at a corner grip (D30)', () => {
  const entity = { handle: '4', cell: 4 };
  const grip = (height?: number | null) => gripCommand([{ entity, at: [10, 0], ...(height === undefined ? {} : { height }) }], [entity]);

  it('keeps the corner its own height on an empty place, and says nothing of it', async () => {
    const { modified, pick } = start(grip(1));
    await pick(30, 30);
    expect(modified).toEqual([{ kind: 'grip', grips: [{ handle: '4', at: [10, 0], to: [30, 30] }], copy: false }]);
  });

  it('takes the height of the point it is put on', async () => {
    const { modified, pick } = start(grip(1));
    await pick(0, 0);
    expect(modified).toMatchObject([{ grips: [{ to: [0, 0], height: 10 }] }]);
  });

  it('takes a typed Z where it stays in its place', async () => {
    const { session, modified } = start(grip(1));
    await settle();
    expect(session.placeHeight()).toBe(false);
    session.typeHeight('8');
    expect(session.placeHeight()).toBe(true);
    await settle();
    expect(modified).toEqual([{ kind: 'grip', grips: [{ handle: '4', at: [10, 0], to: [10, 0], height: 8 }], copy: false }]);
  });

  it('gives a corner without a height none from a shape', async () => {
    const { modified, pick } = start(grip(null));
    await pick(0, 0);
    expect(modified).toEqual([{ kind: 'grip', grips: [{ handle: '4', at: [10, 0], to: [0, 0] }], copy: false }]);
  });

  it('has no Z for a grip that is no corner', async () => {
    const { session } = start(grip());
    await settle();
    expect(session.heightBox()).toBeNull();
  });
});
