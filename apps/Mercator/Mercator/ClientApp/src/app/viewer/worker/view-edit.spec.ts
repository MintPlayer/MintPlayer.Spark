import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Circle, fromRecords, LwPolyline, LwPolylineFlags, LwPolylineVertex, readDxf, toRecords, Viewport, XY, XYZ, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { viewportViewOf } from '@mintplayer/mercator-render';
import { addViewPlan, changeViewPlan, editDocument, isRefusal, keyOf, newSheetPlan, pageSetup, sheetByName, viewsOf } from '@mintplayer/mercator-snap';
import { applyViewEdit } from './view-edit';

/** A view 100 x 60 at (60, 50) on the paper, showing a window of the model 200 x 120 around (1000, 2000), turned by `twist`. */
function viewport(twist = 0): Viewport {
  const v = new Viewport();
  v.activeStatus = 1;
  v.width = 100;
  v.height = 60;
  v.center = new XYZ(60, 50, 0);
  v.viewHeight = 120;
  v.viewTarget = new XYZ(0, 0, 0);
  v.twistAngle = twist;
  const [c, s] = [Math.cos(twist), Math.sin(twist)];
  // The view centre is in the turned system: the model point (1000, 2000) as `viewportViewOf` reads it back.
  v.viewCenter = new XY(c * 1000 - s * 2000, s * 1000 + c * 2000);
  return v;
}

