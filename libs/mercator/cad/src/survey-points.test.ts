import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  AppId,
  arrangeLabels,
  doubtsOf,
  pointMarksOf,
  readDwg,
  readDxf,
  readKeyValues,
  setPointMarks,
  setPointQuality,
  SURVEY_APP,
  writeDwg,
  writeDxf,
  leaveSurvey,
  type PointDoubt,
  AttributeEntity,
  BlockRecord,
  CadDocument,
  heightText,
  Insert,
  isSurveyPoint,
  labelAnchor,
  labelLayersOf,
  labelWidth,
  Layer,
  markLabelLayer,
  moveLabel,
  nextNumber,
  PartEncoder,
  placeLabel,
  pointAttribute,
  pointHeight,
  pointLabelHeight,
  setSurveyPoint,
  stepNumber,
  surveyPointInsert,
  surveyPointOf,
  surveyPointShapes,
  transformEntity,
  translation,
  XYZ,
  type PointLabelStyle,
  type SurveyPoint,
} from './index';

const block = new BlockRecord('SURVEYPOINT');
const style: PointLabelStyle = { height: 0.5, layers: { number: new Layer('Numbers'), height: new Layer('Heights'), code: new Layer('Codes') } };
const make = (data: Partial<SurveyPoint>, at: readonly [number, number] = [100, 200]): Insert => surveyPointInsert({ number: '1', code: '', height: null, ...data }, at, block, style);
const labels = (insert: Insert) => insert.attributes.map((a) => [a.tagName, a.value, a.layer?.name]);

describe('survey points (D1, D2)', () => {
  it('makes an INSERT with the attributes Pythagoras reads, each on its layer, and no height where there is none', () => {
    const point = make({ number: '12', code: 'gb', height: 7.5 });
    expect(isSurveyPoint(point)).toBe(true);
    expect([point.insertPoint.x, point.insertPoint.y, point.insertPoint.z]).toEqual([100, 200, 7.5]);
    expect(labels(point)).toEqual([
      ['Pointnumber', '12', 'Numbers'],
      ['Z', '7.500', 'Heights'],
      ['Comment', 'gb', 'Codes'],
    ]);
    expect(labels(make({ number: '13' }))).toEqual([['Pointnumber', '13', 'Numbers']]);
    expect(surveyPointOf(make({ height: 0 })).height).toBe(0);
    expect(surveyPointOf(make({})).height).toBeNull();
  });

  it('stores a point as one record: its attributes have no handle of their own', () => {
    const point = make({ number: '12', code: 'gb', height: 7.5 });
    point.handle = 0x100;
    point.block = new BlockRecord('SURVEYPOINT');
    point.block.handle = 0x50;
    const records = new PartEncoder().entity(point, 1);
    expect(records.map(([handle]) => handle)).toEqual(['100']);
    expect(records[0][1]['attributes']).toHaveLength(3);
  });

  it('reads the attributes whatever their case, and the height from the text where the point lies at 0', () => {
    const point = new Insert();
    const attribute = (tag: string, value: string) => Object.assign(new AttributeEntity(), { tagName: tag, value });
    point.attributes = [attribute('POINTNUMBER', 'P9'), attribute('comment', 'mls'), attribute('z', '12,345')];
    expect(surveyPointOf(point)).toEqual({ number: 'P9', code: 'mls', height: 12.345 });
    point.insertPoint = new XYZ(0, 0, 4);
    expect(surveyPointOf(point).height).toBe(4);
    expect([pointHeight(undefined, 0), pointHeight(' ', 0), pointHeight('0.000', 0), pointHeight('?', 0)]).toEqual([null, null, 0, 0]);
  });

  it('is no survey point without a number attribute, and is one with an empty number', () => {
    const tree = new Insert();
    expect(isSurveyPoint(tree)).toBe(false);
    setSurveyPoint(tree, { height: 3 }, style);
    expect(isSurveyPoint(tree)).toBe(true);
    expect(surveyPointOf(tree)).toEqual({ number: '', code: '', height: 3 });
  });

  it('changes what it is told and leaves the rest, the height with its text', () => {
    const point = make({ number: '12', code: 'gb', height: 7.5 });
    setSurveyPoint(point, { height: 8.25 });
    expect(surveyPointOf(point)).toEqual({ number: '12', code: 'gb', height: 8.25 });
    expect(pointAttribute(point, 'height')!.value).toBe(heightText(8.25));
    setSurveyPoint(point, { height: null, code: '' });
    expect(labels(point)).toEqual([['Pointnumber', '12', 'Numbers']]);
    expect(point.insertPoint.z).toBe(0);
  });

  it('puts a new label under the lowest one, in its size and direction, also after the labels were moved', () => {
    const point = make({ number: '12', height: 1 });
    for (const label of point.attributes) moveLabel(label, 5, 5);
    setSurveyPoint(point, { code: 'gb' }, style);
    const [, height, code] = point.attributes.map(labelAnchor);
    expect(code[0]).toBeCloseTo(height[0], 9);
    expect(code[1]).toBeCloseTo(height[1] - 0.7, 9);
    expect(pointAttribute(point, 'code')!.layer?.name).toBe('Codes');

    // Without a style it looks like the labels the point has, as after an edit of an imported one.
    const turned = make({ number: '1' });
    const number = pointAttribute(turned, 'number')!;
    number.rotation = Math.PI / 2;
    setSurveyPoint(turned, { code: 'gb' });
    const made = pointAttribute(turned, 'code')!;
    expect([made.height, made.rotation, made.layer?.name]).toEqual([0.5, Math.PI / 2, 'Numbers']);
    expect(labelAnchor(made)[0]).toBeCloseTo(labelAnchor(number)[0] + 0.7, 9);
  });

  it('moves its labels with it, and one label alone', () => {
    const point = make({ number: '12', height: 1 });
    const before = point.attributes.map(labelAnchor);
    transformEntity(point, translation(10, -5));
    expect(point.attributes.map(labelAnchor)).toEqual(before.map(([x, y]) => [expect.closeTo(x + 10, 9), expect.closeTo(y - 5, 9)]));
    moveLabel(point.attributes[1], 1, 1);
    expect(labelAnchor(point.attributes[0])[0]).toBeCloseTo(before[0][0] + 10, 9);
    expect(labelAnchor(point.attributes[1])[0]).toBeCloseTo(before[1][0] + 11, 9);
  });

  it('knows its label layers by their data, so a renamed one is still found', () => {
    const document = new CadDocument();
    const layer = new Layer('Anything');
    markLabelLayer(layer, 'height');
    document.layers.add(layer);
    expect(labelLayersOf(document)).toEqual({ height: layer });
  });

  it('gives the block a POINT and a definition of each attribute, and a label 2 mm on paper', () => {
    expect(surveyPointShapes(style).map((e) => e.objectName())).toEqual(['POINT', 'ATTDEF', 'ATTDEF', 'ATTDEF']);
    expect(pointLabelHeight(500)).toBe(1);
  });
});

