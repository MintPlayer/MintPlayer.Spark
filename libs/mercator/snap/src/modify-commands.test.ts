import {
  BlockRecord,
  blockModelSpaceName,
  CadDocument,
  Layer,
  Line,
  mirrorAcross,
  rotationAbout,
  scalingAbout,
  translation,
  XYZ,
  type Draft,
  type Similarity,
} from '@mintplayer/mercator-cad';
import type { Segment, Vec2 } from '@mintplayer/mercator-core';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, type CommandHost, type Modification } from './command-session';
import type { MeasureContext } from './measure-tool';
import { MODIFY_COMMANDS } from './modify-commands';
import { EntityGeometry } from './primitives';
import { SelectionSet, type SelectedEntity } from './selection';

// The modify tools (PRD §5.37), driven as the page drives them: a selection made first, or picked at the prompt.

const X = 150_000;
const Y = 170_000;

// Three lines in cell 4: '1' along x, '2' along y, '3' the hypotenuse of the 4-3-5 triangle.
function context(): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const pairs: [string, Line][] = [
    ['1', [X, Y, X + 4, Y]],
    ['2', [X, Y, X, Y + 3]],
    ['3', [X + 4, Y, X, Y + 3]],
  ].map(([id, [x0, y0, x1, y1]]) => {
    const line = new Line();
    line.startPoint = new XYZ(x0 as number, y0 as number, 0);
    line.endPoint = new XYZ(x1 as number, y1 as number, 0);
    line.layer = layer;
    line.owner = model;
    model.entities.push(line);
    return [id as string, line];
  });
  const snaps = new SnapCellSet();
  snaps.add(4, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), pairs));
  return { radius: 0.1, snaps, drawn: [4] };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Runs a command through its steps, each after the command has asked; what it changed. */
async function drive(
  id: string,
  steps: ((session: CommandSession) => unknown)[],
  selection = new SelectionSet(),
  outlines?: (entities: readonly SelectedEntity[]) => readonly Draft[],
  edgesNear?: (entity: SelectedEntity) => readonly Segment[],
) {
  const modified: [string, SelectedEntity[], Modification][] = [];
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, entities, change) => modified.push([name, [...entities], change]),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection,
    outlines,
    edgesNear,
  };
  const command = MODIFY_COMMANDS.find((c) => c.id === id);
  expect(command, id).toBeDefined();
  const session = new CommandSession(id, command!.run, host);
  for (const step of steps) {
    await settle();
    step(session);
  }
  await session.ended;
  return { modified, selection };
}

describe('the modify tools (PRD §5.37)', () => {
  const where = context();

  it('ERASE: picks at "Select objects", Shift adds too, Ctrl takes one out, Enter erases the rest', async () => {
    const { modified, selection } = await drive('erase', [
      (s) => {
        expect(s.request?.kind).toBe('select');
        s.pick([X + 2, Y], where);
      },
      (s) => s.pick([X, Y + 1], where),
      (s) => s.pick([X + 2, Y + 1.5], where, { shift: true }),
      (s) => s.pick([X, Y + 1], where, { select: 'toggle' }),
      (s) => expect(s.enter()).toBe(true),
    ]);
    expect(modified).toEqual([
      [
        'erase',
        [
          { handle: '1', cell: 4 },
          { handle: '3', cell: 4 },
        ],
        { kind: 'erase' },
      ],
    ]);
    expect(selection.size).toBe(0);
  });

  it('ERASE: a selection made first is erased at once (noun-verb, D30)', async () => {
    const selection = new SelectionSet();
    selection.drag([X - 1, Y - 1], [X + 5, Y + 4], where);
    const { modified } = await drive('erase', [], selection);
    expect(modified.map(([, entities]) => entities.map((e) => e.handle).sort())).toEqual([['1', '2', '3']]);
    expect(selection.size).toBe(0);
  });

  it('ERASE: a crossing at the prompt, and Enter with nothing selected changes nothing', async () => {
    const crossing = await drive('erase', [(s) => s.drag([X + 0.5, Y + 0.5], [X - 0.5, Y - 0.5], where), (s) => s.enter()]);
    expect(crossing.modified.map(([, entities]) => entities.map((e) => e.handle).sort())).toEqual([['1', '2']]);
    const nothing = await drive('erase', [(s) => s.type('', () => null)]);
    expect(nothing.modified).toEqual([]);
  });

  it('ERASE: Escape at the prompt erases nothing and lets go of what it had picked', async () => {
    const { modified, selection } = await drive('erase', [(s) => s.pick([X + 2, Y], where), (s) => s.escape()]);
    expect(modified).toEqual([]);
    expect(selection.size).toBe(0);
  });

  it('has the modify group\'s commands, with AutoCAD\'s aliases', () => {
    const commands = MODIFY_COMMANDS.map((c) => [c.id, c.group, c.aliases]);
    expect(commands).toContainEqual(['erase', 'modify', ['E']]);
    expect(commands).toContainEqual(['move', 'modify', ['M']]);
    expect(commands).toContainEqual(['copy', 'modify', ['CO', 'CP']]);
    expect(commands).toContainEqual(['rotate', 'modify', ['RO']]);
    expect(commands).toContainEqual(['scale', 'modify', ['SC']]);
    expect(commands).toContainEqual(['mirror', 'modify', ['MI']]);
  });
});