describe('a view edited by hand', () => {
  it('reads back as it was left, turned or not', () => {
    for (const twist of [0, 0.5, -1.3]) {
      const v = viewport(twist);
      const before = viewportViewOf(v)!;
      expect(before.centre[0]).toBeCloseTo(1000, 9);
      expect(before.centre[1]).toBeCloseTo(2000, 9);
      const refused = applyViewEdit(v, { box: [20, 10, 140, 90], centre: [1500, 2500], scale: 3, show: true });
      expect(refused).toBeNull();
      const after = viewportViewOf(v)!;
      expect(after.box).toEqual([20, 10, 140, 90]);
      expect(after.centre[0]).toBeCloseTo(1500, 9);
      expect(after.centre[1]).toBeCloseTo(2500, 9);
      expect(after.scale).toBeCloseTo(3, 12);
      expect(after.twist).toBe(twist);
    }
  });

  it('refuses a change of what a locked view shows, and takes its new frame', () => {
    const v = viewport();
    v.status = 16384;
    expect(applyViewEdit(v, { box: [10, 20, 110, 80], centre: [1, 1], scale: 2, show: true })).toEqual({ refused: 'locked' });
    expect(v.width).toBe(100);
    expect(applyViewEdit(v, { box: [0, 0, 100, 60], centre: [1000, 2000], scale: 2, show: false })).toBeNull();
    expect(v.center.x).toBe(50);
  });

  it('refuses a frame with no size and a scale that is no positive number', () => {
    const v = viewport();
    expect(applyViewEdit(v, { box: [0, 0, 0, 10], centre: [0, 0], scale: 1, show: false })).toEqual({ refused: 'small' });
    expect(applyViewEdit(v, { box: [0, 0, 10, 10], centre: [0, 0], scale: 0, show: true })).toEqual({ refused: 'scale' });
    expect(applyViewEdit(v, { box: [0, 0, 10, 10], centre: [Number.NaN, 0], scale: 1, show: true })).toEqual({ refused: 'scale' });
  });

  it('takes the clip along when a clipped view moves, and scales it when the view is resized (D9)', () => {
    const v = viewport();
    const clip = new LwPolyline();
    clip.flags = LwPolylineFlags.Closed;
    clip.vertices = [[10, 20], [110, 20], [60, 80]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
    v.boundary = clip;
    expect(applyViewEdit(v, { box: [20, 5, 120, 65], centre: [1000, 2000], scale: 2, show: false })).toBeNull();
    expect(clip.vertices.map((vertex) => [vertex.location.x, vertex.location.y])).toEqual([[20, 5], [120, 5], [70, 65]]);
    // The frame is now 20..120 x 5..65: halved in width, its left edge staying.
    expect(applyViewEdit(v, { box: [20, 5, 70, 65], centre: [1000, 2000], scale: 2, show: false })).toBeNull();
    expect(clip.vertices.map((vertex) => [vertex.location.x, vertex.location.y])).toEqual([[20, 5], [70, 5], [45, 65]]);
  });

  it('moves a round clip by its centre', () => {
    const v = viewport();
    const round = new Circle();
    round.center = new XYZ(60, 50, 0);
    round.radius = 20;
    v.boundary = round;
    expect(applyViewEdit(v, { box: [30, 40, 130, 100], centre: [1000, 2000], scale: 2, show: false })).toBeNull();
    expect([round.center.x, round.center.y]).toEqual([80, 70]);
  });

  it('turns a view about the model point at its middle, which stays', () => {
    const v = viewport(0.3);
    const before = viewportViewOf(v)!;
    expect(applyViewEdit(v, { box: before.box, centre: before.centre, scale: before.scale, show: true, twist: 1.1 })).toBeNull();
    const after = viewportViewOf(v)!;
    expect(after.twist).toBe(1.1);
    expect(after.centre[0]).toBeCloseTo(before.centre[0], 9);
    expect(after.centre[1]).toBeCloseTo(before.centre[1], 9);
  });
});

// ---- On a document: each edit is one command, so one undo step (annotation PRD D9) ----

const fresh = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', '..', '..', '..', '..', '..', '..', 'libs', 'mercator', 'cad', 'templates', 'new-drawing.dxf')))).document;
const copy = (document: CadDocument): CadDocument => fromRecords(toRecords(document));
const must = (result: Command | { refused: string }): Command => {
  if (isRefusal(result)) throw new Error('refused: ' + result.refused);
  return result;
};

function stored(before: CadDocument, command: Command): CadDocument {
  const records = toRecords(before);
  for (const op of command.operations) {
    if (op.op === 'put') records.records.set(op.handle, op.record);
    else if (op.op === 'remove') records.records.delete(op.handle);
  }
  return fromRecords(records);
}

/** A document with a sheet 'A' and a view turned by 30 degrees, clipped as asked. */
function sheetWith(clip: 'round' | 'polygon' | null): { document: CadDocument; handle: string } {
  let document = fresh();
  document = stored(document, must(newSheetPlan(document, 'A', pageSetup())));
  document = stored(document, must(addViewPlan(document, 'A', { kind: 'corners', a: [10, 10], b: [210, 130] }, { kind: 'window', min: [0, 0], max: [60, 60], scale: 500 }, { kind: 'angle', angle: (30 * Math.PI) / 180 })));
  let handle = keyOf(viewsOf(sheetByName(document, 'A')!)[0]);
  if (clip !== null) {
    const points = clip === 'polygon' ? [[20, 20], [200, 20], [110, 120]] : [[20, 20], [200, 20], [200, 120], [20, 120]];
    document = stored(document, must(changeViewPlan(copy(document), 'A', handle, { kind: 'boundary', boundary: { points } })));
    handle = keyOf(viewsOf(sheetByName(document, 'A')!)[0]);
  }
  return { document: copy(document), handle };
}

/** The edit as the worker runs it: the view found by its handle, one command. */
function run(document: CadDocument, handle: string, edit: Parameters<typeof applyViewEdit>[1]): { command: Command; view: Viewport } {
  const copyOf = copy(document);
  const view = viewsOf(sheetByName(copyOf, 'A')!).find((v) => keyOf(v) === handle)!;
  const command = must(editDocument('ViewByHand', copyOf, () => applyViewEdit(view, edit)));
  return { command, view: viewsOf(sheetByName(stored(document, command), 'A')!)[0] };
}

describe('a view edited by hand on a document is one command', () => {
  it('moves a view with a round clip, the clip with it', () => {
    const { document, handle } = sheetWith('round');
    const before = viewsOf(sheetByName(document, 'A')!)[0];
    const box = viewportViewOf(before)!.box;
    const { command, view } = run(document, handle, { box: [box[0] + 7, box[1] - 4, box[2] + 7, box[3] - 4], centre: viewportViewOf(before)!.centre, scale: viewportViewOf(before)!.scale, show: false });
    expect(command.operations.length).toBeGreaterThan(0);
    expect(view.center.x).toBeCloseTo(before.center.x + 7, 9);
    const was = (before.boundary as LwPolyline).vertices[0].location;
    const now = (view.boundary as LwPolyline).vertices[0].location;
    expect([now.x - was.x, now.y - was.y]).toEqual([7, -4]);
  });

  it('resizes a view with a polygon clip: the clip is scaled with the frame, what it shows keeps its scale', () => {
    const { document, handle } = sheetWith('polygon');
    const before = viewsOf(sheetByName(document, 'A')!)[0];
    const seen = viewportViewOf(before)!;
    const [x0, y0] = [before.center.x - before.width / 2, before.center.y - before.height / 2];
    const { view } = run(document, handle, { box: [x0, y0, x0 + before.width * 2, y0 + before.height], centre: seen.centre, scale: seen.scale, show: false });
    expect(view.width).toBeCloseTo(before.width * 2, 9);
    const a = (view.boundary as LwPolyline).vertices[0].location;
    expect(a.x).toBeCloseTo(x0 + (20 - x0) * 2, 6);
    expect(viewportViewOf(view)!.scale).toBeCloseTo(seen.scale, 9);
  });

  it('pans and zooms a view turned by 30 degrees to the state the gesture ended in', () => {
    const { document, handle } = sheetWith(null);
    const before = viewsOf(sheetByName(document, 'A')!)[0];
    const seen = viewportViewOf(before)!;
    const want = { box: seen.box, centre: [seen.centre[0] + 120, seen.centre[1] - 45] as [number, number], scale: seen.scale / 2, show: true };
    const { command, view } = run(document, handle, want);
    expect(command.operations.length).toBeGreaterThan(0);
    const after = viewportViewOf(view)!;
    expect(after.centre[0]).toBeCloseTo(want.centre[0], 6);
    expect(after.centre[1]).toBeCloseTo(want.centre[1], 6);
    expect(after.scale).toBeCloseTo(want.scale, 9);
    expect(after.twist).toBeCloseTo((30 * Math.PI) / 180, 12);
  });
});
