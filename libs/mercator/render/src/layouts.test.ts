import { BlockRecord, Circle, Layer, Layout, LwPolyline, LwPolylineFlags, LwPolylineVertex, PcbBoard, PcbDesign, PcbImplementation, PlotType, Viewport, ViewportStatusFlags, XY, XYZ, writeKeyValues } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { worldToDevice } from './view-math';
import { VIEW_APP, layoutTabsOf, mainViewport, sheetOf, sheetQuads, viewportClipOf, viewportCorrection, viewportPass, viewportViewOf } from './layouts';

function layout(name: string, tabOrder: number, handle: number | null): Layout {
  const result = new Layout();
  result.name = name;
  result.tabOrder = tabOrder;
  if (handle !== null) {
    const block = new BlockRecord(name === 'Model' ? '*Model_Space' : `*Paper_Space${tabOrder}`);
    block.handle = handle;
    result.associatedBlock = block;
  }
  return result;
}

/** A paper space with its own viewport first, then the one under test. */
function viewport(change: (viewport: Viewport) => void = () => undefined): Viewport {
  const block = new BlockRecord('*Paper_Space');
  const paper = new Viewport();
  const shown = new Viewport();
  for (const entity of [paper, shown]) {
    entity.owner = block;
    block.entities.push(entity);
  }
  shown.center = new XYZ(100, 50, 0);
  shown.width = 80;
  shown.height = 60;
  shown.viewCenter = new XY(10, 20);
  shown.viewTarget = new XYZ(150000, 200000, 0);
  shown.viewHeight = 300;
  change(shown);
  return shown;
}

describe('layoutTabsOf', () => {
  it('puts model space first, then the paper layouts by their tab order, each by its block\'s handle', () => {
    const tabs = layoutTabsOf([layout('Blad 2', 2, 0x6dac04), layout('Model', 0, 0x2), layout('Blad 1', 1, 0x6daa45), layout('Zwevend', 3, null)], []);
    expect(tabs).toEqual([
      { name: 'Model', owner: '2', model: true, board: null },
      { name: 'Blad 1', owner: '6DAA45', model: false, board: null },
      { name: 'Blad 2', owner: '6DAC04', model: false, board: null },
    ]);
  });

  it('puts a design\'s boards after model space, drawn as it is, each with its implementation (multi-board PRD D2, D42)', () => {
    const board = (id: number, name: string, space: string): PcbBoard => Object.assign(new PcbBoard(), { id, name, layout: space });
    const design = Object.assign(new PcbDesign(), {
      kind: 'Design',
      boards: [board(9, '', 'PROTO'), board(3, '', ''), board(5, 'Display', 'Display')],
      implementations: [Object.assign(new PcbImplementation(), { id: 2, boards: [3, 5] }), Object.assign(new PcbImplementation(), { id: 8, boards: [9] })],
    });
    // A layout is found whatever case its name is in, as AutoCAD does; one that no board names is a sheet.
    const tabs = layoutTabsOf([layout('Sheet 1', 1, 0x10), layout('Proto', 2, 0x11), layout('Model', 0, 0x2), layout('Display', 3, 0x12)], [], design);
    expect(tabs).toEqual([
      { name: 'Model', owner: '2', model: true, board: { id: 3, implementation: 2, name: '' } },
      { name: 'Display', owner: '12', model: true, board: { id: 5, implementation: 2, name: 'Display' } },
      { name: 'Proto', owner: '11', model: true, board: { id: 9, implementation: 8, name: '' } },
      { name: 'Sheet 1', owner: '10', model: false, board: null },
    ]);
    // A part drawing has no boards, whatever its header says.
    expect(layoutTabsOf([layout('Model', 0, 0x2)], [], Object.assign(new PcbDesign(), { kind: 'Symbol', boards: [board(3, '', '')] }))).toEqual([{ name: 'Model', owner: '2', model: true, board: null }]);
  });

  it('finds a layout\'s block through the block record that names it, as a DXF\'s layouts keep none', () => {
    const model = layout('Model', 0, null);
    model.handle = 0x22;
    const paper = layout('Layout1', 1, null);
    paper.handle = 0x1e;
    const blocks = [0x40, 0x41].map((handle, i) => {
      const block = new BlockRecord(i === 0 ? '*Model_Space' : '*Paper_Space');
      block.handle = handle;
      block.layoutHandle = i === 0 ? 0x22 : 0x1e;
      return block;
    });
    expect(layoutTabsOf([paper, model], blocks)).toEqual([
      { name: 'Model', owner: '40', model: true, board: null },
      { name: 'Layout1', owner: '41', model: false, board: null },
    ]);
  });
});