describe('numbers (D5)', () => {
  it('counts the last digits on and keeps what stands around them', () => {
    expect(['12', 'P09', '99', '0012', 'A1b', '99999999999999999999'].map((n) => stepNumber(n))).toEqual(['13', 'P10', '100', '0013', 'A2b', '100000000000000000000']);
    expect(stepNumber('12', 100)).toBe('112');
    expect(stepNumber('5', -5)).toBe('0');
    expect(stepNumber('5', -6)).toBeNull();
    expect([stepNumber('100', -1), stepNumber('0100', -1), stepNumber('200042', -200000)]).toEqual(['99', '0099', '42']);
    expect(stepNumber('P')).toBeNull();
  });

  it('gives the next number no point has', () => {
    const taken = new Set(['13', '14', 'P1']);
    const has = (n: string): boolean => taken.has(n);
    expect(nextNumber('12', has)).toBe('15');
    expect(nextNumber('', has)).toBe('1');
    expect(nextNumber('P', has)).toBe('P2');
  });
});

describe('arranging labels (D7)', () => {
  const boxOf = (point: Insert): [number, number, number, number] => {
    const label = point.attributes[0];
    const start = label.insertPoint;
    return [start.x, start.y, start.x + labelWidth(label), start.y + label.height];
  };
  const covers = (a: Insert, b: Insert): boolean => {
    const [p, q] = [boxOf(a), boxOf(b)];
    return Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > 1e-9 && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > 1e-9;
  };

  it('leaves labels with room where they are', () => {
    const points = [make({ number: '1' }, [0, 0]), make({ number: '2' }, [10, 0])];
    expect(arrangeLabels(points)).toEqual([]);
  });

  it('moves labels that cover each other apart, each beside its own point', () => {
    const points = [0, 0.4, 0.8].map((x, i) => make({ number: `100${i}` }, [x, 0]));
    const moved = arrangeLabels(points);
    expect(moved.length).toBeGreaterThan(0);
    for (const a of points) for (const b of points) if (a !== b) expect(covers(a, b)).toBe(false);
    for (const point of points) {
      const [x, y] = labelAnchor(point.attributes[0]);
      expect(Math.hypot(x - point.insertPoint.x, y - point.insertPoint.y)).toBeLessThan(2);
    }
  });

  it('gives a label that is switched off no room, and keeps it under the others', () => {
    const points = [make({ number: '1', code: 'a very long code' }, [0, 0]), make({ number: '2' }, [2, 0])];
    const code = pointAttribute(points[0], 'code')!;
    expect(arrangeLabels(points, (label) => label !== code)).toEqual([]);
    expect(arrangeLabels(points)).not.toEqual([]);
  });

  it('works along the labels of a turned sheet', () => {
    const points = [make({ number: '1000' }, [0, 0]), make({ number: '1001' }, [0, 0.4])];
    for (const point of points) {
      const label = point.attributes[0];
      label.rotation = Math.PI / 2;
      placeLabel(label, [point.insertPoint.x - 0.125, point.insertPoint.y + 0.3], 'left');
    }
    arrangeLabels(points);
    const [a, b] = points.map((p) => labelAnchor(p.attributes[0]));
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(0.4);
  });
});

