import { Arc, BlockRecord, blockModelSpaceName, CadDocument, Circle, Layer, Line, LwPolyline, LwPolylineVertex, Point, XY, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { cellOf, typed } from './command-drive.testing';
import { CommandSession, type CommandHost, type Modification } from './command-session';
import type { MeasureContext } from './measure-tool';
import { MODIFY_COMMANDS } from './modify-commands';
import { EntityGeometry } from './primitives';
import { SelectionSet, type SelectedEntity } from './selection';

// The rest of the modify set's commands (PRD §5.40, M5e), driven as the page drives them.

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
const bearing = (text: string): number | null => (Number.isFinite(Number(text)) ? Math.PI / 2 - (Number(text) * Math.PI) / 180 : null);

async function drive(id: string, steps: ((session: CommandSession) => unknown)[], selection = new SelectionSet()) {
  const modified: [string, SelectedEntity[], Modification][] = [];
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, entities, change) => modified.push([name, [...entities], change]),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection,
    outlines: () => [],
    edgesNear: () => [],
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

describe('M5e: the rest of the modify commands (PRD §5.40)', () => {
  const where = context();
  const all = () => {
    const selection = new SelectionSet();
    selection.drag([X - 1, Y - 1], [X + 5, Y + 4], where);
    return selection;
  };
  const kernels = (modified: [string, SelectedEntity[], Modification][]) =>
    modified.map(([name, entities, change]) => [name, entities.map((e) => e.handle), change.kind === 'kernel' ? change.op : change]);
  const type = (text: string) => (s: CommandSession) => s.type(text, bearing);

  it('ARRAYRECT: rows, columns and their spacings make the copies of every cell but the first', async () => {
    const { modified } = await drive('arrayrect', [type('2'), type('3'), type('5'), type('10')], all());
    const [[name, handles, op]] = kernels(modified) as [[string, string[], { op: string; matrices: number[][] }]];
    expect(name).toBe('array');
    expect(handles.sort()).toEqual(['1', '2', '3']);
    expect(op.op).toBe('copies');
    expect(op.matrices.map((m) => [m[4], m[5]])).toEqual([[10, 0], [20, 0], [0, 5], [10, 5], [20, 5]]);
  });

  it('ARRAYPOLAR: a centre, the items and a whole turn, rotating them', async () => {
    const { modified } = await drive('arraypolar', [(s) => s.pick([X + 10, Y + 10], where), type('4'), (s) => s.enter(), (s) => s.enter()], all());
    const [[, , op]] = kernels(modified) as [[string, string[], { op: string; matrices: number[][] }]];
    expect(op.op).toBe('copies');
    expect(op.matrices).toHaveLength(3);
  });

  it('ARRAYPATH: the path is picked, then the base point and the item count; the path comes first', async () => {
    const selection = new SelectionSet();
    selection.pick([X, Y + 1.5], where);
    const { modified } = await drive('arraypath', [(s) => s.pick([X + 2, Y], where), (s) => s.pick([X + 10, Y + 10], where), type('3'), (s) => s.enter()], selection);
    expect(kernels(modified)).toEqual([['array', ['1', '2'], { op: 'arrayPath', count: 3, spacing: null, align: true, base: [X + 10, Y + 10] }]]);
  });

  it('EXTRUDE: a height, or two points whose distance it is; one below 0 goes down', async () => {
    const { modified } = await drive('extrude', [type('2,5')], all());
    const [[name, handles, op]] = kernels(modified) as [[string, string[], unknown]];
    expect([name, handles.sort(), op]).toEqual(['extrude', ['1', '2', '3'], { op: 'extrude', height: 2.5 }]);
    const down = await drive('extrude', [type('-1')], all());
    expect((kernels(down.modified) as unknown[][])[0][2]).toEqual({ op: 'extrude', height: -1 });
    const measured = await drive('extrude', [(s) => s.pick([X + 10, Y + 10], where), (s) => s.pick([X + 13, Y + 14], where)], all());
    expect((kernels(measured.modified) as unknown[][])[0][2]).toEqual({ op: 'extrude', height: 5 });
  });

  it('CHAMFER: two distances, then two lines', async () => {
    const { modified } = await drive('chamfer', [type('D'), type('1'), type('2'), (s) => s.pick([X + 2, Y], where), (s) => s.pick([X, Y + 1.5], where)]);
    expect(kernels(modified)).toEqual([['chamfer', ['1', '2'], { op: 'chamfer', picks: [[X + 2, Y], [X, Y + 1.5]], d1: 1, d2: 2, trim: true }]]);
  });

  it('CHAMFER: Angle takes the second distance from the first and the angle; Trim off keeps the lines', async () => {
    const { modified } = await drive('chamfer', [type('A'), type('2'), type('45'), type('T'), type('N'), (s) => s.pick([X + 2, Y], where), (s) => s.pick([X, Y + 1.5], where)]);
    const [[, , op]] = kernels(modified) as [[string, string[], { d1: number; d2: number; trim: boolean }]];
    expect(op.d1).toBe(2);
    expect(op.d2).toBeCloseTo(2, 9);
    expect(op.trim).toBe(false);
  });

  it('CHAMFER: Polyline takes the selected polylines', async () => {
    const { modified } = await drive('chamfer', [type('D'), type('1'), type('1'), type('P'), (s) => s.pick([X + 2, Y], where), (s) => s.enter()]);
    expect(kernels(modified)).toEqual([['chamfer', ['1'], { op: 'chamferPolyline', d1: 1, d2: 1 }]]);
  });

  it('STRETCH: the objects, a crossing window, then a base point and a second point', async () => {
    const { modified } = await drive('stretch', [(s) => s.pick([X + 10, Y + 10], where), (s) => s.pick([X + 12, Y + 12], where), (s) => s.pick([X + 20, Y], where), type('@0,2')], all());
    const [[name, handles, op]] = kernels(modified) as [[string, string[], { op: string; window: number[][]; by: number[] }]];
    expect(name).toBe('stretch');
    expect(handles.sort()).toEqual(['1', '2', '3']);
    expect(op.window).toEqual([[X + 10, Y + 10], [X + 12, Y + 10], [X + 12, Y + 12], [X + 10, Y + 12]]);
    expect(op.by).toEqual([0, 2]);
  });

  it('LENGTHEN: Delta, its value, then objects until Enter', async () => {
    const { modified } = await drive('lengthen', [type('DE'), type('2'), (s) => s.pick([X + 3.5, Y], where), (s) => s.enter()]);
    expect(kernels(modified)).toEqual([['lengthen', ['1'], { op: 'lengthen', mode: 'delta', value: 2, angle: false, pick: [X + 3.5, Y], to: null }]]);
  });

  it('LENGTHEN: Percent', async () => {
    const { modified } = await drive('lengthen', [type('P'), type('150'), (s) => s.pick([X + 3.5, Y], where), (s) => s.enter()]);
    expect(kernels(modified)[0][2]).toMatchObject({ mode: 'percent', value: 150 });
  });

  it('LENGTHEN: Dynamic asks the new end per object', async () => {
    const { modified } = await drive('lengthen', [type('DY'), (s) => s.pick([X + 3.5, Y], where), (s) => s.pick([X + 7, Y + 1], where), (s) => s.enter()]);
    expect(kernels(modified)[0][2]).toMatchObject({ mode: 'dynamic', to: [X + 7, Y + 1] });
  });

  it('REVERSE: the selection', async () => {
    const { modified } = await drive('reverse', [], all());
    expect(kernels(modified).map(([name, , op]) => [name, op])).toEqual([['reverse', { op: 'reverse' }]]);
  });

  it('ALIGN: one pair moves; two pairs ask whether to scale', async () => {
    const selection = new SelectionSet();
    selection.pick([X + 2, Y], where);
    const one = await drive('align', [(s) => s.pick([X + 10, Y + 10], where), (s) => s.pick([X + 15, Y + 10], where), (s) => s.enter()], selection);
    expect(one.modified).toEqual([['align', [{ handle: '1', cell: 4 }], { kind: 'transform', matrix: [1, 0, 0, 1, 5, 0], copy: false }]]);
    const again = new SelectionSet();
    again.pick([X + 2, Y], where);
    const two = await drive('align', [(s) => s.pick([X + 10, Y + 10], where), (s) => s.pick([X + 10, Y + 10], where), (s) => s.pick([X + 20, Y + 10], where), (s) => s.pick([X + 10, Y + 30], where), (s) => s.enter(), (s) => s.type('Y', bearing)], again);
    const [[, , change]] = two.modified;
    expect(change.kind).toBe('transform');
    // 10 along x onto 20 along y: a quarter turn, scaled by two.
    if (change.kind === 'transform') {
      expect(change.matrix[0]).toBeCloseTo(0, 9);
      expect(change.matrix[1]).toBeCloseTo(2, 9);
    }
  });

  it('DIVIDE: an object and the number of parts', async () => {
    const { modified } = await drive('divide', [(s) => s.pick([X + 2, Y], where), type('4')]);
    expect(kernels(modified)).toEqual([['divide', ['1'], { op: 'divide', parts: 4 }]]);
  });

  it('MEASURE: an object, the pick end and the length', async () => {
    const { modified } = await drive('measure', [(s) => s.pick([X + 3.5, Y], where), type('1')]);
    expect(kernels(modified)).toEqual([['measure', ['1'], { op: 'measure', length: 1, pick: [X + 3.5, Y] }]]);
  });

  it('OVERKILL: the selection; Ignore on disregards the general properties', async () => {
    const kept = await drive('overkill', [(s) => s.enter()], all());
    expect(kernels(kept.modified)[0][2]).toEqual({ op: 'overkill', tolerance: 1e-6, ignore: [] });
    const ignoring = await drive('overkill', [type('Y')], all());
    expect((kernels(ignoring.modified)[0][2] as unknown as { ignore: string[] }).ignore).toContain('layer');
  });

  it('has the commands, with AutoCAD\'s aliases', () => {
    const commands = MODIFY_COMMANDS.map((c) => [c.id, c.aliases]);
    for (const entry of [['array', ['AR']], ['chamfer', ['CHA']], ['stretch', ['S']], ['lengthen', ['LEN']], ['align', ['AL']], ['divide', ['DIV']], ['measure', ['ME']]]) expect(commands).toContainEqual(entry);
    for (const id of ['arrayrect', 'arraypolar', 'arraypath', 'reverse', 'overkill']) expect(MODIFY_COMMANDS.some((c) => c.id === id)).toBe(true);
  });
});

describe('styles PRD D44: Pythagoras\' extend, trim and connect commands', () => {
  const where = context();
  const kernels = (modified: [string, SelectedEntity[], Modification][]) =>
    modified.map(([name, entities, change]) => [name, entities.map((e) => e.handle), change.kind === 'kernel' ? change.op : change]);
  const type = (text: string) => (s: CommandSession) => s.type(text, bearing);

  // Extend (#804 D4, D18 to D20): the object, then the end (any click takes the nearer end), then the end follows the carrier.
  it('lengthenLine: the object, its end, then the new end held to the line; Enter places it, and the kernel gets the change', async () => {
    const { modified } = await drive('lengthenLine', [
      (s) => s.pick([X + 3.5, Y], where),
      (s) => s.pick([X + 3.9, Y], where),
      (s) => s.pick([X + 7, Y + 1], where),
      (s) => expect(s.enter()).toBe(true),
      (s) => s.enter(),
    ]);
    const [[name, handles, op]] = kernels(modified) as [[string, string[], { value: number }]];
    expect([name, handles]).toEqual(['lengthenLine', ['1']]);
    expect(op).toMatchObject({ op: 'lengthen', mode: 'delta', angle: false, pick: [X + 4, Y], to: null });
    expect(op.value).toBeCloseTo(3, 9);
  });

  it('SC12, SC13: a number typed once the end is chosen is the change, not the total', async () => {
    const run = async (text: string) => {
      const { modified } = await drive('lengthenLine', [(s) => s.pick([X + 3.5, Y], where), (s) => s.pick([X + 3.9, Y], where), type(text), (s) => s.enter()]);
      return kernels(modified)[0][2] as unknown as { value: number; pick: [number, number] };
    };
    expect((await run('2.5')).value).toBe(2.5);
    expect((await run('-1')).value).toBe(-1);
    expect((await run('2.5')).pick).toEqual([X + 4, Y]);
  });

  it('a click elsewhere on the object takes the nearer end', async () => {
    const { modified } = await drive('lengthenLine', [(s) => s.pick([X + 3.5, Y], where), (s) => s.pick([X + 0.5, Y], where), type('1'), (s) => s.enter()]);
    expect(kernels(modified)[0][2]).toMatchObject({ op: 'lengthen', pick: [X, Y], value: 1 });
  });

  it('SC14, SC15: the boxes of a held end, Δ and L, follow each other', async () => {
    const seen: { held: boolean; delta: number; total: number; near: [number, number]; far: [number, number]; fields: string[] }[] = [];
    const read = (s: CommandSession) => {
      const panel = s.panel()!;
      seen.push({
        held: panel.held,
        delta: panel.fields.find((f) => f.field === 'delta')!.value,
        total: panel.fields.find((f) => f.field === 'total')!.value,
        near: [...panel.near] as [number, number],
        far: [...panel.far] as [number, number],
        fields: panel.fields.map((f) => f.field),
      });
    };
    const { modified } = await drive('lengthenLine', [
      (s) => s.pick([X + 3.5, Y], where),
      (s) => s.pick([X + 3.9, Y], where),
      (s) => {
        s.hover([X + 5, Y + 0.5], where);
        read(s);
        s.pick([X + 5, Y + 0.5], where);
        read(s);
        expect(s.typePanel('delta', '2')).toBe(true);
        read(s);
        expect(s.typePanel('total', '9')).toBe(true);
        read(s);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.enter(),
    ]);
    expect(seen.map((p) => p.held)).toEqual([false, true, true, true]);
    expect(seen[0].fields).toEqual(['delta', 'total']);
    expect(seen[0].delta).toBeCloseTo(1, 9);
    expect(seen[0].total).toBeCloseTo(5, 9);
    expect(seen[0].near).toEqual([X + 4, Y]);
    expect(seen[0].far).toEqual([X, Y]);
    expect([seen[2].delta, seen[2].total]).toEqual([expect.closeTo(2, 9), expect.closeTo(6, 9)]);
    expect([seen[3].delta, seen[3].total]).toEqual([expect.closeTo(5, 9), expect.closeTo(9, 9)]);
    expect((kernels(modified)[0][2] as unknown as { value: number }).value).toBeCloseTo(5, 9);
  });

  it('D18: Ctrl or Alt at the click changes nothing', async () => {
    const run = async (keys: { ctrl?: boolean; alt?: boolean }) => {
      const { modified } = await drive('lengthenLine', [
        (s) => s.pick([X + 3.5, Y], where),
        (s) => s.pick([X + 3.9, Y], where),
        (s) => s.pick([X + 7, Y], where, keys),
        (s) => s.enter(),
        (s) => s.enter(),
      ]);
      return kernels(modified);
    };
    const plain = await run({});
    expect(plain).toHaveLength(1);
    expect(await run({ ctrl: true })).toEqual(plain);
    expect(await run({ alt: true })).toEqual(plain);
  });

  describe('extendSelected and trimSelected: the selection, then the boundary', () => {
    const selected = (): SelectionSet => {
      const selection = new SelectionSet();
      selection.pick([X + 2, Y], where);
      return selection;
    };
    const boundary = expect.objectContaining({ kind: 'line' });

    it('trims to the boundary', async () => {
      const { modified } = await drive('trimSelected', [(s) => s.pick([X, Y + 1.5], where)], selected());
      expect(kernels(modified)).toEqual([['trimSelected', ['1'], { op: 'reach', mode: 'trim', boundary }]]);
    });

    it('extends to it, and sends the boundary along for its height (leftovers PRD D2)', async () => {
      const { modified } = await drive('extendSelected', [(s) => s.pick([X, Y + 1.5], where)], selected());
      expect(kernels(modified)).toEqual([['extendSelected', ['1', '2'], { op: 'reach', mode: 'extend', boundary, pick: [X, Y + 1.5], onto: '2' }]]);
    });

    it('with Shift, or Own slopes first, each line keeps its slope', async () => {
      const own = [['extendSelected', ['1'], { op: 'reach', mode: 'extend', boundary }]];
      const shifted = await drive('extendSelected', [(s) => s.pick([X, Y + 1.5], where, { shift: true })], selected());
      expect(kernels(shifted.modified)).toEqual(own);
      const chosen = await drive('extendSelected', [(s) => s.type('O', bearing), (s) => s.enter(), (s) => s.pick([X, Y + 1.5], where)], selected());
      expect(kernels(chosen.modified)).toEqual(own);
    });
  });

  it('connectTrim: Shift, or Own slopes first, keeps each line’s slope, and goes with Both (leftovers PRD D2)', async () => {
    const op = async (...steps: ((s: CommandSession) => void)[]) =>
      kernels((await drive('connectTrim', [(s) => s.pick([X + 3.5, Y], where), ...steps, (s) => s.enter()])).modified)[0][2];
    expect(await op((s) => s.pick([X, Y + 2], where, { shift: true }))).toMatchObject({ ownSlopes: true, both: false });
    expect(await op((s) => s.pick([X, Y + 2], where, { shift: true, double: true }))).toMatchObject({ ownSlopes: true, both: true });
    expect(await op((s) => s.type('O', bearing), (s) => s.enter(), (s) => s.type('B', bearing), (s) => s.enter(), (s) => s.pick([X, Y + 2], where))).toMatchObject({ ownSlopes: true, both: true });
  });

  it('connectTrim: a line, then an object, until Enter; both objects go to the kernel', async () => {
    const { modified } = await drive('connectTrim', [(s) => s.pick([X + 3.5, Y], where), (s) => s.pick([X, Y + 2], where), (s) => s.enter()]);
    expect(kernels(modified)).toEqual([['connectTrim', ['1', '2'], { op: 'connect', picks: [[X + 3.5, Y], [X, Y + 2]], boundary: expect.objectContaining({ kind: 'line' }), both: false }]]);
  });

  it('connectTrim: a double-click on the object brings both to the meeting point, and the command repeats', async () => {
    const { modified } = await drive('connectTrim', [
      (s) => s.pick([X + 3.5, Y], where),
      (s) => s.pick([X, Y + 2], where, { double: true }),
      (s) => s.pick([X + 3.5, Y], where),
      (s) => s.pick([X, Y + 2], where),
      (s) => s.enter(),
    ]);
    expect(kernels(modified).map(([, handles, op]) => [handles, (op as { both: boolean }).both])).toEqual([[['1', '2'], true], [['1', '2'], false]]);
  });

  it('connectTrim: a mouse’s double-click, which is two clicks and then a marked one, does the last connection again with both (leftovers PRD D40)', async () => {
    const at: [number, number] = [X, Y + 2];
    const double: ((s: CommandSession) => void)[] = [(s) => s.pick(at, where), (s) => s.pick(at, where), (s) => s.pick(at, where, { double: true })];
    const ops = async (...steps: ((s: CommandSession) => void)[]) => kernels((await drive('connectTrim', [...steps, (s) => s.enter()])).modified).map(([, handles, op]) => [handles, op]);
    const first = (s: CommandSession): void => s.pick([X + 3.5, Y], where);
    const single = { op: 'connect', picks: [[X + 3.5, Y], at], boundary: expect.objectContaining({ kind: 'line' }), both: false };

    expect(await ops(first, ...double)).toEqual([[['1', '2'], single], [['1', '2'], { ...single, both: true, again: true }]]);
    // Shift is on the click, not on the marked pick that follows it.
    expect(await ops(first, (s) => s.pick(at, where, { shift: true }), ...double.slice(1))).toEqual([
      [['1', '2'], { ...single, ownSlopes: true }],
      [['1', '2'], { ...single, ownSlopes: true, both: true, again: true }],
    ]);
    // It repeats: the next pair is a connection of its own, and a click alone stays a click.
    expect(await ops(first, ...double, first, (s) => s.pick(at, where))).toHaveLength(3);
    // With Both chosen first there is nothing left to bring.
    expect(await ops(first, typed('B'), ...double)).toEqual([[['1', '2'], { ...single, both: true }]]);
  });

  it('connectTrim: Both, typed or tapped (S3), brings the next object to the meeting point as a double-click does', async () => {
    const { modified } = await drive('connectTrim', [
      (s) => s.pick([X + 3.5, Y], where),
      typed('B'),
      (s) => s.pick([X, Y + 2], where),
      (s) => s.enter(),
    ]);
    expect(kernels(modified).map(([, handles, op]) => [handles, (op as { both: boolean }).both])).toEqual([[['1', '2'], true]]);
  });

  it('are in the registry beside the others', () => {
    for (const id of ['lengthenLine', 'extendSelected', 'trimSelected', 'connectTrim']) expect(MODIFY_COMMANDS.some((c) => c.id === id && c.group === 'modify'), id).toBe(true);
  });
});

// #804: the four tools on shapes with ends, circles and polylines, driven as the page drives them (docs/mercator_line_tools_PRD.md).

const lineOf = (x0: number, y0: number, x1: number, y1: number): Line => {
  const result = new Line();
  result.startPoint = new XYZ(x0, y0, 0);
  result.endPoint = new XYZ(x1, y1, 0);
  return result;
};
const circleOf = (x: number, y: number, r: number): Circle => {
  const result = new Circle();
  result.center = new XYZ(x, y, 0);
  result.radius = r;
  return result;
};
const arcOfAngles = (x: number, y: number, r: number, start: number, end: number): Arc => {
  const result = new Arc();
  result.center = new XYZ(x, y, 0);
  result.radius = r;
  result.startAngle = start;
  result.endAngle = end;
  return result;
};
const polylineOf = (points: [number, number][], closed = false): LwPolyline => {
  const result = new LwPolyline();
  result.vertices = points.map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  result.isClosed = closed;
  return result;
};
const pointOf = (x: number, y: number): Point => {
  const result = new Point();
  result.location = new XYZ(x, y, 0);
  return result;
};

/** A cell of entities by id. */
function worldOf(entities: readonly (readonly [string, Entity])[]): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  for (const [, entity] of entities) {
    entity.layer = layer;
    entity.owner = model;
    model.entities.push(entity);
  }
  return cellOf(document, entities);
}

type Kernel = [string, string[], { op: string; boundary: unknown; pick: unknown; places: unknown }];
const kernels = (modified: [string, SelectedEntity[], Modification][]) =>
  modified.map(([name, entities, change]) => [name, entities.map((e) => e.handle), change.kind === 'kernel' ? change.op : change]);

describe('#804: Connect on circles, polylines and points', () => {
  it('SC8: a POINT picked first is taken as the first object, with the second', async () => {
    const c = worldOf([['p', pointOf(3, 4)], ['2', lineOf(0, 0, 10, 0)]]);
    const { modified } = await drive('connectTrim', [(s) => s.pick([3, 4], c), (s) => s.pick([8, 0], c), (s) => s.enter()]);
    expect(kernels(modified)).toEqual([['connectTrim', ['p', '2'], expect.objectContaining({ op: 'connect', both: false })]]);
  });

  it('a closed first object is refused with a message that points to Remove slice', async () => {
    const c = worldOf([['c', circleOf(0, 0, 5)], ['2', lineOf(10, -5, 10, 5)]]);
    const { modified } = await drive('connectTrim', [(s) => s.pick([5, 0], c), (s) => s.enter()]);
    expect(modified).toEqual([]);
  });

  it('a polyline as the second object: the kernel gets the clicked segment\'s carrier', async () => {
    const c = worldOf([['1', lineOf(0, 0, 4, 0)], ['b', polylineOf([[10, -5], [10, 5], [20, 5]])]]);
    const { modified } = await drive('connectTrim', [(s) => s.pick([3.5, 0], c), (s) => s.pick([10, 3], c), (s) => s.enter()]);
    const [[, handles, op]] = kernels(modified) as Kernel[];
    expect(handles).toEqual(['1', 'b']);
    expect(op.boundary).toEqual({ kind: 'line', a: [10, -5], b: [10, 5] });
  });
});

describe('#804: Extend on polylines and arcs (SC16, SC17)', () => {
  it('SC17: the end of a polyline is chosen by the click, and the change reaches the kernel with that end', async () => {
    const c = worldOf([['p', polylineOf([[0, 0], [10, 0], [10, 5]])]]);
    const { modified } = await drive('lengthenLine', [(s) => s.pick([5, 0], c), (s) => s.pick([10, 4.5], c), typedAt('2'), (s) => s.enter()]);
    expect(kernels(modified)[0][2]).toMatchObject({ op: 'lengthen', mode: 'delta', value: 2, pick: [10, 5] });
  });

  it('the held end of a polyline shows the whole length: L is the new total', async () => {
    const c = worldOf([['p', polylineOf([[0, 0], [10, 0], [10, 5]])]]);
    let total = 0;
    await drive('lengthenLine', [
      (s) => s.pick([5, 0], c),
      (s) => s.pick([10, 4.5], c),
      (s) => {
        s.pick([10, 6], c);
        s.typePanel('delta', '2');
        total = s.panel()!.fields.find((f) => f.field === 'total')!.value;
        s.escape();
      },
    ]);
    expect(total).toBeCloseTo(17, 9);
  });

  it('SC16: an arc takes a change in length along its curve, at the end the click chose', async () => {
    const c = worldOf([['a', arcOfAngles(0, 0, 10, 0, Math.PI / 2)]]);
    const { modified } = await drive('lengthenLine', [(s) => s.pick([10 * Math.cos(Math.PI / 4), 10 * Math.sin(Math.PI / 4)], c), (s) => s.pick([10, -0.1], c), typedAt('1.5'), (s) => s.enter()]);
    expect(kernels(modified)[0][2]).toMatchObject({ op: 'lengthen', mode: 'delta' });
    expect((kernels(modified)[0][2] as unknown as { value: number }).value).toBeCloseTo(1.5, 9);
    const op = kernels(modified)[0][2] as unknown as { pick: [number, number] };
    expect(op.pick[0]).toBeCloseTo(10, 6);
    expect(op.pick[1]).toBeCloseTo(0, 6);
  });

  it('a circle and a closed polyline are refused', async () => {
    const c = worldOf([['c', circleOf(0, 0, 5)]]);
    const { modified } = await drive('lengthenLine', [(s) => s.pick([5, 0], c), (s) => s.enter()]);
    expect(modified).toEqual([]);
  });
});

describe('#804: Remove slice (SC19, SC20, SC22, SC23)', () => {
  it('SC20: two spots held on the object, their distances typed, are two places', async () => {
    const c = worldOf([['1', lineOf(0, 0, 10, 0)]]);
    const { modified } = await drive('removeSlice', [
      (s) => s.pick([5, 0], c),
      (s) => {
        s.pick([2, 0], c);
        expect(s.typePanel('near', '3')).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => {
        s.pick([8, 0], c);
        expect(s.typePanel('near', '4')).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.enter(),
    ]);
    const [[name, handles, op]] = kernels(modified) as Kernel[];
    expect([name, handles]).toEqual(['removeSlice', ['1']]);
    expect(op.op).toBe('removeSlice');
    expect(op.pick).toEqual([5, 0]);
    const places = op.places as { kind: string; point: [number, number] }[];
    expect(places.map((p) => p.kind)).toEqual(['point', 'point']);
    expect(places[0].point[0]).toBeCloseTo(3, 9);
    expect(places[1].point[0]).toBeCloseTo(6, 9);
  });

  it('SC19: a click on another shape is where the object crosses it; a well-known point is a point', async () => {
    const c = worldOf([['1', lineOf(0, 0, 10, 0)], ['2', lineOf(4, -5, 4, 5)], ['3', lineOf(8, -5, 8, 5)]]);
    const { modified } = await drive('removeSlice', [
      (s) => s.pick([6, 0], c),
      (s) => {
        s.pick([4, 3], c);
        expect(s.enter()).toBe(true);
      },
      (s) => s.pick([8, 0], c),
      (s) => s.enter(),
    ]);
    const [[, , op]] = kernels(modified) as Kernel[];
    const places = op.places as { kind: string; curve?: unknown; pick?: [number, number]; point?: [number, number] }[];
    expect(places[0]).toMatchObject({ kind: 'curve', curve: { kind: 'line' } });
    expect(places[0].pick![0]).toBeCloseTo(4, 9);
    expect(places[1]).toMatchObject({ kind: 'point' });
    expect(places[1].point).toEqual([8, 0]);
  });

  it('SC23: a typed coordinate is a place', async () => {
    const c = worldOf([['1', lineOf(0, 0, 10, 0)]]);
    const { modified } = await drive('removeSlice', [(s) => s.pick([5, 0], c), typedAt('2,5'), typedAt('8,-3'), (s) => s.enter()]);
    const [[, , op]] = kernels(modified) as Kernel[];
    expect((op.places as { point: number[] }[]).map((p) => p.point)).toEqual([[2, 5], [8, -3]]);
  });

  it('SC22: a circle is the object, and the places are the same two kinds', async () => {
    const c = worldOf([['c', circleOf(0, 0, 10)]]);
    const { modified } = await drive('removeSlice', [(s) => s.pick([7.07, 7.07], c), typedAt('10,0'), typedAt('0,10'), (s) => s.enter()]);
    const [[name, handles, op]] = kernels(modified) as Kernel[];
    expect([name, handles, op.op]).toEqual(['removeSlice', ['c'], 'removeSlice']);
    expect((op.pick as [number, number])[0]).toBeCloseTo(7.07, 1);
  });
});

describe('#804: Split (SC24 to SC27)', () => {
  it('an open object takes one place and the command repeats', async () => {
    const c = worldOf([['1', lineOf(0, 0, 10, 0)]]);
    const { modified } = await drive('split', [(s) => s.pick([7, 0], c), typedAt('4,0'), (s) => s.pick([7, 0], c), typedAt('6,0'), (s) => s.enter()]);
    expect(kernels(modified).map(([name, , op]) => [name, (op as unknown as { places: unknown[] }).places.length])).toEqual([['split', 1], ['split', 1]]);
  });

  it('SC28: in linked mode the op asks for a shared node at the cut; free mode does not', async () => {
    const c = worldOf([['1', lineOf(0, 0, 10, 0)]]);
    const linked = await drive('split', [(s) => s.pick([7, 0], c), typedAt('4,0'), (s) => s.enter()]);
    expect(kernels(linked.modified).map(([, , op]) => (op as { link?: boolean }).link)).toEqual([true]);
    const free = await drive('split', [
      (s) => {
        s.linkMode = false;
        s.pick([7, 0], c);
      },
      typedAt('4,0'),
      (s) => s.enter(),
    ]);
    expect(kernels(free.modified).map(([, , op]) => (op as { link?: boolean }).link)).toEqual([false]);
  });

  it('SC25: a spot held 4.20 from an end', async () => {
    const c = worldOf([['1', lineOf(0, 0, 10, 0)]]);
    const { modified } = await drive('split', [
      (s) => s.pick([7, 0], c),
      (s) => {
        s.pick([2, 0], c);
        expect(s.typePanel('near', '4,2')).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.enter(),
    ]);
    const [[, , op]] = kernels(modified) as Kernel[];
    expect(((op.places as { point: number[] }[])[0]).point[0]).toBeCloseTo(4.2, 9);
  });

  it('SC27: a circle and a closed polyline ask a second place', async () => {
    for (const [entity, pick] of [[circleOf(0, 0, 5), [5, 0]], [polylineOf([[0, 0], [10, 0], [10, 10], [0, 10]], true), [5, 0]]] as const) {
      const c = worldOf([['x', entity]]);
      const { modified } = await drive('split', [(s) => s.pick([...pick], c), typedAt('5,0'), typedAt('0,5'), (s) => s.enter()]);
      expect(((kernels(modified)[0][2] as unknown as { places: unknown[] }).places)).toHaveLength(2);
    }
  });

  it('is in the registry beside the other three, with no aliases', () => {
    for (const id of ['removeSlice', 'split']) {
      const command = MODIFY_COMMANDS.find((c) => c.id === id);
      expect(command?.group, id).toBe('modify');
      expect(command?.aliases, id).toEqual([]);
    }
  });

  it('S2: a click at a point prompt says which shape it snapped to', async () => {
    const c = worldOf([['1', lineOf(0, 0, 10, 0)], ['2', lineOf(4, -5, 4, 5)]]);
    let seen = null as { id: string | null; kind: string } | null;
    // Through the session's own io: the shape travels with the answer.
    const host = { draw: () => undefined, modify: () => undefined, undo: () => undefined, changed: () => undefined, last: null, selection: new SelectionSet() } as CommandHost;
    const session = new CommandSession('probe', async (io) => {
      await io.point({ prompt: 'probe' });
      const snap = io.snapped?.() ?? null;
      seen = snap === null ? null : { id: snap.id, kind: snap.kind };
    }, host);
    await settle();
    session.pick([4, 3], c);
    session.enter();
    await session.ended;
    expect(seen).toEqual({ id: '2', kind: 'nearest' });
  });
});

function typedAt(text: string) {
  return (s: CommandSession) => expect(s.type(text, bearing), text).toBe(true);
}
