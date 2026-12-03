import { BlockRecord, Layer, Layout, Viewport, ViewportStatusFlags, XY, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { layoutTabsOf, viewportPass, viewportViewOf } from './layouts';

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
      { name: 'Model', owner: '2', model: true },
      { name: 'Blad 1', owner: '6DAA45', model: false },
      { name: 'Blad 2', owner: '6DAC04', model: false },
    ]);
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
      { name: 'Model', owner: '40', model: true },
      { name: 'Layout1', owner: '41', model: false },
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

  it('leaves out the paper space\'s own viewport, one that is off, one without size, and one that looks another way', () => {
    const shown = viewport();
    expect(viewportViewOf(shown.owner instanceof BlockRecord ? (shown.owner.entities[0] as Viewport) : shown)).toBeNull();
    expect(viewportViewOf(viewport((v) => (v.activeStatus = 0)))).toBeNull();
    expect(viewportViewOf(viewport((v) => (v.status = ViewportStatusFlags.ViewportOff)))).toBeNull();
    expect(viewportViewOf(viewport((v) => (v.viewHeight = 0)))).toBeNull();
    expect(viewportViewOf(viewport((v) => (v.viewDirection = new XYZ(1, 0, 0))))).toBeNull();
  });
});
