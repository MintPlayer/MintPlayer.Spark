import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromRecords, LwPolyline, readDxf, toRecords, Viewport, XY, XYZ, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { isRefusal, keyOf } from './document-edit';
import { newSheetPlan, pageSetup, sheetByName } from './sheet-plans';
import { addViewPlan, changeViewPlan, moveViewPlan, panThroughView, resizeView, resizeViewPlan, viewFit, viewsOf, zoomThroughView } from './view-plans';
import { setViewportScale, viewportScaleOf } from './viewport-scale';

// The view's centre and the paper (annotation PRD D9), checked by numbers against the render library's reading of a viewport
// (`viewportViewOf`, `viewportPass`): the centre (group 12, 22) is counted in the turned system, relative to the target, and the model
// point at the frame's middle is target + R(-twist) * centre; a vector on the paper is R(-twist) * vector * scale in the model.

const deg = (d: number): number => (d * Math.PI) / 180;

/** The model point under a point of the paper, written out from the render library's formulas. */
function modelAt(view: Viewport, paper: readonly [number, number]): [number, number] {
  const [c, s] = [Math.cos(view.twistAngle), Math.sin(view.twistAngle)];
  const centre = [view.viewTarget.x + c * view.viewCenter.x + s * view.viewCenter.y, view.viewTarget.y - s * view.viewCenter.x + c * view.viewCenter.y];
  const scale = view.viewHeight / view.height;
  const [du, dv] = [paper[0] - view.center.x, paper[1] - view.center.y];
  return [centre[0] + (c * du + s * dv) * scale, centre[1] + (-s * du + c * dv) * scale];
}

function viewport(twist: number): Viewport {
  const view = new Viewport();
  view.center = new XYZ(150, 100, 0);
  view.width = 200;
  view.height = 120;
  view.viewHeight = 120 * 500;
  view.viewTarget = new XYZ(17, 27, 0);
  view.viewCenter = new XY(1200, -3400);
  view.twistAngle = twist;
  return view;
}

const TWISTS = [0, deg(30), deg(90), deg(-120)];

describe('panning and zooming through a view keep the point under the pointer (D9)', () => {
  for (const twist of TWISTS) {
    it(`pans at a twist of ${Math.round((twist * 180) / Math.PI)} degrees`, () => {
      const view = viewport(twist);
      const pointer: [number, number] = [190, 70];
      const under = modelAt(view, pointer);
      // The drawing follows the pointer: the point that was under it is under it plus the drag.
      expect(panThroughView(view, 12, -7)).toBe(true);
      const after = modelAt(view, [pointer[0] + 12, pointer[1] - 7]);
      expect(after[0]).toBeCloseTo(under[0], 6);
      expect(after[1]).toBeCloseTo(under[1], 6);
    });

    it(`zooms at a twist of ${Math.round((twist * 180) / Math.PI)} degrees`, () => {
      const view = viewport(twist);
      const pointer: [number, number] = [210, 60];
      const under = modelAt(view, pointer);
      expect(zoomThroughView(view, 2, pointer)).toBe(true);
      expect(view.viewHeight).toBeCloseTo((120 * 500) / 2, 9);
      const after = modelAt(view, pointer);
      expect(after[0]).toBeCloseTo(under[0], 6);
      expect(after[1]).toBeCloseTo(under[1], 6);
    });

    it(`resizes at a twist of ${Math.round((twist * 180) / Math.PI)} degrees without sliding the drawing under the anchor`, () => {
      const view = viewport(twist);
      const anchor: [number, number] = [50, 40];
      const under = modelAt(view, anchor);
      expect(resizeView(view, [50, 40, 300, 190], anchor)).toBe(true);
      const after = modelAt(view, anchor);
      expect(after[0]).toBeCloseTo(under[0], 6);
      expect(after[1]).toBeCloseTo(under[1], 6);
      expect(view.viewHeight / view.height).toBeCloseTo(500, 9);
    });
  }
});

// ---- On a document ----

const fresh = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;

function stored(before: CadDocument, command: Command): CadDocument {
  const records = toRecords(before);
  for (const op of command.operations) {
    if (op.op === 'put') records.records.set(op.handle, op.record);
    else if (op.op === 'remove') records.records.delete(op.handle);
  }
  return fromRecords(records);
}

const must = (result: Command | { refused: string }): Command => {
  if (isRefusal(result)) throw new Error(`refused: ${result.refused}`);
  return result;
};

const copy = (document: CadDocument): CadDocument => fromRecords(toRecords(document));

