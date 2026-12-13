import {
  BlockRecord,
  blockModelSpaceName,
  CadDocument,
  COMMENT_APP,
  Insert,
  Layer,
  LayerFlags,
  Line,
  Point,
  pointAttribute,
  readText,
  STYLE_APP,
  surveyPointInsert,
  surveyPointOf,
  writeKeyValues,
  writeText,
  XYZ,
  type Draft,
  type Entity,
  type PointLabelStyle,
  type SurveyPoint,
} from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, type CommandHost, type Modification } from './command-session';
import { commentOf, setComment } from './comments';
import { DRAFTING_COMMANDS } from './drafting-commands';
import { entityGrips, gripEdit } from './grips';
import { runKernel } from './kernel-edits';
import { MeasureTool, type MeasureContext } from './measure-tool';
import { POINT_COMMANDS, RENUMBER_DIALOG, type RenumberChoice } from './point-commands';
import { movePointTo, pointToSurveyPoint, symbolInsert, withSymbol } from './point-symbols';
import { EntityGeometry } from './primitives';
import { applyProperties, becomesSurveyPoint, matchesQuery, propertyValue, selectionProperties, type PropertyTables } from './properties';
import { SelectionSet, type SelectedEntity } from './selection';

// Survey points in the tools (docs/mercator_surveying_PRD.md D1, D5, D7): an INSERT whose attributes are its number, its
// height and its code.

const block = new BlockRecord('SURVEYPOINT');
const layers = { number: new Layer('Numbers'), height: new Layer('Heights'), code: new Layer('Codes') };
const style: PointLabelStyle = { height: 0.5, layers };
const survey = (data: Partial<SurveyPoint> = {}, at: readonly [number, number] = [100, 200]): Insert =>
  surveyPointInsert({ number: '12', code: 'gb', height: 7.5, ...data }, at, block, style);

function plain(z = 0, comment = ''): Point {
  const point = new Point();
  point.handle = 0x2a;
  point.location = new XYZ(10, 20, z);
  point.layer = new Layer('Survey');
  if (comment !== '') writeText(point, COMMENT_APP, comment);
  return point;
}

function symbol(): BlockRecord {
  const result = new BlockRecord('Survey$Pole');
  writeKeyValues(result, STYLE_APP, { source: 'styles/1', layer: '3', version: 'v1', kind: 'symbol' });
  return result;
}

const tables: PropertyTables = { layer: () => null, lineType: () => null, labels: style };

describe('a survey point\'s comment is its code (D1)', () => {
  it('reads and writes the label, and keeps no second copy', () => {
    const point = survey();
    expect(commentOf(point)).toBe('gb');
    writeText(point, COMMENT_APP, 'older');
    setComment(point, 'gbs', style);
    expect([commentOf(point), surveyPointOf(point).code, readText(point, COMMENT_APP)]).toEqual(['gbs', 'gbs', '']);
    setComment(point, '', style);
    expect([commentOf(point), pointAttribute(point, 'code')]).toEqual(['', undefined]);
  });
});

