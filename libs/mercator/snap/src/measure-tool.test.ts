import { BlockRecord, blockModelSpaceName, CadDocument, Entity, Layer, Line, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { MeasureTool, type MeasureContext } from './measure-tool';
import { EntityGeometry } from './primitives';

const X = 150_000;
const Y = 170_000;

/** One cell, 3, with a line from (X, Y) to (X + 12, Y). */
function context(): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const line = new Line();
  line.startPoint = new XYZ(X, Y, 0);
  line.endPoint = new XYZ(X + 12, Y, 0);
  line.layer = layer;
  line.owner = model;
  model.entities.push(line);
  const snaps = new SnapCellSet();
  snaps.add(3, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), [['1', line as Entity]]));
  return { radius: 0.1, snaps, drawn: [3] };
}

describe('a measuring tool on the page (PRD §5.24)', () => {
  it('picks at the snap within the aperture, else where the cursor is, and snaps no more once snapping is off', () => {
    const tool = new MeasureTool('distance');
    const at = context();
    tool.hover([X + 0.03, Y + 0.02], at);
    expect(tool.cursor).toMatchObject({ point: [X, Y], snap: { kind: 'endpoint', ids: ['1'] }, closes: false });
    tool.pick([X + 0.03, Y + 0.02], at);
    expect(tool.measurement.points).toEqual([[X, Y]]);
    expect(tool.result()).toMatchObject({ kind: 'distance', distance: expect.closeTo(0, 9) });
    tool.pick([X + 3, Y + 4], at);
    expect(tool.measurement.done).toBe(true);
    expect(tool.result()).toMatchObject({ kind: 'distance', distance: expect.closeTo(5, 9), dx: expect.closeTo(3, 9) });

    tool.snapping = false;
    tool.hover([X + 0.03, Y + 0.02], at);
    expect(tool.cursor).toEqual({ point: [X + 0.03, Y + 0.02], snap: null, closes: false });
    tool.hover(null, at);
    expect(tool.cursor).toBeNull();
  });

  it('was given something from its first point until its last (PRD §5.56, D84)', () => {
    const tool = new MeasureTool('distance');
    const at = context();
    expect(tool.given).toBe(false);
    tool.pick([X + 3, Y + 4], at);
    expect(tool.given).toBe(true);
    tool.pick([X + 6, Y + 8], at);
    expect(tool.measurement.done).toBe(true);
    expect(tool.given).toBe(false);
  });

  it('starts the next measurement of its kind with the pick after one is done, and offers snaps from the last point', () => {
    const tool = new MeasureTool('distance');
    const at = context();
    tool.pick([X + 7, Y + 3], at);
    // Perpendicular from the first point to the line, as AutoCAD offers it: it outranks the nearest point.
    tool.hover([X + 7.02, Y + 0.05], at);
    expect(tool.cursor?.snap).toMatchObject({ kind: 'perpendicular', point: [X + 7, Y] });
    tool.pick([X + 7.02, Y + 0.05], at);
    expect(tool.result()).toMatchObject({ distance: expect.closeTo(3, 9) });
    tool.pick([X + 1, Y + 1], at);
    expect(tool.measurement.done).toBe(false);
    expect(tool.measurement.points).toEqual([[X + 1, Y + 1]]);
  });

  it('closes an area on its first point within the aperture, snap or not, or at Enter', () => {
    const at = context();
    const tool = new MeasureTool('area');
    for (const p of [[X, Y + 10], [X + 4, Y + 10], [X + 4, Y + 13]] as [number, number][]) tool.pick(p, at);
    tool.hover([X + 0.05, Y + 10.05], at);
    expect(tool.cursor).toMatchObject({ point: [X, Y + 10], closes: true });
    expect(tool.outline()).toEqual({ points: [[X, Y + 10], [X + 4, Y + 10], [X + 4, Y + 13]], closed: true });
    tool.pick([X + 0.05, Y + 10.05], at);
    expect(tool.measurement.done).toBe(true);
    expect(tool.result()).toMatchObject({ kind: 'area', area: expect.closeTo(6, 6), perimeter: expect.closeTo(12, 6) });

    const entered = new MeasureTool('area');
    expect(entered.finish()).toBe(false);
    for (const p of [[X, Y + 10], [X + 4, Y + 10], [X + 4, Y + 13]] as [number, number][]) entered.pick(p, at);
    expect(entered.finish()).toBe(true);
  });

  it('draws its rubber band through the points and the cursor: an angle from one arm through the vertex to the other', () => {
    const at = context();
    const tool = new MeasureTool('angle');
    tool.pick([X, Y + 10], at);
    tool.hover([X + 5, Y + 20], at);
    expect(tool.outline()).toEqual({ points: [[X, Y + 10], [X + 5, Y + 20]], closed: false });
    tool.pick([X + 5, Y + 20], at);
    tool.hover([X + 5, Y + 15], at);
    expect(tool.outline()).toEqual({ points: [[X + 5, Y + 20], [X, Y + 10], [X + 5, Y + 15]], closed: false });
    tool.pick([X + 5, Y + 15], at);
    tool.hover([X + 100, Y + 100], at);
    expect(tool.outline().points).toHaveLength(3);
    expect(new MeasureTool('point').outline()).toEqual({ points: [], closed: false });
  });
});