// What the surveyor has to look at (survey upload PRD D10, D11): one string of words in the SURVEY_APP extended data.

/** A new drawing with a survey point on it, marked with these doubts. */
function marked(doubts: readonly PointDoubt[] | null): { document: CadDocument; insert: Insert } {
  const { document } = readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf'))));
  document.header.handleSeed = 0x20000;
  document.header.version = ACadVersion.AC1032;
  document.appIds.add(Object.assign(new AppId(SURVEY_APP), { handle: 0x10001 }));
  const pointBlock = Object.assign(new BlockRecord('SURVEYPOINT'), { handle: 0x10002 });
  document.blockRecords.add(pointBlock);
  const insert = new Insert();
  insert.handle = 0x10003;
  insert.block = pointBlock;
  insert.insertPoint = new XYZ(10, 20, 0);
  setSurveyPoint(insert, { number: '7', code: 'gb', height: null }, { height: 1, layers: {} });
  insert.attributes.forEach((attribute, i) => Object.assign(attribute, { handle: 0x10004 + i, owner: insert, layer: document.layers.get('0') }));
  setPointMarks(insert, { doubts });
  const model = document.modelSpace()!;
  insert.owner = model;
  insert.layer = document.layers.get('0')!;
  model.entities.push(insert);
  return { document, insert };
}

const doubtsOfPoint = (insert: Insert): readonly PointDoubt[] => pointMarksOf(readKeyValues(insert, SURVEY_APP)).doubts ?? [];

describe('the doubts of a survey point (D11)', () => {
  it('are one string of words, in a fixed order, and none takes them away', () => {
    const { insert } = marked(['kind', 'station']);
    expect(readKeyValues(insert, SURVEY_APP).get('doubts')).toBe('station kind');
    expect(doubtsOfPoint(insert)).toEqual(['station', 'kind']);
    setPointMarks(insert, { doubts: null });
    expect(readKeyValues(insert, SURVEY_APP).has('doubts')).toBe(false);
    expect(pointMarksOf(readKeyValues(insert, SURVEY_APP))).toEqual({});
    setPointMarks(insert, { doubts: ['code'] });
    setPointMarks(insert, { doubts: [] });
    expect(readKeyValues(insert, SURVEY_APP).has('doubts')).toBe(false);
  });

  it('ignore the words a newer version may have, and keep each once', () => {
    expect(doubtsOf('code later station code')).toEqual(['station', 'code']);
    expect(doubtsOf('')).toEqual([]);
    expect(doubtsOf('later')).toEqual([]);
    expect(pointMarksOf(new Map([['doubts', 'later']]))).toEqual({});
    expect(pointMarksOf(new Map([['doubts', 5]]))).toEqual({});
  });

  it('leave the other marks alone, and are set apart from them', () => {
    const { insert } = marked(['code']);
    setPointQuality(insert, { fixed: true, horizontal: null, vertical: null });
    setPointMarks(insert, { run: 2, checked: 'gb' });
    setPointMarks(insert, { doubts: ['station'] });
    expect(pointMarksOf(readKeyValues(insert, SURVEY_APP))).toEqual({ run: 2, checked: 'gb', doubts: ['station'] });
    setPointMarks(insert, { run: null });
    expect(pointMarksOf(readKeyValues(insert, SURVEY_APP))).toEqual({ checked: 'gb', doubts: ['station'] });
  });

  it('stay on a copy, as how well a point was measured does', () => {
    const { insert } = marked(['station', 'code']);
    setPointMarks(insert, { run: 2 });
    leaveSurvey(insert);
    expect(pointMarksOf(readKeyValues(insert, SURVEY_APP))).toEqual({ doubts: ['station', 'code'] });
  });

  it.each([
    ['DWG', (document: CadDocument) => readDwg(writeDwg(document).data).document],
    ['DXF', (document: CadDocument) => readDxf(writeDxf(document).data).document],
  ])('are there again in a %s', (_, roundTrip) => {
    const read = roundTrip(marked(['station', 'code', 'kind']).document).modelSpace()!.entities[0];
    expect(doubtsOfPoint(read as Insert)).toEqual(['station', 'code', 'kind']);
    const none = roundTrip(marked(null).document).modelSpace()!.entities[0];
    expect(doubtsOfPoint(none as Insert)).toEqual([]);
  });
});