describe('a survey point\'s rows (D1, D2)', () => {
  it('shows the number and the height, and takes others, an empty height among them', () => {
    const point = survey();
    expect([propertyValue(point, 'pointNumber'), propertyValue(point, 'pointHeight')]).toEqual(['12', 7.5]);
    expect(applyProperties(point, [{ key: 'pointNumber', value: ' 13A ' }, { key: 'pointHeight', value: '' }], tables)).toEqual([]);
    expect(surveyPointOf(point)).toEqual({ number: '13A', code: 'gb', height: null });
    expect(propertyValue(point, 'pointHeight')).toBe('');
    expect(applyProperties(point, [{ key: 'pointHeight', value: 8 }], tables)).toEqual([]);
    expect([point.insertPoint.z, pointAttribute(point, 'height')?.value, pointAttribute(point, 'height')?.layer?.name]).toEqual([8, '8.000', 'Heights']);
  });

  it('has them on a plain POINT and on a symbol, and not on another block or on a place in a style', () => {
    const keys = (entity: Entity) => selectionProperties([entity]).map((row) => row.key).filter((key) => key.startsWith('point'));
    const pole = new Insert();
    pole.block = symbol();
    const tree = new Insert();
    tree.block = new BlockRecord('Tree');
    const place = plain();
    writeKeyValues(place, STYLE_APP, { role: 'insertion' });
    expect([plain(), pole, tree, place].map(keys)).toEqual([['pointNumber', 'pointHeight'], ['pointNumber', 'pointHeight'], [], []]);
    expect(applyProperties(tree, [{ key: 'pointNumber', value: '1' }], tables)).toEqual(['pointNumber']);
  });

  it('says what becomes a survey point: a POINT that gets a number, a symbol that gets a number or a height', () => {
    const pole = new Insert();
    pole.block = symbol();
    expect(becomesSurveyPoint(plain(), [{ key: 'pointNumber', value: '1' }])).toBe(true);
    expect(becomesSurveyPoint(plain(), [{ key: 'pointHeight', value: 3 }])).toBe(false);
    expect(becomesSurveyPoint(pole, [{ key: 'pointHeight', value: 3 }])).toBe(true);
    expect(becomesSurveyPoint(pole, [{ key: 'pointNumber', value: '' }])).toBe(false);
    expect(becomesSurveyPoint(survey(), [{ key: 'pointNumber', value: '1' }])).toBe(false);
    expect(becomesSurveyPoint(new Line(), [{ key: 'pointNumber', value: '1' }])).toBe(false);
  });

  it('finds points without a height, and none of them by a height', () => {
    const query = (entity: Entity, operator: 'equals' | 'notEquals' | 'less', value: string) => matchesQuery(entity, { type: null, property: 'pointHeight', operator, value });
    const without = survey({ height: null });
    expect([query(without, 'equals', ''), query(without, 'notEquals', ''), query(without, 'less', '100')]).toEqual([true, false, false]);
    expect([query(survey(), 'equals', ''), query(survey(), 'equals', '7.5'), query(survey(), 'less', '100')]).toEqual([false, true, true]);
  });
});

describe('a POINT that becomes a survey point', () => {
  it('keeps its handle, layer and place; its Z is the height and its comment the code', () => {
    const point = plain(3.25, 'Oak');
    const insert = pointToSurveyPoint(point, block, { number: '5' }, style);
    expect([insert.handle, insert.layer, insert.block]).toEqual([0x2a, point.layer, block]);
    expect([insert.insertPoint.x, insert.insertPoint.y, insert.insertPoint.z]).toEqual([10, 20, 3.25]);
    expect(surveyPointOf(insert)).toEqual({ number: '5', code: 'Oak', height: 3.25 });
    expect(readText(insert, COMMENT_APP)).toBe('');
  });

  it('has no height where it lay at 0', () => {
    expect(surveyPointOf(pointToSurveyPoint(plain(), block, { number: '5' }, style)).height).toBeNull();
  });
});

describe('a survey point\'s symbol and place', () => {
  it('takes a symbol and keeps its labels', () => {
    const point = survey();
    const pole = symbol();
    expect(symbolInsert(point)).toBe(true);
    withSymbol(point, pole, 2, 1);
    expect([point.block, point.xScale, point.rotation]).toEqual([pole, 2, 1]);
    expect(surveyPointOf(point)).toEqual({ number: '12', code: 'gb', height: 7.5 });
  });

  it('moves with its labels, and keeps its height', () => {
    const point = survey();
    const before = pointAttribute(point, 'number')!.insertPoint;
    movePointTo(point, [110, 190]);
    const after = pointAttribute(point, 'number')!.insertPoint;
    expect([point.insertPoint.x, point.insertPoint.y, point.insertPoint.z]).toEqual([110, 190, 7.5]);
    expect([after.x - before.x, after.y - before.y]).toEqual([10, -10]);
  });

  it('is left whole by Explode, which says so', () => {
    const outcome = runKernel([survey()], { op: 'explode' }, () => [new Line()]);
    expect([outcome.replaced, outcome.refused, outcome.said]).toEqual([[], [], ['explodePoint']]);
  });
});

