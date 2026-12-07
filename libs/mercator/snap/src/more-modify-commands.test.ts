import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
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

  it('lengthenLine: a line near an end, then the new end, held to the line', async () => {
    const { modified } = await drive('lengthenLine', [(s) => s.pick([X + 3.5, Y], where), (s) => s.pick([X + 7, Y + 1], where)]);
    expect(kernels(modified)).toEqual([['lengthenLine', ['1'], { op: 'lengthen', mode: 'dynamic', value: 0, angle: false, pick: [X + 3.5, Y], to: [X + 7, Y], copy: false }]]);
  });

  it('lengthenLine: a length typed is the new length from the other end', async () => {
    const { modified } = await drive('lengthenLine', [(s) => s.pick([X + 3.5, Y], where), (s) => s.hover([X + 7, Y], where), type('9')]);
    const op = kernels(modified)[0][2] as unknown as { to: [number, number] };
    expect(op.to[0]).toBeCloseTo(X + 9, 6);
    expect(op.to[1]).toBeCloseTo(Y, 6);
  });

  it('lengthenLine: Ctrl or Alt keeps the original and draws a copy', async () => {
    for (const keys of [{ ctrl: true }, { alt: true }]) {
      const { modified } = await drive('lengthenLine', [(s) => s.pick([X + 3.5, Y], where), (s) => s.pick([X + 7, Y], where, keys)]);
      expect(kernels(modified)[0][2]).toMatchObject({ op: 'lengthen', copy: true });
    }
  });

  it('extendSelected and trimSelected: the selection, then the boundary', async () => {
    for (const [id, mode] of [['extendSelected', 'extend'], ['trimSelected', 'trim']] as const) {
      const selection = new SelectionSet();
      selection.pick([X + 2, Y], where);
      const { modified } = await drive(id, [(s) => s.pick([X, Y + 1.5], where)], selection);
      expect(kernels(modified)).toEqual([[id, ['1'], { op: 'reach', mode, boundary: expect.objectContaining({ kind: 'line' }) }]]);
    }
  });

  it('connectTrim: a line, then an object, until Enter', async () => {
    const { modified } = await drive('connectTrim', [(s) => s.pick([X + 3.5, Y], where), (s) => s.pick([X, Y + 2], where), (s) => s.enter()]);
    expect(kernels(modified)).toEqual([['connectTrim', ['1'], { op: 'connect', picks: [[X + 3.5, Y], [X, Y + 2]], boundary: expect.objectContaining({ kind: 'line' }), both: false }]]);
  });

  it('connectTrim: a double-click on the object brings both to the meeting point, and the command repeats', async () => {
    const { modified } = await drive('connectTrim', [
      (s) => s.pick([X + 3.5, Y], where),
      (s) => s.pick([X, Y + 2], where, { double: true }),
      (s) => s.pick([X + 3.5, Y], where),
      (s) => s.pick([X, Y + 2], where),
      (s) => s.enter(),
    ]);
    expect(kernels(modified).map(([, handles, op]) => [handles, (op as { both: boolean }).both])).toEqual([[['1', '2'], true], [['1'], false]]);
  });

  it('are in the registry beside the others', () => {
    for (const id of ['lengthenLine', 'extendSelected', 'trimSelected', 'connectTrim']) expect(MODIFY_COMMANDS.some((c) => c.id === id && c.group === 'modify'), id).toBe(true);
  });
});