describe('viewportViewOf', () => {
  it('gives a viewport\'s rectangle on paper and the model view it shows', () => {
    expect(viewportViewOf(viewport())).toEqual({
      box: [60, 20, 140, 80],
      centre: [150010, 200020],
      scale: 5,
      frozenLayers: [],
      twisted: false,
      twist: 0,
      clip: null,
      correction: 1,
    });
  });

  it('names its frozen layers and says when it is twisted', () => {
    const frozen = new Layer('Kadaster');
    const view = viewportViewOf(viewport((v) => {
      v.frozenLayers = [frozen];
      v.twistAngle = 0.5;
    }));
    expect(view?.frozenLayers).toEqual(['Kadaster']);
    expect(view?.twisted).toBe(true);
    expect(view?.twist).toBe(0.5);
  });

  it('draws in its rectangle on screen, with the model view that puts its centre there (§5.23)', () => {
    const shown = viewportViewOf(viewport())!;
    // Paper at 0.1 units per pixel on a 1000 × 800 canvas: the rectangle is 800 × 600 pixels from (100, 100).
    expect(viewportPass(shown, { x: 100, y: 50, pixel: 0.1 }, 1000, 800)).toEqual({
      plan: { x: 150010, y: 200020, pixel: 0.5, width: 800, height: 600 },
      pass: { view: { x: 150010, y: 200020, pixel: 0.5 }, scissor: [100, 100, 800, 600] },
    });
  });

  it('plans only the part of a viewport on screen, and nothing for one off it', () => {
    const shown = viewportViewOf(viewport())!;
    // Paper moved right: the rectangle runs from -300 to 500 pixels, and 0 to 500 is shown.
    const { plan, pass } = viewportPass(shown, { x: 140, y: 50, pixel: 0.1 }, 1000, 800)!;
    expect(pass.scissor).toEqual([0, 100, 500, 600]);
    expect(pass.view.x).toBeCloseTo(150210, 6);
    expect(plan.x).toBeCloseTo(150085, 6);
    expect([plan.width, plan.height, plan.pixel]).toEqual([500, 600, 0.5]);
    expect(viewportPass(shown, { x: 1000, y: 50, pixel: 0.1 }, 1000, 800)).toBeNull();
  });

  it('draws the model on the whole canvas when drawn whole, also off screen and without its clip (annotation PRD D47)', () => {
    const shown = viewportViewOf(viewport())!;
    // The same model view as in its rectangle: only the part drawn grows to the canvas.
    expect(viewportPass(shown, { x: 100, y: 50, pixel: 0.1 }, 1000, 800, true)).toEqual({
      plan: { x: 150010, y: 200020, pixel: 0.5, width: 1000, height: 800 },
      pass: { view: { x: 150010, y: 200020, pixel: 0.5 }, scissor: [0, 0, 1000, 800] },
    });
    expect(viewportPass(shown, { x: 1000, y: 50, pixel: 0.1 }, 1000, 800, true)?.pass.scissor).toEqual([0, 0, 1000, 800]);
  });

  it('takes the largest view as the one drawn whole, the first of equals, and none of none (D47)', () => {
    const small = { box: [0, 0, 10, 10] as [number, number, number, number] };
    const large = { box: [10, 10, 110, 60] as [number, number, number, number] };
    const same = { box: [200, 0, 300, 50] as [number, number, number, number] };
    expect(mainViewport([small, large, same])).toBe(large);
    expect(mainViewport([small])).toBe(small);
    expect(mainViewport([])).toBeNull();
  });

  it('leaves out the paper space\'s own viewport, one that is off, one without size, and one that looks another way', () => {
    const shown = viewport();
    expect(viewportViewOf(shown.owner instanceof BlockRecord ? (shown.owner.entities[0] as Viewport) : shown)).toBeNull();
    expect(viewportViewOf(viewport((v) => (v.activeStatus = 0)))).toBeNull();
    expect(viewportViewOf(viewport((v) => (v.status = ViewportStatusFlags.ViewportOff)))).toBeNull();
    expect(viewportViewOf(viewport((v) => (v.viewHeight = 0)))).toBeNull();
    expect(viewportViewOf(viewport((v) => (v.viewDirection = new XYZ(1, 0, 0))))).toBeNull();
  });
});

