import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, LwPolyline, LwPolylineVertex, XY, XYZ } from '@mintplayer/mercator-cad';
import { CommandRegistry } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { annotateOf, driveAnnotation } from './annotation-drive.testing';
import { BLOCK_COMMANDS } from './block-commands';
import { cell, cellOf, typed } from './command-drive.testing';
import { DIMENSION_COMMANDS, typedNumbersChange, type DimStyleDialogAnswer } from './dimension-commands';
import { mergeOverrides, type OverridesDialogData } from './dimension-plans';
import { paperStyle } from '../../annotate/src/test-support';
import type { DimensionDraft, DimensionOp } from './dimension-ops';
import { DRAFTING_COMMANDS } from './drafting-commands';
import { LEADER_COMMANDS } from './leader-commands';
import { MODIFY_COMMANDS } from './modify-commands';
import { NODE_COMMANDS } from './node-commands';
import { ORGANISE_COMMANDS } from './organise-commands';
import { PARCEL_COMMANDS } from './parcel-commands';
import { POINT_COMMANDS } from './point-commands';
import { SELECTION_COMMANDS } from './selection-commands';
import { SURVEY_COMMANDS } from './survey-commands';
import { TABLE_COMMANDS } from './table-commands';
import { TEXT_STYLE_COMMANDS } from './text-style-commands';

// The dimension commands (annotation PRD D4, D5, D6, M10, M12): their prompts, and the ops they hand the worker. Invented drawings.

const run = (id: string) => DIMENSION_COMMANDS.find((c) => c.id === id)!.run;

const dimOp = (change: Parameters<typeof annotateOf>[0]): DimensionOp => {
  const op = annotateOf(change);
  if (op.kind !== 'dimension') throw new Error('not a dimension op');
  return op.op;
};

const created = (change: Parameters<typeof annotateOf>[0]) => {
  const op = dimOp(change);
  if (op.op !== 'create') throw new Error(`not a create: ${op.op}`);
  return op.items;
};

describe('the lists of commands', () => {
  it('give every name to one command, with the other lists too', () => {
    const lists = [DRAFTING_COMMANDS, MODIFY_COMMANDS, SELECTION_COMMANDS, ORGANISE_COMMANDS, NODE_COMMANDS, POINT_COMMANDS, SURVEY_COMMANDS, PARCEL_COMMANDS, BLOCK_COMMANDS, TEXT_STYLE_COMMANDS, DIMENSION_COMMANDS, LEADER_COMMANDS, TABLE_COMMANDS];
    expect(() => new CommandRegistry(lists.flat())).not.toThrow();
    expect(DIMENSION_COMMANDS.map((c) => c.id)).toContain('dimAligned');
    expect(new Set(DIMENSION_COMMANDS.map((c) => c.group))).toEqual(new Set(['annotate']));
  });
});