// A typed angle as the page reads one: a bearing in degrees, clockwise from north, as radians from +x.
const bearing = (text: string): number | null => (Number.isFinite(Number(text)) ? Math.PI / 2 - (Number(text) * Math.PI) / 180 : null);

/** The selection with line '1' picked, as a selection made before the command. */
function lineOne(): SelectionSet {
  const selection = new SelectionSet();
  selection.click([X + 2, Y], context());
  return selection;
}

const transformOf = (modified: [string, SelectedEntity[], Modification][]) =>
  modified.map(([name, entities, change]) => [name, entities.map((e) => e.handle), change.kind === 'transform' ? change.copy : null]);

function expectMatrix(change: Modification, expected: Similarity): void {
  expect(change.kind).toBe('transform');
  if (change.kind !== 'transform') return;
  change.matrix.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
}

describe('the transforms (PRD §5.37, M5b)', () => {
  const where = context();

  it('MOVE: from a base point to a second, its preview the selection moved to the cursor', async () => {
    const outlines = (entities: readonly SelectedEntity[]): Draft[] =>
      entities.some((e) => e.handle === '1') ? [{ kind: 'line', from: [X, Y], to: [X + 4, Y] }] : [];
    const { modified } = await drive(
      'move',
      [
        (s) => {
          expect(s.request?.prompt).toBe('basePoint');
          s.pick([X, Y], where);
        },
        (s) => {
          expect(s.request?.prompt).toBe('secondPointDisplacement');
          s.hover([X + 10, Y + 50], { ...where, snaps: new SnapCellSet() });
          expect(s.preview()).toEqual([{ kind: 'line', from: [X + 10, Y + 50], to: [X + 14, Y + 50] }]);
          s.type('@10,0', bearing);
        },
      ],
      lineOne(),
      outlines,
    );
    expect(transformOf(modified)).toEqual([['move', ['1'], false]]);
    expectMatrix(modified[0][2], translation(10, 0));
  });

  it('MOVE: Enter at the second point takes the base point as the displacement, and so does Displacement', async () => {
    const enter = await drive('move', [(s) => s.type('3,4', bearing), (s) => s.enter()], lineOne());
    expectMatrix(enter.modified[0][2], translation(3, 4));
    const typed = await drive('move', [(s) => s.type('D', bearing), (s) => s.type('-2,5', bearing)], lineOne());
    expectMatrix(typed.modified[0][2], translation(-2, 5));
  });

  it('COPY: a copy at each second point until Enter, each its own step', async () => {
    const { modified } = await drive(
      'copy',
      [(s) => s.pick([X, Y], where), (s) => s.type('@10,0', bearing), (s) => s.type('@20,0', bearing), (s) => {
        expect(s.request?.prompt).toBe('secondPointExit');
        s.enter();
      }],
      lineOne(),
    );
    expect(transformOf(modified)).toEqual([
      ['copy', ['1'], true],
      ['copy', ['1'], true],
    ]);
    expectMatrix(modified[0][2], translation(10, 0));
    // A second point relative to the base point, not to the last copy.
    expectMatrix(modified[1][2], translation(20, 0));
  });

  it('ROTATE: a typed angle turns counter-clockwise about the base point; Copy keeps the source', async () => {
    const turned = await drive('rotate', [(s) => s.pick([X, Y], where), (s) => {
      expect(s.request?.prompt).toBe('rotationAngle');
      s.type('90', bearing);
    }], lineOne());
    expect(transformOf(turned.modified)).toEqual([['rotate', ['1'], false]]);
    expectMatrix(turned.modified[0][2], rotationAbout([X, Y], Math.PI / 2));
    // A picked point turns +x towards it; Copy first.
    const copied = await drive('rotate', [(s) => s.pick([X, Y], where), (s) => s.type('C', bearing), (s) => s.pick([X, Y - 7], where)], lineOne());
    expect(transformOf(copied.modified)).toEqual([['rotate', ['1'], true]]);
    expectMatrix(copied.modified[0][2], rotationAbout([X, Y], -Math.PI / 2));
  });

  it('ROTATE: Reference turns from a reference angle to a new one', async () => {
    const { modified } = await drive('rotate', [
      (s) => s.pick([X, Y], where),
      (s) => s.type('R', bearing),
      (s) => {
        expect(s.request?.prompt).toBe('referenceAngle');
        s.type('30', bearing);
      },
      (s) => {
        expect(s.request?.prompt).toBe('newAngle');
        s.type('75', bearing);
      },
    ], lineOne());
    expectMatrix(modified[0][2], rotationAbout([X, Y], Math.PI / 4));
  });

  it('SCALE: a typed factor, or a reference length and a new one; a factor not above 0 asks again', async () => {
    const scaled = await drive('scale', [(s) => s.pick([X, Y], where), (s) => {
      expect(s.request?.prompt).toBe('scaleFactor');
      s.type('0', bearing);
    }, (s) => {
      expect(s.request?.prompt).toBe('scaleFactor');
      s.type('2.5', bearing);
    }], lineOne());
    expect(transformOf(scaled.modified)).toEqual([['scale', ['1'], false]]);
    expectMatrix(scaled.modified[0][2], scalingAbout([X, Y], 2.5));
    const referenced = await drive('scale', [(s) => s.pick([X, Y], where), (s) => s.type('R', bearing), (s) => s.type('4', bearing), (s) => s.type('6', bearing)], lineOne());
    expectMatrix(referenced.modified[0][2], scalingAbout([X, Y], 1.5));
  });

  it('MIRROR: across the line through two points, keeping the source unless told to erase it', async () => {
    const kept = await drive('mirror', [(s) => s.pick([X, Y], where), (s) => s.type('@0,3', bearing), (s) => {
      expect(s.request?.prompt).toBe('eraseSource');
      s.enter();
    }], lineOne());
    expect(transformOf(kept.modified)).toEqual([['mirror', ['1'], true]]);
    expectMatrix(kept.modified[0][2], mirrorAcross([X, Y], [X, Y + 3]));
    const erased = await drive('mirror', [(s) => s.pick([X, Y], where), (s) => s.type('@0,3', bearing), (s) => s.type('Y', bearing)], lineOne());
    expect(transformOf(erased.modified)).toEqual([['mirror', ['1'], false]]);
  });

  it('asks "Select objects" first without a selection, and does nothing with none', async () => {
    const { modified } = await drive('move', [(s) => {
      expect(s.request?.kind).toBe('select');
      s.enter();
    }]);
    expect(modified).toEqual([]);
  });
});