describe('label grips (D7)', () => {
  it('has one for each label that shows, which moves that label alone', () => {
    const point = survey();
    const grips = entityGrips(point);
    expect(grips.map((grip) => grip.kind)).toEqual(['insert', 'label', 'label', 'label']);
    const number = pointAttribute(point, 'number')!;
    const code = pointAttribute(point, 'code')!;
    const before = [code.insertPoint.x, code.insertPoint.y];
    const grip = grips.find((g) => g.kind === 'label' && point.attributes[g.index] === number)!;
    expect(gripEdit(point, grip, [105, 205])).toBe(true);
    expect([number.insertPoint.x, number.insertPoint.y]).toEqual([105, 205]);
    expect([point.insertPoint.x, point.insertPoint.y, code.insertPoint.x, code.insertPoint.y]).toEqual([100, 200, ...before]);
  });

  it('has none for a label whose layer is off or frozen, or that is empty', () => {
    const off = new Layer('Heights off');
    off.isOn = false;
    const frozen = new Layer('Codes frozen');
    frozen.layerFlags |= LayerFlags.Frozen;
    const point = surveyPointInsert({ number: '', code: 'gb', height: 1 }, [0, 0], block, { height: 1, layers: { ...layers, height: off, code: frozen } });
    expect(entityGrips(point).map((grip) => grip.kind)).toEqual(['insert']);
  });
});

// The Point tool and ARRANGELABELS, driven as the page drives them.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const angle = () => null;

function context(...points: Entity[]): MeasureContext {
  const document = new CadDocument();
  document.layers.add(new Layer('0'));
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const shapes = points.map((point, i): [string, Entity] => {
    point.owner = model;
    point.layer = document.layers.get('0');
    model.entities.push(point);
    return [String(i + 1), point];
  });
  const snaps = new SnapCellSet();
  snaps.add(0, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), shapes));
  return { radius: 0.1, snaps, drawn: [0] };
}

function host(surveyPoints: boolean) {
  const drawn: (readonly Draft[])[] = [];
  const modified: [string, SelectedEntity[], Modification][] = [];
  const value: CommandHost = {
    draw: (_, drafts) => void drawn.push(drafts),
    modify: (name, entities, change) => void modified.push([name, [...entities], change]),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
    surveyPoints: () => surveyPoints,
  };
  return { value, drawn, modified };
}

describe('the Point tool (D1, D5)', () => {
  const run = DRAFTING_COMMANDS.find((command) => command.id === 'point')!.run;

  it('draws survey points: a number and a height for one point, a code for those that follow', async () => {
    const { value, drawn } = host(true);
    const where = context();
    const session = new CommandSession('point', run, value);
    await settle();
    expect(session.request?.kind === 'point' ? session.request.options?.map((o) => o.alias) : null).toEqual(['N', 'C', 'H']);
    const steps = ['N', '101', 'C', 'gb', 'H', '7.5', [1, 1], [2, 2], 'C', '', [3, 3]] as const;
    for (const step of steps) {
      if (typeof step === 'string') session.type(step, angle);
      else session.pick(step, where);
      await settle();
    }
    expect(drawn.map(([draft]) => (draft.kind === 'point' ? draft.survey : null))).toEqual([
      { number: '101', code: 'gb', height: 7.5 },
      { number: null, code: 'gb', height: null },
      { number: null, code: '', height: null },
    ]);
  });

  it('draws plain points where points have no numbers', async () => {
    const { value, drawn } = host(false);
    const session = new CommandSession('point', run, value);
    await settle();
    expect(session.request?.kind === 'point' ? session.request.options : null).toBeUndefined();
    session.pick([1, 1], context());
    await settle();
    expect(drawn).toEqual([[{ kind: 'point', at: [1, 1] }]]);
  });
});

const commandOf = (id: string) => POINT_COMMANDS.find((command) => command.id === id)!.run;

