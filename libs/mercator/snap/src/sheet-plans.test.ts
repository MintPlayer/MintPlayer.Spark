import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyOperations, Circle, fromRecords, Layer, PartialDocument, PlotFlags, PlotType, readDxf, toRecords, Viewport, ViewportStatusFlags, XYZ, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { sheetOf } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { isRefusal, keyOf } from './document-edit';
import { sheetTemplateOf } from './sheet-template';
import {
  deleteSheetPlan,
  copySheetPlan,
  moveSheetPlan,
  newSheetPlan,
  pageSetup,
  pageSetupOf,
  pageSetupPlan,
  paperSides,
  paperSpec,
  renameSheetPlan,
  sheetByName,
  sheetFromTemplatePlan,
  sheetsOf,
  storedMargins,
} from './sheet-plans';
import {
  addViewPlan,
  changeViewPlan,
  deleteViewPlan,
  nearestViewScale,
  panThroughView,
  resizeView,
  twistOf,
  viewFit,
  viewsOf,
  viewStateOf,
  viewThroughPlan,
  zoomThroughView,
} from './view-plans';
import { setViewportScale, viewportScaleOf } from './viewport-scale';
import { viewCentreOf } from './view-geometry';

// Sheets and the views on them (annotation PRD D9, D10, D22, D24), planned on a document made from the library's template and stored as commands.

const fresh = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;

/** What a plan does, stored: the command's operations applied to the document's own records, and read back. */
function stored(before: CadDocument, command: Command): CadDocument {
  const records = toRecords(before);
  for (const op of command.operations) {
    if (op.op === 'put') records.records.set(op.handle, op.record);
    else if (op.op === 'remove') records.records.delete(op.handle);
  }
  return fromRecords(records);
}

/** A copy of a document: a plan changes the document it is given. */
const copy = (document: CadDocument): CadDocument => fromRecords(toRecords(document));

const names = (document: CadDocument): string[] => sheetsOf(document).map((l) => l.name);

const must = (result: Command | { refused: string }): Command => {
  if (isRefusal(result)) throw new Error(`refused: ${result.refused}`);
  return result;
};

/** A document with a sheet 'A' made by the plan, applied (as the worker would). */
function withSheet(name = 'A', setup = pageSetup()): CadDocument {
  const document = fresh();
  return stored(document, must(newSheetPlan(document, name, setup)));
}

describe('paper (D10)', () => {
  it('is an A size, either way round, or an A size with any length, or free', () => {
    expect(paperSides(paperSpec({ size: 'A3', landscape: true }))).toEqual([420, 297]);
    expect(paperSides(paperSpec({ size: 'A4', landscape: false }))).toEqual([210, 297]);
    expect(paperSides(paperSpec({ size: 'A1', length: 2500, landscape: true }))).toEqual([2500, 594]);
    expect(paperSides(paperSpec({ size: null, width: 1000, height: 300, landscape: true }))).toEqual([1000, 300]);
    expect(paperSides(paperSpec({ size: 'A9' }))).toBeNull();
    expect(paperSides(paperSpec({ size: null, width: 0, height: 300 }))).toBeNull();
  });

  it('has margins that go round with the plot rotation, so the sheet shows them where they were given', () => {
    const margins = { left: 10, bottom: 20, right: 30, top: 40 };
    for (const rotation of [0, 1, 2, 3]) {
      const stored = storedMargins(margins, rotation);
      // The renderer turns them back: what it shows is what was given.
      const document = fresh();
      // A sheet as Mercator writes it: the layout plotted at 1:1 from the printable area's corner.
      const plot = { plotType: PlotType.LayoutInformation, scaledFit: 16, flags: PlotFlags.UseStandardScale, standardScale: 1, numeratorScale: 1, denominatorScale: 1, plotOriginX: 0, plotOriginY: 0 };
      const layout = sheetOf({ isPaperSpace: () => true, unprintableMargin: stored, paperUnits: 1, paperWidth: 210, paperHeight: 297, paperRotation: rotation, ...plot } as never);
      const seen = rotation % 2 === 1 ? [297, 210] : [210, 297];
      expect(layout?.printable[2]).toBeCloseTo(seen[0] - margins.left - margins.right, 9);
      expect(layout?.printable[3]).toBeCloseTo(seen[1] - margins.bottom - margins.top, 9);
      expect(layout?.paper[0]).toBeCloseTo(-margins.left, 9);
      expect(layout?.paper[1]).toBeCloseTo(-margins.bottom, 9);
      void document;
    }
  });
});