describe("the kernel's tools (PRD §5.37, M5c)", () => {
  const where = context();
  const kernelOf = (modified: [string, SelectedEntity[], Modification][]) =>
    modified.map(([name, entities, change]) => [name, entities.map((e) => `${e.handle}@${e.cell}`), change.kind === 'kernel' ? change.op : change]);

  it('its snaps give the cell of an entity and the curves near it, itself left out, as kernel segments', () => {
    expect(where.snaps.cellOf('1', [4])).toBe(4);
    expect(where.snaps.cellOf('9', [4])).toBeUndefined();
    const edges = where.snaps.edgesNear('1', [4]);
    expect(edges).toHaveLength(2);
    expect(edges).toContainEqual({ a: [X, Y], b: [X, Y + 3], bulge: 0 });
    expect(where.snaps.edgesNear('9', [4])).toEqual([]);
  });

  it('OFFSET: a typed distance, then an object and a side until Enter, each its own step', async () => {
    const { modified } = await drive('offset', [
      (s) => s.type('2,5', () => null),
      (s) => s.pick([X + 1, Y], where),
      (s) => s.pick([X + 1, Y + 5], where),
      (s) => s.pick([X + 1, Y], where),
      (s) => s.pick([X + 1, Y - 5], where),
      (s) => s.enter(),
    ]);
    expect(kernelOf(modified)).toEqual([
      ['offset', ['1@4'], { op: 'offset', side: [X + 1, Y + 5], distance: 2.5 }],
      ['offset', ['1@4'], { op: 'offset', side: [X + 1, Y - 5], distance: 2.5 }],
    ]);
  });

  it('OFFSET: two points make the distance, and Through takes it from the point', async () => {
    const two = await drive('offset', [(s) => s.pick([X, Y + 10], where), (s) => s.pick([X + 3, Y + 10], where), (s) => s.pick([X + 1, Y], where), (s) => s.pick([X + 1, Y + 5], where), (s) => s.enter()]);
    expect(kernelOf(two.modified)).toEqual([['offset', ['1@4'], { op: 'offset', side: [X + 1, Y + 5], distance: 3 }]]);
    const through = await drive('offset', [(s) => s.type('T', () => null), (s) => s.pick([X + 1, Y], where), (s) => {
      expect(s.request?.prompt).toBe('offsetThrough');
      s.pick([X + 1, Y + 5], where);
    }, (s) => s.enter()]);
    expect(kernelOf(through.modified)).toEqual([['offset', ['1@4'], { op: 'offset', side: [X + 1, Y + 5], distance: null }]]);
  });

  it('TRIM and EXTEND: a pick per object with the edges near it; Shift does the other', async () => {
    const near = (entity: SelectedEntity) => where.snaps.edgesNear(entity.handle, [4]);
    const trim = await drive('trim', [(s) => s.pick([X + 1, Y], where), (s) => s.pick([X + 1, Y], where, { shift: true }), (s) => s.enter()], new SelectionSet(), undefined, near);
    expect(trim.modified.map(([name]) => name)).toEqual(['trim', 'extend']);
    const [first, second] = kernelOf(trim.modified).map(([, , op]) => op) as { op: string; pick: Vec2; edges?: Segment[]; boundaries?: Segment[] }[];
    expect(first.op).toBe('trim');
    expect(first.pick).toEqual([X + 1, Y]);
    expect(first.edges).toHaveLength(2);
    expect(second.op).toBe('extend');
    expect(second.boundaries).toHaveLength(2);
    const extend = await drive('extend', [(s) => s.pick([X + 1, Y], where), (s) => s.enter()], new SelectionSet(), undefined, near);
    expect(extend.modified.map(([name]) => name)).toEqual(['extend']);
  });

  it('FILLET: Radius sets it, then the two objects; the same object twice is said and ends', async () => {
    const { modified } = await drive('fillet', [(s) => s.type('R', () => null), (s) => s.type('1,5', () => null), (s) => s.pick([X + 2, Y], where), (s) => s.pick([X, Y + 1.5], where)]);
    expect(kernelOf(modified)).toEqual([['fillet', ['1@4', '2@4'], { op: 'fillet', picks: [[X + 2, Y], [X, Y + 1.5]], radius: 1.5 }]]);
    const same = await drive('fillet', [(s) => s.pick([X + 1, Y], where), (s) => s.pick([X + 2, Y], where)]);
    expect(same.modified).toEqual([]);
  });

  it('BREAK: the pick is the first point; the second, held on the line (point-on-shape D1), is placed by Enter;, `First` picks it again, `@0,0` breaks at the point', async () => {
    const plain = await drive('break', [(s) => s.pick([X + 1, Y], where), (s) => s.pick([X + 3, Y], where), (s) => s.enter()]);
    expect(kernelOf(plain.modified)).toEqual([['break', ['1@4'], { op: 'break', first: [X + 1, Y], second: [X + 3, Y] }]]);
    const first = await drive('break', [(s) => s.pick([X + 1, Y], where), (s) => s.type('F', () => null), (s) => s.pick([X + 0.5, Y], where), (s) => s.enter(), (s) => s.pick([X + 3, Y], where), (s) => s.enter()]);
    expect(kernelOf(first.modified)).toEqual([['break', ['1@4'], { op: 'break', first: [X + 0.5, Y], second: [X + 3, Y] }]]);
    const point = await drive('break', [(s) => s.pick([X + 1, Y], where), (s) => s.type('@0,0', () => null)]);
    expect(kernelOf(point.modified)).toEqual([['break', ['1@4'], { op: 'break', first: [X + 1, Y], second: [X + 1, Y] }]]);
  });

  it('JOIN and EXPLODE: select, Enter; a join of one object says there is nothing to join', async () => {
    const join = await drive('join', [(s) => s.pick([X + 1, Y], where), (s) => s.pick([X, Y + 1], where), (s) => s.enter()]);
    expect(kernelOf(join.modified)).toEqual([['join', ['1@4', '2@4'], { op: 'join' }]]);
    const explode = await drive('explode', [(s) => s.pick([X + 1, Y], where), (s) => s.enter()]);
    expect(kernelOf(explode.modified)).toEqual([['explode', ['1@4'], { op: 'explode' }]]);
    const one = await drive('join', [(s) => s.pick([X + 1, Y], where), (s) => s.enter()]);
    expect(one.modified).toEqual([]);
  });

  it('UNION and INTERSECT take one selection; SUBTRACT asks what stays and then what goes', async () => {
    const union = await drive('union', [(s) => s.pick([X + 1, Y], where), (s) => s.pick([X, Y + 1], where), (s) => s.enter()]);
    expect(kernelOf(union.modified)).toEqual([['union', ['1@4', '2@4'], { op: 'combine', how: 'union', tools: 0 }]]);
    const one = await drive('intersect', [(s) => s.pick([X + 1, Y], where), (s) => s.enter()]);
    expect(one.modified).toEqual([]);
    // The shape that stays, picked again, is not taken away from itself.
    const subtract = await drive('subtract', [
      (s) => s.pick([X + 1, Y], where),
      (s) => s.enter(),
      (s) => {
        expect(s.request?.prompt).toBe('subtractShapes');
        s.pick([X, Y + 1], where);
      },
      (s) => s.pick([X + 1, Y], where),
      (s) => s.enter(),
    ]);
    expect(kernelOf(subtract.modified)).toEqual([['subtract', ['1@4', '2@4'], { op: 'combine', how: 'subtract', tools: 1 }]]);
  });

  it('has the kernel tools, with AutoCAD\'s aliases', () => {
    const commands = MODIFY_COMMANDS.map((c) => [c.id, c.aliases]);
    for (const entry of [['offset', ['O']], ['trim', ['TR']], ['extend', ['EX']], ['fillet', ['F']], ['break', ['BR']], ['join', ['J']], ['union', ['UNI']], ['subtract', ['SU']], ['intersect', ['IN']], ['explode', ['X']]]) expect(commands).toContainEqual(entry);
  });
});