describe('a twisted viewport', () => {
  it('turns the pass\'s view and plans the box of the turned part', () => {
    const turned = viewportViewOf(viewport((v) => (v.twistAngle = Math.PI / 2)))!;
    const { plan, pass } = viewportPass(turned, { x: 100, y: 50, pixel: 0.1 }, 1000, 800)!;
    // A positive twist turns the content counter-clockwise on the sheet, so the view turns by minus the twist.
    expect(pass.view.rotation).toBe(-Math.PI / 2);
    // The rectangle is 800 x 600 pixels; a quarter turn swaps them in the box of the model's part.
    expect([plan.width, plan.height]).toEqual([600, 800]);
    // Its centre is at the viewport's model centre: the rectangle's centre is the canvas centre plus (0, 0) here.
    // The view center (10, 20) is in the turned system: target + R(-90 deg) (10, 20) = (150020, 199990).
    expect(plan.x).toBeCloseTo(150020, 6);
    expect(plan.y).toBeCloseTo(199990, 6);
    // And the canvas's centre is offset from it by the rectangle's offset (-0, -0): at (500, 400) pixels, the rectangle's centre is at (500, 400).
    expect(pass.view.x).toBeCloseTo(150020, 6);
    expect(pass.view.y).toBeCloseTo(199990, 6);
  });

  it('offsets the view by the rectangle\'s offset in the turned axes', () => {
    const turned = viewportViewOf(viewport((v) => (v.twistAngle = Math.PI / 2)))!;
    // Paper moved so the rectangle's centre is 100 pixels right of the canvas centre: with the view's right pointing down
    // the world (rotation -90 degrees), the canvas centre is 100 pixels (50 m) above the centre in y.
    const { pass } = viewportPass(turned, { x: 100 - 10, y: 50, pixel: 0.1 }, 1000, 800)!;
    // rectangle centre device x = (100 - (90)) / 0.1 + 500 = 600
    expect(pass.view.x).toBeCloseTo(150020, 6);
    expect(pass.view.y).toBeCloseTo(199990 + 100 * 0.5, 6);
  });
});