describe('DIMALIGNED and DIMLINEAR (D5)', () => {
  it('makes an aligned dimension between two points with the line through the third', async () => {
    const { modified, asked } = await driveAnnotation(run('dimAligned'), [typed('0,0'), typed('30,40'), typed('10,10')]);
    expect(asked).toEqual(['dimFirstPoint', 'dimSecondPoint', 'dimAlignedPosition']);
    const [item] = created(modified[0].change);
    expect(item.style).toBe('Plan');
    expect(item.draft.kind).toBe('aligned');
    // The measured length, as group 42 holds it: 50 for a 3-4-5 triangle times ten.
    expect(item.draft.measurement).toBeCloseTo(50, 9);
    expect(item.draft.firstPoint).toEqual([0, 0, 0]);
    expect(item.draft.secondPoint).toEqual([30, 40, 0]);
    // The line passes through the third point: 10,10 is -2 across the line direction (0.6, 0.8): 10*-0.8 + 10*0.6 = -2.
    const across = (p: readonly number[]) => -0.8 * p[0] + 0.6 * p[1];
    expect(across(item.draft.definitionPoint)).toBeCloseTo(-2, 9);
    expect(item.association).toBeNull();
  });

  it('chooses horizontal or vertical by where the line goes, and the options force it', async () => {
    const above = await driveAnnotation(run('dimLinear'), [typed('0,0'), typed('10,4'), typed('5,12')]);
    expect(created(above.modified[0].change)[0].draft).toMatchObject({ kind: 'linear', rotation: 0, measurement: 10 });
    const beside = await driveAnnotation(run('dimLinear'), [typed('0,0'), typed('10,4'), typed('20,2')]);
    expect(created(beside.modified[0].change)[0].draft).toMatchObject({ rotation: Math.PI / 2 });
    expect(created(beside.modified[0].change)[0].draft.measurement).toBeCloseTo(4, 9);
    const forced = await driveAnnotation(run('dimLinear'), [typed('0,0'), typed('10,4'), typed('V'), typed('5,12')]);
    expect(created(forced.modified[0].change)[0].draft).toMatchObject({ rotation: Math.PI / 2 });
  });

  it('takes a typed text with the Text option', async () => {
    const { modified } = await driveAnnotation(run('dimAligned'), [typed('0,0'), typed('10,0'), typed('T'), typed('12,35 (deed)'), typed('5,3')]);
    expect(created(modified[0].change)[0].draft.text).toBe('12,35 (deed)');
  });

  it('makes the dimension follow the shapes the points were snapped to (D6)', async () => {
    const c = cell([[0, 0, 10, 0], [10, 0, 10, 8]]);
    const { modified } = await driveAnnotation(
      run('dimAligned'),
      [(s) => s.pick([0.01, 0.01], c), (s) => s.pick([10, 8], c), typed('3,-3')],
      { host: { shapes: { shape: (id) => (id === '1' ? { kind: 'line', a: [0, 0], b: [10, 0] } : id === '2' ? { kind: 'line', a: [10, 0], b: [10, 8] } : undefined) } } },
    );
    const [item] = created(modified[0].change);
    expect(item.association?.refs[0]).toMatchObject({ shape: '1', osnap: 1 });
    expect(item.association?.refs[1]).toMatchObject({ shape: '2', osnap: 1 });
  });

  it('says so when the page has no annotation host', async () => {
    const { modified, said } = await driveAnnotation(run('dimAligned'), [], { host: { dimStyles: () => [] } });
    expect(modified).toEqual([]);
    expect(said).toEqual(['annotationUnavailable']);
  });

  it('refuses two equal points', async () => {
    const { said, modified } = await driveAnnotation(run('dimAligned'), [typed('5,5'), typed('5,5')]);
    expect(said).toEqual(['dimSamePoints']);
    expect(modified).toEqual([]);
  });
});

describe('DIMBASELINE and DIMCONTINUE', () => {
  const base: DimensionDraft = {
    ...({} as DimensionDraft),
    kind: 'linear',
    rotation: 0,
    firstPoint: [0, 0, 0],
    secondPoint: [10, 0, 0],
    definitionPoint: [10, 5, 0],
    textMiddlePoint: [5, 5, 0],
  } as DimensionDraft;
  const last = { entity: { handle: 'd1', cell: 0 }, draft: base };

  it('steps the line out by the style\'s baseline spacing (7 mm at 1:500 is 3.5 m), from the first point', async () => {
    const { modified } = await driveAnnotation(run('dimBaseline'), [typed('25,0'), (s) => s.enter()], { host: { lastDimension: () => last } });
    expect(modified).toHaveLength(1);
    const [item] = created(modified[0].change);
    expect(item.draft.firstPoint).toEqual([0, 0, 0]);
    expect(item.draft.secondPoint).toEqual([25, 0, 0]);
    expect(item.draft.definitionPoint[1]).toBeCloseTo(5 + 3.5, 9);
    expect(item.draft.measurement).toBeCloseTo(25, 9);
  });

  it('goes on from the second point on the same line, dimension after dimension until Enter', async () => {
    const { modified } = await driveAnnotation(run('dimContinue'), [typed('25,0'), typed('40,0'), (s) => s.enter()], { host: { lastDimension: () => last } });
    expect(modified).toHaveLength(2);
    const [first] = created(modified[0].change);
    const [second] = created(modified[1].change);
    expect(first.draft.firstPoint).toEqual([10, 0, 0]);
    expect(first.draft.definitionPoint[1]).toBeCloseTo(5, 9);
    // The second link starts where the first ended.
    expect(second.draft.firstPoint).toEqual([25, 0, 0]);
    expect(second.draft.secondPoint).toEqual([40, 0, 0]);
  });
});