describe('RENUMBER (D5)', () => {
  const rule = { by: 'count', first: '101', step: 1, existing: 'skip' } as const;
  const start = async (choice: RenumberChoice) => {
    const { value, modified } = host(true);
    const session = new CommandSession('renumber', commandOf('renumber'), value);
    await settle();
    expect(session.request).toMatchObject({ kind: 'dialog', dialog: RENUMBER_DIALOG });
    session.submit(choice);
    await settle();
    return { session, modified };
  };

  it('asks how, and then for the points', async () => {
    const { session, modified } = await start({ rule, order: 'drawn' });
    expect(session.request?.prompt).toBe('selectPoints');
    session.pick([100, 200], context(survey()));
    session.enter();
    await session.ended;
    expect(modified.map(([name, entities, change]) => [name, entities.length, change])).toEqual([['renumber', 1, { kind: 'renumber', rule, order: 'drawn' }]]);
  });

  it('asks for the shape to count around, and gives where it was picked', async () => {
    const { session, modified } = await start({ rule, order: 'counterclockwise' });
    expect(session.request?.prompt).toBe('renumberShape');
    const line = new Line();
    line.endPoint = new XYZ(10, 0, 0);
    session.pick([1, 0], context(line));
    await session.ended;
    expect(modified).toHaveLength(1);
    const [name, entities, change] = modified[0];
    expect([name, entities.length]).toEqual(['renumber', 1]);
    expect(change).toMatchObject({ kind: 'renumber', rule, order: { along: [1, 0], clockwise: false } });
  });

  it('changes nothing when the form is closed', async () => {
    const { value, modified } = host(true);
    const session = new CommandSession('renumber', commandOf('renumber'), value);
    await settle();
    session.submit(null);
    await session.ended;
    expect(modified).toEqual([]);
  });
});

describe('a point given by its number (D6)', () => {
  const entity: SelectedEntity = { handle: '2A', cell: 3 };

  it('answers a point prompt with where it is', async () => {
    const { value, drawn } = host(false);
    const session = new CommandSession('point', DRAFTING_COMMANDS.find((command) => command.id === 'point')!.run, value);
    await settle();
    expect(session.takesPoint).toBe(true);
    expect(session.givePoint([7, 8], entity)).toBe(true);
    await settle();
    expect(drawn).toEqual([[{ kind: 'point', at: [7, 8] }]]);
  });

  it('joins what is chosen where objects are asked for', async () => {
    const { value, modified } = host(true);
    const session = new CommandSession('arrangeLabels', commandOf('arrangeLabels'), value);
    await settle();
    expect(session.givePoint([7, 8], entity)).toBe(true);
    session.enter();
    await session.ended;
    expect(modified.map(([, entities]) => entities)).toEqual([[entity]]);
  });

  it('is no answer to a form', async () => {
    const session = new CommandSession('renumber', commandOf('renumber'), host(true).value);
    await settle();
    expect(session.takesPoint).toBe(false);
    expect(session.givePoint([7, 8], entity)).toBe(false);
  });

  it('is a point of a measurement, and starts the next one after it', () => {
    const tool = new MeasureTool('distance');
    tool.give([0, 0]);
    tool.give([3, 4]);
    expect(tool.measurement.points).toEqual([[0, 0], [3, 4]]);
    tool.give([9, 9]);
    expect(tool.measurement.points).toEqual([[9, 9]]);
  });
});

describe('ARRANGELABELS (D7)', () => {
  it('asks for points, and gives them as they were chosen', async () => {
    const { value, modified } = host(true);
    const session = new CommandSession('arrangeLabels', commandOf('arrangeLabels'), value);
    await settle();
    expect(session.request?.prompt).toBe('selectPoints');
    session.pick([100, 200], context(survey()));
    session.enter();
    await session.ended;
    expect(modified.map(([name, entities, change]) => [name, entities.length, change])).toEqual([['arrangeLabels', 1, { kind: 'labels' }]]);
  });
});