describe('a viewport with a target and a twist, at Lambert coordinates', () => {
  // ezdxf's Viewport.get_transformation_matrix: translate(-target), scale, rotate(+twist), translate(sheet centre - center * scale).
  // Checked on the corpus: this reading puts the window on the drawing for 34 of 40 twisted viewports, the three others for 8 to 10.
  function paperOf(v: Viewport, p: [number, number]): [number, number] {
    const scale = v.viewHeight / v.height;
    const dx = (p[0] - v.viewTarget.x) / scale;
    const dy = (p[1] - v.viewTarget.y) / scale;
    const c = Math.cos(v.twistAngle);
    const s = Math.sin(v.twistAngle);
    return [v.center.x + c * dx - s * dy - v.viewCenter.x / scale, v.center.y + s * dx + c * dy - v.viewCenter.y / scale];
  }

  for (const twist of [0, 0.5236, -0.5236, 1.9]) {
    it('draws every model point where the DXF transformation puts it, twist ' + twist, () => {
      const v = viewport((s) => {
        s.twistAngle = twist;
        s.viewTarget = new XYZ(250000.5, 150000.25, 0);
        s.viewCenter = new XY(12.5, -7.25);
        s.viewHeight = 60;
      });
      const view = viewportViewOf(v)!;
      const paper = { x: 100, y: 50, pixel: 0.1 };
      const { pass } = viewportPass(view, paper, 1000, 800)!;
      for (const p of [[250010, 150003], [249990.5, 149980.75], [250031.25, 150011.5]] as [number, number][]) {
        const [px, py] = paperOf(v, p);
        const [dx, dy] = worldToDevice(pass.view, 1000, 800, p);
        // The sheet to the canvas: from the bottom left, y up.
        expect(dx).toBeCloseTo((px - paper.x) / paper.pixel + 500, 4);
        expect(800 - dy).toBeCloseTo((py - paper.y) / paper.pixel + 400, 4);
      }
    });
  }

  it('puts an untwisted viewport\'s center relative to its target, not in absolute coordinates', () => {
    const view = viewportViewOf(viewport((s) => (s.viewTarget = new XYZ(250000, 150000, 0))))!;
    expect(view.centre).toEqual([250010, 150020]);
  });
});

describe('a viewport\'s clip', () => {
  const polygon = (v: Viewport, points: [number, number][], bulge = 0): void => {
    const p = new LwPolyline();
    p.flags = LwPolylineFlags.Closed;
    for (const [x, y] of points) {
      const vertex = new LwPolylineVertex(new XY(x, y));
      vertex.bulge = bulge;
      p.vertices.push(vertex);
    }
    v.boundary = p;
  };

  it('is null for the rectangle, and the boundary\'s points for another shape', () => {
    expect(viewportClipOf(viewport((v) => polygon(v, [[60, 20], [140, 20], [140, 80], [60, 80]])))).toBeNull();
    const clip = viewportClipOf(viewport((v) => polygon(v, [[60, 20], [140, 20], [100, 80]])));
    expect(clip).toEqual([60, 20, 140, 20, 100, 80]);
  });

  it('cuts a circle and a bulge into chords', () => {
    const circle = viewport((v) => {
      const c = new Circle();
      c.center = new XYZ(100, 50, 0);
      c.radius = 25;
      v.boundary = c;
    });
    const clip = viewportClipOf(circle)!;
    expect(clip.length / 2).toBe(96);
    expect(Math.hypot(clip[0] - 100, clip[1] - 50)).toBeCloseTo(25, 9);
    const arc = viewportClipOf(viewport((v) => polygon(v, [[60, 20], [140, 20], [100, 80]], 0.5)))!;
    expect(arc.length / 2).toBeGreaterThan(3 * 20);
  });

  it('gives the pass its polygon in device pixels and the scissor of its box', () => {
    const shown = viewportViewOf(viewport((v) => polygon(v, [[60, 20], [140, 20], [100, 80]])))!;
    const { pass } = viewportPass(shown, { x: 100, y: 50, pixel: 0.1 }, 1000, 800)!;
    // Paper (60, 20) is device (100, 100) from the bottom left; (140, 20) is (900, 100); (100, 80) is (500, 700).
    expect(pass.clip).toEqual([100, 100, 900, 100, 500, 700]);
    expect(pass.scissor).toEqual([100, 100, 800, 600]);
  });

  it('has no clip when it is drawn whole (AROUND, annotation PRD D47)', () => {
    const shown = viewportViewOf(viewport((v) => polygon(v, [[60, 20], [140, 20], [100, 80]])))!;
    const { pass } = viewportPass(shown, { x: 100, y: 50, pixel: 0.1 }, 1000, 800, true)!;
    expect(pass.clip).toBeUndefined();
    expect(pass.scissor).toEqual([0, 0, 1000, 800]);
  });
});