/** A document with a sheet 'A' and one view, with the target not at the origin and a twist. */
function withView(twist: number): { document: CadDocument; handle: string } {
  let document = fresh();
  document = stored(document, must(newSheetPlan(document, 'A', pageSetup())));
  document = stored(document, must(addViewPlan(document, 'A', { kind: 'corners', a: [10, 10], b: [210, 130] }, { kind: 'window', min: [0, 0], max: [60, 60], scale: 500 }, { kind: 'angle', angle: twist })));
  const view = viewsOf(sheetByName(document, 'A')!)[0];
  view.viewTarget = new XYZ(17, 27, 0);
  document = copy(document);
  return { document, handle: keyOf(viewsOf(sheetByName(document, 'A')!)[0]) };
}

const viewOf = (document: CadDocument): Viewport => viewsOf(sheetByName(document, 'A')!)[0];
const middle = (view: Viewport): [number, number] => modelAt(view, [view.center.x, view.center.y]);

describe('turning and showing keep the centre where it is meant (D9, D10)', () => {
  it('keeps the middle of the view on the same spot of the drawing when it is turned, for any target', () => {
    const { document, handle } = withView(deg(30));
    const before = middle(viewOf(document));
    const turned = stored(document, must(changeViewPlan(copy(document), 'A', handle, { kind: 'turn', turn: { kind: 'angle', angle: deg(-120) } })));
    expect(viewOf(turned).twistAngle).toBeCloseTo(deg(-120), 9);
    const after = middle(viewOf(turned));
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[1]).toBeCloseTo(before[1], 6);
  });

  it('puts the middle of the asked rectangle in the middle of the view, at a twist and with a target', () => {
    const { document, handle } = withView(deg(90));
    const shown = stored(document, must(changeViewPlan(copy(document), 'A', handle, { kind: 'show', shows: { kind: 'window', min: [100, 200], max: [140, 260], scale: null } })));
    const at = middle(viewOf(shown));
    expect(at[0]).toBeCloseTo(120, 6);
    expect(at[1]).toBeCloseTo(230, 6);
  });
});

describe('a sheet whose paper unit is not a millimetre (D9)', () => {
  it('counts the scale with the sheet\'s millimetres per unit: a view of 0.12 paper units at 1000 mm each is 120 mm', () => {
    const view = new Viewport();
    view.height = 0.12;
    expect(setViewportScale(view, 500, 0.001, 1000)).toBe(true);
    expect(view.viewHeight).toBeCloseTo(0.12 * 1000 * 500 * 0.001, 9);
    expect(viewportScaleOf(view, 0.001, 1000)).toBeCloseTo(500, 9);
    expect(viewFit({ kind: 'current', center: [0, 0], height: 1, scale: 500 }, 0.2, 0.12, 0.001, 1000)?.viewHeight).toBeCloseTo(60, 9);
    expect(viewFit({ kind: 'current', center: [0, 0], height: 1, scale: 500 }, 200, 120, 0.001)?.viewHeight).toBeCloseTo(60, 9);
  });
});

describe('a view\'s clip goes with its frame (D9)', () => {
  function clipped(): { document: CadDocument; handle: string } {
    const made = withView(0);
    const document = stored(made.document, must(changeViewPlan(copy(made.document), 'A', made.handle, { kind: 'boundary', boundary: { points: [[20, 20], [200, 20], [110, 120]] } })));
    return { document, handle: keyOf(viewOf(document)) };
  }
  const points = (document: CadDocument): [number, number][] => (viewOf(document).boundary as LwPolyline).vertices.map((v) => [v.location.x, v.location.y]);

  it('moves with the frame', () => {
    const { document, handle } = clipped();
    const moved = stored(document, must(moveViewPlan(copy(document), 'A', handle, [5, -3])));
    expect(points(moved)).toEqual([[25, 17], [205, 17], [115, 117]]);
    expect(viewOf(moved).center.x).toBeCloseTo(viewOf(document).center.x + 5, 9);
  });

  it('is scaled with the frame when it is resized', () => {
    const { document, handle } = clipped();
    const view = viewOf(document);
    const [x0, y0] = [view.center.x - view.width / 2, view.center.y - view.height / 2];
    // The frame doubles in width and height from its lower left corner.
    const resized = stored(document, must(resizeViewPlan(copy(document), 'A', handle, [x0, y0, x0 + view.width * 2, y0 + view.height * 2], [x0, y0])));
    const [a] = points(resized);
    expect(a[0]).toBeCloseTo(x0 + (20 - x0) * 2, 6);
    expect(a[1]).toBeCloseTo(y0 + (20 - y0) * 2, 6);
  });
});