describe('the other kinds (M12)', () => {
  it('DIMRADIUS: a circle picked, then the text place; the references name the circle at its centre', async () => {
    const c = cell([], [[100, 100, 5]]);
    const { modified } = await driveAnnotation(run('dimRadius'), [(s) => s.pick([105, 100], c), typed('110,110')]);
    const [item] = created(modified[0].change);
    expect(item.draft).toMatchObject({ kind: 'radius', definitionPoint: [100, 100, 0], textUserDefined: true });
    expect(item.draft.measurement).toBeCloseTo(5, 9);
    expect(item.association?.refs[0]).toMatchObject({ shape: 'c1', osnap: 3 });
  });

  it('DIMDIAMETER: the measured length is twice the radius', async () => {
    const c = cell([], [[0, 0, 4]]);
    const { modified } = await driveAnnotation(run('dimDiameter'), [(s) => s.pick([4, 0], c), typed('9,9')]);
    expect(created(modified[0].change)[0].draft.measurement).toBeCloseTo(8, 9);
  });

  it('DIMRADIUS refuses a line', async () => {
    const c = cell([[0, 0, 10, 0]]);
    const { said, modified } = await driveAnnotation(run('dimRadius'), [(s) => s.pick([5, 0], c)]);
    expect(said).toEqual(['dimNeedsRound']);
    expect(modified).toEqual([]);
  });

  it('DIMANGULAR of a vertex and two points', async () => {
    const { modified } = await driveAnnotation(run('dimAngular'), [(s) => s.enter(), typed('0,0'), typed('10,0'), typed('0,10'), typed('6,6')]);
    const [item] = created(modified[0].change);
    expect(item.draft.kind).toBe('angular3');
    expect(item.draft.measurement).toBeCloseTo(Math.PI / 2, 9);
  });

  it('DIMORDINATE takes the axis from where the leader goes, or from the option', async () => {
    const x = await driveAnnotation(run('dimOrdinate'), [typed('3,4'), typed('3,12')]);
    expect(created(x.modified[0].change)[0].draft).toMatchObject({ kind: 'ordinate', ordinateX: true });
    const y = await driveAnnotation(run('dimOrdinate'), [typed('3,4'), typed('12,4')]);
    expect(created(y.modified[0].change)[0].draft).toMatchObject({ ordinateX: false });
    const forced = await driveAnnotation(run('dimOrdinate'), [typed('3,4'), typed('Y'), typed('3,12')]);
    expect(created(forced.modified[0].change)[0].draft).toMatchObject({ ordinateX: false });
  });

  it('DIMARC: an arc picked, then where the dimension arc goes; the length is the arc\'s', async () => {
    const document = new CadDocument();
    const layer = new Layer('0');
    document.layers.add(layer);
    const model = new BlockRecord(blockModelSpaceName);
    document.blockRecords.add(model);
    const arc = new (await import('@mintplayer/mercator-cad')).Arc();
    arc.center = new XYZ(0, 0, 0);
    arc.radius = 10;
    arc.startAngle = 0;
    arc.endAngle = Math.PI / 2;
    arc.layer = layer;
    arc.owner = model;
    model.entities.push(arc);
    const c = cellOf(document, [['a', arc]]);
    const { modified } = await driveAnnotation(run('dimArc'), [(s) => s.pick([10 * Math.cos(Math.PI / 4), 10 * Math.sin(Math.PI / 4)], c), typed('9,9')]);
    const [item] = created(modified[0].change);
    expect(item.draft.kind).toBe('arc');
    expect(item.draft.measurement).toBeCloseTo((10 * Math.PI) / 2, 6);
  });
});