describe('a new sheet (D9)', () => {
  it('has its paper, margins and plot setup, and is the file\'s own layout', () => {
    const document = withSheet('Plan 1', pageSetup({ paper: paperSpec({ size: 'A3', landscape: true }), margins: { left: 10, bottom: 10, right: 10, top: 10 }, plotStyleTable: 'office.ctb', scaleLineWeights: true }));
    const layout = sheetByName(document, 'plan 1')!;
    expect(layout.name).toBe('Plan 1');
    expect(layout.paperSize).toBe('ISO_A3_(297.00_x_420.00_MM)');
    const sheet = sheetOf(layout)!;
    expect(sheet.printable).toEqual([0, 0, 400, 277]);
    expect(layout.styleSheet).toBe('office.ctb');
    expect(pageSetupOf(layout)).toEqual(
      pageSetup({ paper: { size: 'A3', length: null, width: 297, height: 420, landscape: true }, margins: { left: 10, bottom: 10, right: 10, top: 10 }, plotStyleTable: 'office.ctb', scaleLineWeights: true }),
    );
    expect(viewsOf(layout)).toEqual([]);
  });

  it('refuses a name that is empty, taken, the model tab\'s or has a character a layout has no place for; and paper that is no paper or margins that leave nothing', () => {
    const document = withSheet('A');
    expect(newSheetPlan(document, '', pageSetup())).toEqual({ refused: 'empty' });
    expect(newSheetPlan(document, 'a', pageSetup())).toEqual({ refused: 'taken' });
    expect(newSheetPlan(document, 'Model', pageSetup())).toEqual({ refused: 'model' });
    expect(newSheetPlan(document, 'a/b', pageSetup())).toEqual({ refused: 'invalid' });
    expect(newSheetPlan(document, 'B', pageSetup({ paper: paperSpec({ size: 'A9' }) }))).toEqual({ refused: 'size' });
    expect(newSheetPlan(document, 'B', pageSetup({ margins: { left: 300, bottom: 0, right: 200, top: 0 } }))).toEqual({ refused: 'margin' });
  });

  it('is a command of records only: the layout, its paper block and the sheet viewport are new, and nothing else changes', () => {
    const document = fresh();
    const was = names(document);
    const command = must(newSheetPlan(copy(document), 'A', pageSetup()));
    expect(command.operations.length).toBeGreaterThan(2);
    expect(command.operations.every((o) => o.op === 'put')).toBe(true);
    // Undo removes what is new and puts back what was changed (the layout dictionary, the block table).
    expect(command.inverses.some((o) => o.op === 'remove')).toBe(true);
    const made = stored(document, command);
    expect(names(made)).toEqual([...was, 'A']);
    expect(names(stored(made, { name: 'undo', operations: command.inverses, inverses: [] }))).toEqual(was);
  });

  it('is there in the document the worker has open, renamed too, and gone again on undo', () => {
    // The worker applies a command to its open document, not to records read again. The command puts the layout dictionary
    // again; the root dictionary held the old one, so a new sheet had no tab (found by Stage 4's browser tests).
    const document = fresh();
    const partial = PartialDocument.open(toRecords(document));
    const was = names(partial.document);
    const made = must(newSheetPlan(copy(document), 'A', pageSetup()));
    applyOperations(partial, made.operations);
    expect(names(partial.document)).toEqual([...was, 'A']);
    expect(sheetByName(partial.document, 'A')!.associatedBlock).not.toBeNull();

    const renamed = must(renameSheetPlan(stored(document, made), 'A', 'Plan'));
    applyOperations(partial, renamed.operations);
    expect(names(partial.document)).toEqual([...was, 'Plan']);
    applyOperations(partial, renamed.inverses);
    applyOperations(partial, made.inverses);
    expect(names(partial.document)).toEqual(was);
  });
});

