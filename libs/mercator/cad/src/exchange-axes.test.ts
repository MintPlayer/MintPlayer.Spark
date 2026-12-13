import { describe, expect, it } from 'vitest';
import {
  Arc,
  BlockRecord,
  Circle,
  exchangeAxes,
  Hatch,
  Insert,
  Layer,
  Line,
  LwPolyline,
  LwPolylineVertex,
  MText,
  Point,
  setSurveyPoint,
  surveyPointInsert,
  surveyPointOf,
  TextEntity,
  XY,
  XYZ,
  type Entity,
  type HeightAt,
  type PointLabelStyle,
} from './index';

// Exchanging the axes (surveying PRD D31): front is (x, y, z) -> (x, z, -y), side is (x, y, z) -> (y, z, x).

const none: HeightAt = () => null;
const at =
  (...points: readonly (readonly [number, number, number])[]): HeightAt =>
  (x, y) =>
    points.find((p) => p[0] === x && p[1] === y)?.[2] ?? null;

const line = (a: readonly [number, number, number], b: readonly [number, number, number]): Line => {
  const l = new Line();
  l.startPoint = new XYZ(...a);
  l.endPoint = new XYZ(...b);
  return l;
};
const done = (outcome: ReturnType<typeof exchangeAxes>): Entity => {
  if (outcome.kind !== 'done') throw new Error(outcome.kind);
  return outcome.entity;
};