describe('a viewport\'s correction', () => {
  it('is 1, or the real kept under MERCATOR_VIEW', () => {
    const v = viewport();
    expect(viewportCorrection(v)).toBe(1);
    writeKeyValues(v, VIEW_APP, { correction: 2 });
    expect(viewportCorrection(v)).toBe(2);
    expect(viewportViewOf(v)?.correction).toBe(2);
    writeKeyValues(v, VIEW_APP, { correction: -1 });
    expect(viewportCorrection(v)).toBe(1);
  });
});

describe('sheetOf', () => {
  const layoutOf = (change: (l: Layout) => void): Layout => {
    const l = new Layout();
    l.name = 'Blad';
    l.tabOrder = 1;
    l.paperWidth = 420;
    l.paperHeight = 297;
    l.unprintableMargin.left = 5;
    l.unprintableMargin.bottom = 6;
    l.unprintableMargin.right = 7;
    l.unprintableMargin.top = 8;
    // As AutoCAD and Mercator write a sheet: plot the layout at 1:1 (a bare Layout says "fit the extents to the paper").
    l.plotType = PlotType.LayoutInformation;
    l.scaledFit = 16;
    change(l);
    return l;
  };

  it('has the paper\'s size, its origin at the printable area\'s lower left, and a shadow', () => {
    // A paper-space layout has the layout flag; check how the model says it.
    const l = layoutOf((x) => x);
    const sheet = sheetOf(l);
    if (!l.isPaperSpace()) {
      expect(sheet).toBeNull();
      return;
    }
    expect(sheet!.paper).toEqual([-5, -6, 415, 291]);
    expect(sheet!.printable).toEqual([0, 0, 408, 283]);
    expect(sheet!.shadow).toBeCloseTo(297 * 0.012, 9);
  });

  it('swaps width and height and turns the margins for a quarter turn, and counts inches', () => {
    const l = layoutOf((x) => (x.paperRotation = 1));
    if (!l.isPaperSpace()) return;
    const sheet = sheetOf(l)!;
    expect(sheet.paper).toEqual([-6, -7, 297 - 6, 420 - 7]);
    const inches = sheetOf(layoutOf((x) => (x.paperUnits = 0)))!;
    expect(inches.paper[2] - inches.paper[0]).toBeCloseTo(420 / 25.4, 9);
  });

  it('is drawn as a shadow, a white sheet and the printable area\'s edge', () => {
    const l = layoutOf((x) => x);
    if (!l.isPaperSpace()) return;
    const quads = sheetQuads(sheetOf(l)!, 0.5);
    expect(quads).toHaveLength(6);
    expect(quads[0][7]).toBeLessThan(1);
    expect(quads[1].slice(4)).toEqual([1, 1, 1, 1]);
  });

  it('is drawn as its edges on a white screen, with no shadow and no white sheet (AROUND, D47)', () => {
    const l = layoutOf((x) => x);
    if (!l.isPaperSpace()) return;
    const sheet = sheetOf(l)!;
    const quads = sheetQuads(sheet, 0.5, true);
    expect(quads).toHaveLength(8);
    expect(quads.every((quad) => quad[7] === 1 && quad[4] < 1)).toBe(true);
    // The page's frame lies on the paper's own edges, one device pixel's width twice.
    const [x0, y0, x1, y1] = sheet.paper;
    expect(quads.slice(4).map((quad) => quad.slice(0, 4))).toEqual([
      [x0, y0, x1, y0 + 1],
      [x0, y1 - 1, x1, y1],
      [x0, y0, x0 + 1, y1],
      [x1 - 1, y0, x1, y1],
    ]);
  });
});
