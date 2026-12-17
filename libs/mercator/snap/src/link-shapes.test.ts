import { BlockRecord, CadDocument, Circle, Line, LwPolyline, LwPolylineVertex, XY, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { drive, typed } from './command-drive.testing';
import type { CommandSession, Modification } from './command-session';
import { defaultRole, inRing, linkShapes, ringOf, shapeAt, type LinkShape } from './link-shapes';
import { outlineCommand, PCB_OUTLINE_SOURCE_DIALOG, type OutlineSource } from './pcb-board-commands';
import type { LinkedShapePick } from './pcb-place';

// docs/mercator_pcb_PRD.md §5.8 J6: the closed shapes of a drawing that a board's edge is linked to, and OUTLINE's Drawing option.

const rectangle = (x0: number, y0: number, x1: number, y1: number): LwPolyline => {
  const polyline = new LwPolyline();
  for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const) polyline.vertices.push(new LwPolylineVertex(new XY(x, y)));
  polyline.isClosed = true;
  return polyline;
};

const circle = (x: number, y: number, radius: number): Circle => Object.assign(new Circle(), { center: new XYZ(x, y, 0), radius });

/** An empty drawing in millimetres, with its model space. */
function drawing(): CadDocument {
  const document = new CadDocument();
  document.header.insUnits = 4;
  const model = new BlockRecord();
  model.name = '*Model_Space';
  document.blockRecords.add(model);
  return document;
}

/** An enclosure drawing in millimetres: a 100 × 60 panel, a 20 × 10 window, a 3.2 mm hole, a 10 mm round cut-out and a line. */
function enclosure(): CadDocument {
  const document = drawing();
  const model = document.modelSpace()!;
  const shapes = [rectangle(0, 0, 100, 60), rectangle(10, 10, 30, 20), circle(90, 50, 1.6), circle(60, 30, 5), Object.assign(new Line(), { startPoint: new XYZ(0, 70, 0), endPoint: new XYZ(100, 70, 0) })];
  shapes.forEach((shape, i) => {
    shape.handle = 0x100 + i;
    model.entities.push(shape);
  });
  return document;
}

describe('linkShapes', () => {
  it('offers the closed shapes in the board units at the same coordinates', () => {
    // A board in mils: 39370.08 to the metre, the drawing 1000 mm to it.
    const shapes = linkShapes(enclosure(), 1_000_000 / 25.4);
    expect(shapes.map((shape) => shape.handle)).toEqual(['100', '101', '102', '103']);
    const [x, y] = shapes[0]!.polyline.vertices[2]!;
    expect(x).toBeCloseTo(100 / 0.0254, 6);
    expect(y).toBeCloseTo(60 / 0.0254, 6);
    expect(shapes[2]!.circle!.radius).toBeCloseTo(1.6 / 0.0254, 6);
  });

  it('picks the smallest shape that holds a point, and none outside', () => {
    const shapes = linkShapes(enclosure(), 1000);
    expect(shapeAt(shapes, [50, 50])?.handle).toBe('100');
    expect(shapeAt(shapes, [15, 15])?.handle).toBe('101');
    expect(shapeAt(shapes, [60, 30])?.handle).toBe('103');
    expect(shapeAt(shapes, [150, 30])).toBeNull();
  });

  it('tests a point against a circle as its arcs, not its two corners', () => {
    const [round] = linkShapes(enclosureOf(circle(0, 0, 10)), 1000);
    const ring = ringOf(round!.polyline);
    expect(ring.length).toBeGreaterThan(16);
    expect(inRing(ring, [0, 9.5])).toBe(true);
    expect(inRing(ring, [0, 10.5])).toBe(false);
  });

  it('takes the first shape as the edge, a small circle as a hole and any other shape as a cut-out', () => {
    const shapes = linkShapes(enclosure(), 1000);
    expect(defaultRole(shapes[1]!, 0, 1)).toBe('outline');
    expect(defaultRole(shapes[1]!, 1, 1)).toBe('cutout');
    expect(defaultRole(shapes[2]!, 1, 1)).toBe('hole');
    expect(defaultRole(shapes[3]!, 1, 1)).toBe('cutout');
  });
});

function enclosureOf(...shapes: Circle[]): CadDocument {
  const document = drawing();
  shapes.forEach((shape, i) => {
    shape.handle = 0x200 + i;
    document.modelSpace()!.entities.push(shape);
  });
  return document;
}

describe("OUTLINE's Drawing option", () => {
  const source = (shapes: readonly LinkShape[]): OutlineSource => ({ sourceId: 'drawings/enclosure', sourceName: 'Enclosure', modified: '2026-12-17T10:00:00.000Z', unitsPerMm: 1, shapes });
  const answer = (value: OutlineSource) => (s: CommandSession) => {
    expect(s.request).toMatchObject({ kind: 'dialog', dialog: PCB_OUTLINE_SOURCE_DIALOG });
    expect(s.submit(value)).toBe(true);
  };
  const enter = (s: CommandSession) => expect(s.enter()).toBe(true);
  /** The shapes an outline link took, from the change OUTLINE made. */
  const picksOf = (change: Modification): readonly LinkedShapePick[] => {
    if (change.kind !== 'pcb' || change.op.op !== 'outlineLink') throw new Error(`not an outline link: ${change.kind}`);
    return change.op.shapes;
  };

  it('links the edge, a cut-out and a hole, in one step', async () => {
    const shapes = linkShapes(enclosure(), 1000);
    const { modified } = await drive(outlineCommand, [typed('D'), answer(source(shapes)), typed('50,50'), typed('15,15'), typed('90,50'), enter]);
    expect(modified).toHaveLength(1);
    const op = modified[0]!.change;
    expect(op).toMatchObject({ kind: 'pcb', op: { op: 'outlineLink', source: { id: 'drawings/enclosure', name: 'Enclosure' } } });
    expect(picksOf(op).map((pick) => [pick.shape.handle, pick.role])).toEqual([['100', 'outline'], ['101', 'cutout'], ['102', 'hole']]);
  });

  it('keeps a keyword until a shape takes it, refuses a hole that is no circle, and refuses a shape outside the edge', async () => {
    const shapes = [...linkShapes(enclosure(), 1000), ...linkShapes(enclosureOf(circle(300, 300, 2)), 1000)];
    const { modified, said } = await drive(outlineCommand, [typed('D'), answer(source(shapes)), typed('50,50'), typed('H'), typed('15,15'), typed('60,30'), typed('300,300'), typed('C'), typed('90,50'), enter]);
    expect(said).toEqual(['pcbOutlineHoleCircle', 'pcbOutlineOutside']);
    // The 10 mm circle is a hole because H said so; C makes the small one a cut-out.
    expect(picksOf(modified[0]!.change).map((pick) => [pick.shape.handle, pick.role])).toEqual([['100', 'outline'], ['103', 'hole'], ['102', 'cutout']]);
  });

  it('says so when the drawing has no closed shape, and makes nothing', async () => {
    const { modified, said } = await drive(outlineCommand, [typed('D'), answer(source([]))]);
    expect(said).toEqual(['pcbOutlineNoShapes']);
    expect(modified).toHaveLength(0);
  });
});