describe('QDIM: a boundary at once (M10)', () => {
  it('puts an aligned dimension on every side of a polyline, outside, each following the polyline\'s corners', async () => {
    const document = new CadDocument();
    const layer = new Layer('0');
    document.layers.add(layer);
    const model = new BlockRecord(blockModelSpaceName);
    document.blockRecords.add(model);
    const ring = new LwPolyline();
    ring.vertices = [[0, 0], [20, 0], [20, 10], [0, 10]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
    ring.isClosed = true;
    ring.layer = layer;
    ring.owner = model;
    model.entities.push(ring);
    const c = cellOf(document, [['p1', ring]]);
    const line = { key: 'p1', closed: true, vertices: [[0, 0], [20, 0], [20, 10], [0, 10]].map(([x, y]) => ({ at: [x, y] as [number, number] })) };
    const { modified } = await driveAnnotation(run('quickDim'), [typed('2')], { select: [[[10, 0], c]], host: { boundary: () => line } });
    const items = created(modified[0].change);
    expect(items).toHaveLength(4);
    // A counter-clockwise ring has its outside on the right: the bottom side's line is below it.
    expect(items[0].draft.definitionPoint[1]).toBeCloseTo(-2, 9);
    expect(items.map((i) => i.draft.measurement)).toEqual([20, 10, 20, 10]);
    expect(items[0].association?.refs[0]).toMatchObject({ shape: 'p1', osnap: 1 });
  });
});

describe('the style dialog and the changes (D1, D4, D28)', () => {
  it('hands over the ops of the dialog as one command, with the fields as data and the scale for mm on paper', async () => {
    const answer: DimStyleDialogAnswer = { ops: [{ op: 'create', name: 'Detail', from: 'Plan', changes: { dimtxt: 0.0035 } }, { op: 'current', name: 'Detail' }] };
    const { modified, dialogs } = await driveAnnotation(run('dimStyle'), [(s) => s.submit(answer)]);
    expect(dialogs[0].dialog).toBe('dimStyles');
    const data = dialogs[0].data as { scale: number; fields: { key: string }[]; styles: unknown[] };
    expect(data.scale).toBe(500);
    expect(data.fields.map((f) => f.key)).toContain('dimtxt');
    expect(dimOp(modified[0].change)).toEqual({ op: 'styles', ops: answer.ops });
  });

  it('DIMTEXT: typed text, `<>` or Enter takes the measured value back', async () => {
    const c = cell([[0, 0, 10, 0]]);
    const typedText = await driveAnnotation(run('dimText'), [typed('12,35')], { select: [[[5, 0], c]] });
    expect(dimOp(typedText.modified[0].change)).toEqual({ op: 'change', change: { kind: 'text', text: '12,35' } });
    const measured = await driveAnnotation(run('dimText'), [typed('')], { select: [[[5, 0], c]] });
    expect(dimOp(measured.modified[0].change)).toEqual({ op: 'change', change: { kind: 'measured' } });
  });

  it('DIMTEDIT: a point moves the text, Home puts it back at its own place', async () => {
    const c = cell([[0, 0, 10, 0]]);
    const moved = await driveAnnotation(run('dimTextEdit'), [(s) => s.pick([5, 0], c), typed('4,7')]);
    expect(dimOp(moved.modified[0].change)).toEqual({ op: 'change', change: { kind: 'moveText', at: [4, 7] } });
    const home = await driveAnnotation(run('dimTextEdit'), [(s) => s.pick([5, 0], c), typed('H')]);
    expect(dimOp(home.modified[0].change)).toEqual({ op: 'change', change: { kind: 'resetText' } });
  });

  it('DIMFLIP turns one or both arrows', async () => {
    const c = cell([[0, 0, 10, 0]]);
    const both = await driveAnnotation(run('dimFlip'), [(s) => s.enter()], { select: [[[5, 0], c]] });
    expect(dimOp(both.modified[0].change)).toEqual({ op: 'change', change: { kind: 'flipArrows', which: 'both' } });
    const first = await driveAnnotation(run('dimFlip'), [typed('F')], { select: [[[5, 0], c]] });
    expect(dimOp(first.modified[0].change)).toEqual({ op: 'change', change: { kind: 'flipArrows', which: 1 } });
  });

  it('DIMDISASSOCIATE hands over the selection', async () => {
    const c = cell([[0, 0, 10, 0]]);
    const { modified } = await driveAnnotation(run('dimDissociate'), [], { select: [[[5, 0], c]] });
    expect(dimOp(modified[0].change)).toEqual({ op: 'dissociate' });
    expect(modified[0].entities).toEqual([{ handle: '1', cell: 0 }]);
  });

  it('DIMREASSOCIATE attaches the dimension to the shapes picked, point by point', async () => {
    const c = cell([[0, 0, 10, 0], [10, 0, 10, 8]]);
    const draft: DimensionDraft = { kind: 'aligned', firstPoint: [0, 0, 0], secondPoint: [10, 8, 0], definitionPoint: [0, 0, 0], textMiddlePoint: [0, 0, 0] } as unknown as DimensionDraft;
    const { modified } = await driveAnnotation(
      run('dimReassociate'),
      [(s) => s.pick([5, 0], c), (s) => s.pick([0.01, 0.01], c), (s) => s.pick([10, 8], c)],
      {
        host: { dimension: () => draft, shapes: { shape: (id) => (id === '1' ? { kind: 'line', a: [0, 0], b: [10, 0] } : { kind: 'line', a: [10, 0], b: [10, 8] }) } },
      },
    );
    const op = dimOp(modified[0].change);
    if (op.op !== 'associate') throw new Error('not an associate');
    expect(op.association.refs[0]).toMatchObject({ shape: '1' });
    expect(op.association.refs[1]).toMatchObject({ shape: '2' });
  });
});

describe('DIMREASSOCIATE for every kind (round 3)', () => {
  const shapes = { shape: (id: string) => (id === '1' ? ({ kind: 'line', a: [0, 0], b: [10, 0] } as const) : id === '2' ? ({ kind: 'line', a: [10, 0], b: [10, 8] } as const) : ({ kind: 'circle', center: [0, 0], radius: 5 } as const)) };

  it('asks the three points of an angle by their fields, in the order of the slots', async () => {
    const c = cell([[0, 0, 10, 0], [10, 0, 10, 8], [0, 0, 0, 12]]);
    const draft = { kind: 'angular3', firstPoint: [10, 0, 0], secondPoint: [0, 12, 0], angleVertex: [0, 0, 0], definitionPoint: [5, 5, 0], textMiddlePoint: [5, 5, 0] } as unknown as DimensionDraft;
    const { modified, asked } = await driveAnnotation(run('dimReassociate'), [(s) => s.pick([5, 0], c), (s) => s.pick([10, 0.01], c), (s) => s.pick([0, 11.99], c), (s) => s.pick([0.01, 0], c)], {
      host: { dimension: () => draft, shapes },
    });
    expect(asked).toEqual(['selectDimension', 'dimReassociate_firstPoint', 'dimReassociate_secondPoint', 'dimReassociate_angleVertex']);
    const op = dimOp(modified[0].change);
    if (op.op !== 'associate') throw new Error('not an associate');
    expect(op.association.refs.filter((r) => r !== null)).toHaveLength(3);
  });

  it('asks the one point a radius dimension follows, the point on the circle', async () => {
    const c = cell([[0, 0, 10, 0]], [[0, 0, 5]]);
    const draft = { kind: 'radius', definitionPoint: [0, 0, 0], angleVertex: [5, 0, 0], textMiddlePoint: [2, 0, 0] } as unknown as DimensionDraft;
    const { asked, modified } = await driveAnnotation(run('dimReassociate'), [(s) => s.pick([5, 0], c), (s) => s.pick([4.99, 0], c)], { host: { dimension: () => draft, shapes } });
    expect(asked.slice(1)).toEqual(['dimReassociate_angleVertex']);
    expect(modified).toHaveLength(1);
  });
});

describe('the overrides form and the typed numbers panel (round 4)', () => {
  const style = (extra: object) => ({ ...paperStyle(500), ...extra }) as ReturnType<typeof paperStyle>;

  it('DIMOVERRIDE gives the dialog the selection\'s style, what the dimensions hold and what differs between them', async () => {
    const c = cell([[0, 0, 10, 0], [0, 5, 10, 5]]);
    const held = [
      { name: 'Survey', style: style({}), overrides: { dimdec: 3, dimtxt: 1.25 } },
      { name: 'Survey', style: style({}), overrides: { dimdec: 3, dimtxt: 2 } },
    ];
    let at = 0;
    const { dialogs } = await driveAnnotation(run('dimOverride'), [(s) => s.enter(), (s) => s.submit({})], { select: [[[5, 0], c], [[5, 5], c]], host: { dimensionStyleOf: () => held[at++ % 2] } });
    const data = dialogs[0].data as OverridesDialogData;
    expect(data).toMatchObject({ styleName: 'Survey', count: 2, overrides: { dimdec: 3 }, varying: ['dimtxt'] });
    expect(data.style).not.toBeNull();
  });

  it('mergeOverrides: a variable only some dimensions hold is varying, none held gives none', () => {
    expect(mergeOverrides([{ dimdec: 2 }, {}])).toEqual({ overrides: {}, varying: ['dimdec'] });
    expect(mergeOverrides([])).toEqual({ overrides: {}, varying: [] });
    expect(mergeOverrides([{ dimdec: 2 }])).toEqual({ overrides: { dimdec: 2 }, varying: [] });
  });

  it('TYPEDNUMBERS opens the panel and asks nothing of it; an action is a modification of its own', async () => {
    const { modified, dialogs } = await driveAnnotation(run('typedNumbers'), [(s) => s.submit(null)], { host: {} });
    expect(modified).toHaveLength(0);
    expect(dialogs[0]).toMatchObject({ dialog: 'typedNumbers' });
    const action = typedNumbersChange({ mode: 'settle', ids: ['1A', '1B'] });
    expect(action?.entities.map((e) => e.handle)).toEqual(['1A', '1B']);
    expect(action?.change).toEqual({ kind: 'annotate', annotate: { kind: 'dimension', op: { op: 'typed', mode: 'settle' } } });
    expect(typedNumbersChange({ mode: 'measured', ids: [] })).toBeNull();
  });
});