describe('rename, copy, move, delete (D9)', () => {
  it('renames, and refuses a name another sheet has', () => {
    let document = withSheet('A');
    document = stored(document, must(newSheetPlan(document, 'B', pageSetup())));
    expect(renameSheetPlan(document, 'A', 'b')).toEqual({ refused: 'taken' });
    expect(renameSheetPlan(document, 'Nope', 'C')).toEqual({ refused: 'unknown' });
    const renamed = stored(document, must(renameSheetPlan(copy(document), 'A', 'Plan')));
    expect(names(renamed).sort()).toEqual(['B', 'Layout1', 'Plan']);
  });

  it('copies with its setup and views, in tab order after the others, and moves', () => {
    let document = withSheet('A', pageSetup({ plotStyleTable: 'x.ctb' }));
    document = stored(document, must(addViewPlan(document, 'A', { kind: 'corners', a: [10, 10], b: [200, 150] }, { kind: 'window', min: [0, 0], max: [100, 100], scale: null })));
    document = stored(document, must(copySheetPlan(document, 'A', 'A copy')));
    expect(names(document)).toEqual(['Layout1', 'A', 'A copy']);
    const copy = sheetByName(document, 'A copy')!;
    expect(copy.styleSheet).toBe('x.ctb');
    expect(viewsOf(copy)).toHaveLength(1);
    document = stored(document, must(moveSheetPlan(document, 'A copy', 0)));
    expect(names(document)).toEqual(['A copy', 'Layout1', 'A']);
  });

  it('deletes a sheet with what is on it, but never the last one', () => {
    let document = withSheet('A');
    document = stored(document, must(addViewPlan(document, 'A', { kind: 'sheet' }, { kind: 'window', min: [0, 0], max: [10, 10], scale: 500 })));
    const view = viewsOf(sheetByName(document, 'A')!)[0];
    const command = must(deleteSheetPlan(copy(document), 'A'));
    // The view goes with the sheet: its record is removed too.
    expect(command.operations).toContainEqual({ op: 'remove', handle: keyOf(view) });
    document = stored(document, must(deleteSheetPlan(copy(document), 'Layout1')));
    expect(deleteSheetPlan(copy(document), 'A')).toEqual({ refused: 'last' });
    document = stored(document, must(newSheetPlan(document, 'B', pageSetup())));
    expect(names(stored(document, must(deleteSheetPlan(copy(document), 'A'))))).toEqual(['B']);
  });

  it('changes the page setup, only what is given', () => {
    const document = withSheet('A');
    const command = must(pageSetupPlan(copy(document), 'A', { plotStyleTable: 'mono.ctb', plotOriginX: 5, scaleLineWeights: true }));
    const changed = pageSetupOf(sheetByName(stored(document, command), 'A')!);
    expect([changed.plotStyleTable, changed.plotOriginX, changed.scaleLineWeights, changed.paper.size]).toEqual(['mono.ctb', 5, true, 'A3']);
    expect(pageSetupPlan(document, 'A', { margins: { left: -1, bottom: 0, right: 0, top: 0 } })).toEqual({ refused: 'margin' });
  });
});