describe('exchanging the axes', () => {
  it('shows a line from the front with the heights it has of its own', () => {
    const shape = done(exchangeAxes(line([150000, 170000, 10], [150004, 170002, 12]), 'front', none)) as Line;
    expect([shape.startPoint.x, shape.startPoint.y, shape.startPoint.z]).toEqual([150000, 10, 0]);
    expect([shape.endPoint.x, shape.endPoint.y]).toEqual([150004, 12]);
  });

  it('shows it from the side: the north to the right', () => {
    const shape = done(exchangeAxes(line([150000, 170000, 10], [150004, 170002, 12]), 'side', none)) as Line;
    expect([shape.startPoint.x, shape.startPoint.y]).toEqual([170000, 10]);
    expect([shape.endPoint.x, shape.endPoint.y]).toEqual([170002, 12]);
  });

  it('takes the height of a corner from the survey point that stands there first', () => {
    const shape = done(exchangeAxes(line([1, 2, 99], [3, 4, 0]), 'front', at([1, 2, 5], [3, 4, 6]))) as Line;
    expect([shape.startPoint.y, shape.endPoint.y]).toEqual([5, 6]);
  });

  it('leaves out a line that has a corner without a height, and does not take 0 for one', () => {
    expect(exchangeAxes(line([1, 2, 0], [3, 4, 0]), 'front', none).kind).toBe('no-height');
    expect(exchangeAxes(line([1, 2, 0], [3, 4, 0]), 'front', at([1, 2, 5])).kind).toBe('no-height');
  });

  it('makes the arcs of a polyline straight', () => {
    const polyline = new LwPolyline();
    for (const [x, y] of [[0, 0], [4, 0], [4, 4]]) polyline.vertices.push(new LwPolylineVertex(new XY(x, y)));
    polyline.vertices[0].bulge = 0.5;
    polyline.isClosed = true;
    const shape = done(exchangeAxes(polyline, 'front', at([0, 0, 1], [4, 0, 2], [4, 4, 3]))) as LwPolyline;
    expect(shape.vertices.map((v) => [v.location.x, v.location.y, v.bulge])).toEqual([[0, 1, 0], [4, 2, 0], [4, 3, 0]]);
    expect(shape.isClosed).toBe(true);
  });

  it('sees a circle on its edge, as wide as it is, at the height of its centre', () => {
    const circle = new Circle();
    circle.center = new XYZ(10, 20, 7);
    circle.radius = 2;
    circle.layer = new Layer('Walls');
    const front = done(exchangeAxes(circle, 'front', none)) as Line;
    expect(front).toBeInstanceOf(Line);
    expect([front.startPoint.x, front.startPoint.y, front.endPoint.x, front.endPoint.y]).toEqual([8, 7, 12, 7]);
    expect(front.layer?.name).toBe('Walls');
    const side = done(exchangeAxes(circle, 'side', none)) as Line;
    expect([side.startPoint.x, side.endPoint.x]).toEqual([18, 22]);
  });

  it('sees an arc as wide as it reaches', () => {
    const arc = new Arc();
    arc.center = new XYZ(0, 0, 3);
    arc.radius = 5;
    arc.startAngle = 0;
    arc.endAngle = Math.PI / 2;
    const shape = done(exchangeAxes(arc, 'front', none)) as Line;
    expect(shape.startPoint.x).toBeCloseTo(0, 9);
    expect(shape.endPoint.x).toBeCloseTo(5, 9);
    // From the side the same quarter reaches from y = 0 to y = 5 too, but a half circle over the top reaches over both.
    const over = new Arc();
    over.center = new XYZ(0, 0, 3);
    over.radius = 5;
    over.startAngle = Math.PI / 4;
    over.endAngle = (Math.PI * 3) / 4;
    const reach = done(exchangeAxes(over, 'side', none)) as Line;
    expect(reach.endPoint.x).toBeCloseTo(5, 9);
  });

  it('leaves out an arc without a height, and what has no rule', () => {
    const arc = new Arc();
    expect(exchangeAxes(arc, 'front', none).kind).toBe('no-height');
    expect(exchangeAxes(new Hatch(), 'front', none).kind).toBe('unsupported');
  });

  it('moves a point', () => {
    const point = new Point();
    point.location = new XYZ(5, 6, 7);
    const shape = done(exchangeAxes(point, 'front', none)) as Point;
    expect([shape.location.x, shape.location.y, shape.location.z]).toEqual([5, 7, 0]);
  });

  it('keeps the number and the code of a survey point, and gives it the height the axes give it', () => {
    const style: PointLabelStyle = { height: 0.5, layers: { number: new Layer('N'), height: new Layer('H'), code: new Layer('C') } };
    const point = surveyPointInsert({ number: '12', code: 'gb', height: 8 }, [150000, 170000], new BlockRecord('SURVEYPOINT'), style);
    const shape = done(exchangeAxes(point, 'front', none)) as Insert;
    expect(surveyPointOf(shape)).toEqual({ number: '12', code: 'gb', height: -170000 });
    expect([shape.insertPoint.x, shape.insertPoint.y, shape.insertPoint.z]).toEqual([150000, 8, -170000]);
    // Its labels went along, as far as the point did.
    expect(shape.attributes.every((label) => Math.abs(label.insertPoint.y - 8) < 5 && Math.abs(label.insertPoint.x - 150000) < 5)).toBe(true);
    const side = done(exchangeAxes(surveyPointInsert({ number: '1', code: '', height: 8 }, [150000, 170000], new BlockRecord('SURVEYPOINT'), style), 'side', none)) as Insert;
    expect([side.insertPoint.x, side.insertPoint.y, side.insertPoint.z]).toEqual([170000, 8, 150000]);
  });

  it('leaves out a survey point without a height', () => {
    const style: PointLabelStyle = { height: 0.5, layers: { number: new Layer('N'), height: new Layer('H'), code: new Layer('C') } };
    expect(exchangeAxes(surveyPointInsert({ number: '3', code: '', height: null }, [1, 2], new BlockRecord('SURVEYPOINT'), style), 'front', none).kind).toBe('no-height');
  });

  it('keeps a text upright and the same size', () => {
    const text = new TextEntity();
    text.insertPoint = new XYZ(10, 20, 4);
    text.height = 0.3;
    text.rotation = 0.7;
    const shape = done(exchangeAxes(text, 'front', none)) as TextEntity;
    expect([shape.insertPoint.x, shape.insertPoint.y, shape.insertPoint.z]).toEqual([10, 4, 0]);
    expect([shape.height, shape.rotation]).toEqual([0.3, 0.7]);
    const mtext = new MText();
    mtext.insertPoint = new XYZ(10, 20, 0);
    expect(exchangeAxes(mtext, 'front', at([10, 20, 9])).kind).toBe('done');
    expect(mtext.insertPoint.y).toBe(9);
    expect(exchangeAxes(new MText(), 'front', none).kind).toBe('no-height');
  });
});

// setSurveyPoint is imported so a change in its signature breaks this test and not only the paste.
void setSurveyPoint;