describe('a template (D24)', () => {
  it('keeps the setup, the places of the views and the paper\'s shapes; a new sheet from it has them at the scale asked', () => {
    let source = withSheet('Plan');
    source = stored(source, must(addViewPlan(source, 'Plan', { kind: 'corners', a: [10, 20], b: [210, 170] }, { kind: 'window', min: [0, 0], max: [10, 10], scale: 500 }, { kind: 'angle', angle: 0.5 })));
    // A circle drawn on the paper, standing in for a logo.
    const paper = sheetByName(source, 'Plan')!.associatedBlock!;
    const logo = new Circle();
    logo.handle = source.header.handleSeed;
    source.header.handleSeed = logo.handle + 1;
    logo.radius = 5;
    logo.layer = source.layers.get('0');
    logo.owner = paper;
    paper.entities.push(logo);
    source = fromRecords(toRecords(source));
    const template = sheetTemplateOf(source, 'Plan', 'invented-drawing', 'EPSG:31370');
    if (isRefusal(template)) throw new Error(template.refused);
    expect(template.setup.paper.size).toBe('A3');
    expect(template.views).toHaveLength(1);
    expect(template.views[0]).toMatchObject({ center: [110, 95], width: 200, height: 150, twist: 0.5 });
    expect(template.views[0]).not.toHaveProperty('viewCenter');
    expect(template.payload?.shapes).toHaveLength(1);
    expect(template.payload?.shapes[0][0][1].$t).toBe('Circle');
    const target = fresh();
    const made = stored(target, must(sheetFromTemplatePlan(target, template, 'From template', 250)));
    const layout = sheetByName(made, 'From template')!;
    const [view] = viewsOf(layout);
    expect(viewportScaleOf(view)).toBeCloseTo(250, 9);
    expect(view.twistAngle).toBe(0.5);
    expect(sheetFromTemplatePlan(target, template, 'x', 0)).toEqual({ refused: 'scale' });
    expect(sheetFromTemplatePlan(made, template, 'from template', 100)).toEqual({ refused: 'taken' });
    // Without a place to look at, the view shows the model's origin: nothing of a drawing in a national grid (D34).
    const centre = viewCentreOf(view);
    expect(centre[0]).toBeCloseTo(0, 9);
    expect(centre[1]).toBeCloseTo(0, 9);
    // Given the middle of the model, the view shows that, turned as the template's was.
    const looked = stored(target, must(sheetFromTemplatePlan(target, template, 'Looking', 250, { look: [152005, 168015] })));
    const [there] = viewsOf(sheetByName(looked, 'Looking')!);
    const middle = viewCentreOf(there);
    expect(middle[0]).toBeCloseTo(152005, 6);
    expect(middle[1]).toBeCloseTo(168015, 6);
    expect(there.twistAngle).toBe(0.5);
    expect(viewportScaleOf(there)).toBeCloseTo(250, 9);
  });
});

describe('views (D9, D10, D22)', () => {
  const shows = { kind: 'window', min: [0, 0], max: [100, 50], scale: null } as const;

  it('fits a window, or takes a scale, or the current view', () => {
    expect(viewFit(shows, 100, 50)).toEqual({ center: [50, 25], viewHeight: 50 });
    // A window wider than the frame: the width decides.
    expect(viewFit({ kind: 'window', min: [0, 0], max: [200, 50], scale: null }, 100, 50)?.viewHeight).toBe(100);
    expect(viewFit({ ...shows, scale: 500 }, 100, 50)?.viewHeight).toBeCloseTo(25, 9);
    expect(viewFit({ kind: 'current', center: [1, 2], height: 30, scale: null }, 100, 50)).toEqual({ center: [1, 2], viewHeight: 30 });
    expect(viewFit(shows, 0, 50)).toBeNull();
    expect(nearestViewScale(480)).toBe(500);
    expect(nearestViewScale(60)).toBe(50);
  });

  it('turns: north up, along a picked line, or by an angle', () => {
    expect(twistOf({ kind: 'north' })).toBe(0);
    expect(twistOf({ kind: 'north' }, Math.PI / 2 + 0.2)).toBeCloseTo(0.2, 12);
    expect(twistOf({ kind: 'line', from: [0, 0], to: [1, 1] })).toBeCloseTo(Math.PI / 4, 12);
    expect(twistOf({ kind: 'line', from: [3, 3], to: [3, 3] })).toBe(0);
    expect(twistOf({ kind: 'angle', angle: 3 * Math.PI })).toBeCloseTo(Math.PI, 12);
  });

  it('is added by two corners, or over the whole sheet inside its margins, at the scale asked', () => {
    let document = withSheet('A', pageSetup({ margins: { left: 10, bottom: 10, right: 10, top: 10 } }));
    document = stored(document, must(addViewPlan(document, 'A', { kind: 'corners', a: [200, 100], b: [20, 20] }, { ...shows, scale: 500 })));
    document = stored(document, must(addViewPlan(document, 'A', { kind: 'sheet' }, shows, { kind: 'line', from: [0, 0], to: [0, 1] })));
    const [first, whole] = viewsOf(sheetByName(document, 'A')!);
    expect([first.center.x, first.center.y, first.width, first.height]).toEqual([110, 60, 180, 80]);
    expect(viewportScaleOf(first)).toBeCloseTo(500, 9);
    expect([whole.width, whole.height]).toEqual([400, 277]);
    expect(whole.twistAngle).toBeCloseTo(Math.PI / 2, 12);
    expect(addViewPlan(document, 'A', { kind: 'corners', a: [0, 0], b: [0, 50] }, shows)).toEqual({ refused: 'small' });
    expect(addViewPlan(document, 'Nope', { kind: 'sheet' }, shows)).toEqual({ refused: 'unknown' });
  });

  it('changes scale, turn, lock, on/off, frozen layers and correction; a locked view keeps its scale', () => {
    let document = withSheet('A');
    const layer = new Layer('Kadaster');
    layer.handle = document.header.handleSeed;
    document.header.handleSeed = layer.handle + 1;
    document.layers.add(layer);
    document = fromRecords(toRecords(document));
    document = stored(document, must(addViewPlan(document, 'A', { kind: 'corners', a: [10, 10], b: [110, 60] }, shows)));
    const handle = keyOf(viewsOf(sheetByName(document, 'A')!)[0]);
    const apply = (change: Parameters<typeof changeViewPlan>[3]) => {
      document = stored(document, must(changeViewPlan(document, 'A', handle, change)));
      return viewStateOf(viewsOf(sheetByName(document, 'A')!)[0]);
    };
    expect(apply({ kind: 'scale', scale: 250 }).scale).toBeCloseTo(250, 9);
    expect(apply({ kind: 'turn', turn: { kind: 'angle', angle: 0.3 } }).twist).toBeCloseTo(0.3, 12);
    expect(apply({ kind: 'freeze', layers: ['Kadaster'], frozen: true }).frozen).toEqual(['Kadaster']);
    expect(apply({ kind: 'freeze', layers: ['kadaster'], frozen: false }).frozen).toEqual([]);
    expect(changeViewPlan(document, 'A', handle, { kind: 'freeze', layers: ['Nope'], frozen: true })).toEqual({ refused: 'unknownLayer' });
    expect(apply({ kind: 'correction', factor: 2 }).correction).toBe(2);
    expect(apply({ kind: 'correction', factor: null }).correction).toBe(1);
    expect(changeViewPlan(document, 'A', handle, { kind: 'correction', factor: -1 })).toEqual({ refused: 'correction' });
    expect(apply({ kind: 'on', on: false }).on).toBe(false);
    expect(apply({ kind: 'lock', locked: true }).locked).toBe(true);
    expect(changeViewPlan(document, 'A', handle, { kind: 'scale', scale: 100 })).toEqual({ refused: 'locked' });
    expect(changeViewPlan(document, 'A', handle, { kind: 'turn', turn: { kind: 'north' } })).toEqual({ refused: 'locked' });
    expect(apply({ kind: 'lock', locked: false }).locked).toBe(false);
    expect(changeViewPlan(document, 'A', 'FFFF', { kind: 'lock', locked: true })).toEqual({ refused: 'unknownView' });
  });

  it('gets a boundary from points, or a closed shape of the sheet, and loses it; the shape goes with a deleted view', () => {
    let document = withSheet('A');
    document = stored(document, must(addViewPlan(document, 'A', { kind: 'corners', a: [10, 10], b: [110, 60] }, shows)));
    const handle = keyOf(viewsOf(sheetByName(document, 'A')!)[0]);
    document = stored(document, must(changeViewPlan(document, 'A', handle, { kind: 'boundary', boundary: { points: [[10, 10], [110, 10], [60, 60]] } })));
    const clipped = viewsOf(sheetByName(document, 'A')!)[0];
    expect(clipped.boundary).not.toBeNull();
    expect((clipped.status & ViewportStatusFlags.NonRectangularClipping) !== 0).toBe(true);
    expect(viewStateOf(clipped).clipped).toBe(true);
    expect(changeViewPlan(document, 'A', handle, { kind: 'boundary', boundary: { points: [[0, 0], [1, 1]] } })).toEqual({ refused: 'boundary' });
    expect(changeViewPlan(document, 'A', handle, { kind: 'boundary', boundary: { handle: 'FFFF' } })).toEqual({ refused: 'boundary' });
    const deleted = must(deleteViewPlan(copy(document), 'A', handle));
    expect(deleted.operations.filter((o) => o.op === 'remove')).toHaveLength(2);
    document = stored(document, must(changeViewPlan(document, 'A', handle, { kind: 'boundary', boundary: null })));
    expect(viewsOf(sheetByName(document, 'A')!)[0].boundary).toBeNull();
  });

  it('is resized to show more or less at the same scale, the model under the opposite corner staying', () => {
    const view = new Viewport();
    view.center = new XYZ(100, 50, 0);
    view.width = 40;
    view.height = 20;
    view.viewHeight = 100;
    view.viewCenter = new (view.viewCenter.constructor as new (x: number, y: number) => typeof view.viewCenter)(1000, 2000);
    // The model under the lower left corner (80, 40): centre + (-20, -10) * 5.
    const under = [1000 - 100, 2000 - 50];
    expect(resizeView(view, [80, 40, 130, 70], [80, 40])).toBe(true);
    expect(viewportScaleOf(view, 1)).toBeCloseTo(5, 12);
    const scale = view.viewHeight / view.height;
    expect(view.viewCenter.x + (80 - view.center.x) * scale).toBeCloseTo(under[0], 9);
    expect(view.viewCenter.y + (40 - view.center.y) * scale).toBeCloseTo(under[1], 9);
    expect(resizeView(view, [80, 40, 80, 70], [80, 40])).toBe(false);
  });

  it('is panned and zoomed through, a locked view not; the point under the cursor stays', () => {
    const view = new Viewport();
    view.center = new XYZ(100, 50, 0);
    view.width = 40;
    view.height = 20;
    setViewportScale(view, 500, 1);
    const before = view.viewCenter.x;
    expect(panThroughView(view, 4, 0)).toBe(true);
    expect(view.viewCenter.x).toBeCloseTo(before - 4 * 500, 9);
    const scale = view.viewHeight / view.height;
    const model = (px: number) => view.viewCenter.x + (px - view.center.x) * scale;
    const was = model(110);
    expect(zoomThroughView(view, 2, [110, 50])).toBe(true);
    expect(view.viewHeight / view.height).toBeCloseTo(scale / 2, 9);
    expect(view.viewCenter.x + (110 - view.center.x) * (view.viewHeight / view.height)).toBeCloseTo(was, 9);
    expect(zoomThroughView(view, 0, [0, 0])).toBe(false);
    view.status = ViewportStatusFlags.ViewportZoomLocking;
    expect(panThroughView(view, 1, 1)).toBe(false);
    expect(zoomThroughView(view, 2, [0, 0])).toBe(false);
  });

  it('stores a pan as a command on the view', () => {
    let document = withSheet('A');
    document = stored(document, must(addViewPlan(document, 'A', { kind: 'corners', a: [10, 10], b: [110, 60] }, shows)));
    const handle = keyOf(viewsOf(sheetByName(document, 'A')!)[0]);
    const command = must(viewThroughPlan(document, 'A', handle, { kind: 'pan', dx: 5, dy: 0 }));
    expect(command.operations).toHaveLength(1);
    expect(viewThroughPlan(document, 'A', handle, { kind: 'zoom', factor: -1, about: [0, 0] })).toEqual({ refused: 'locked' });
  });
});
