import { cellBounds, cellKey, FLOOR_LEVEL, ROOT_LEVEL, type CellNode } from './cells';
import { planRasters, storedRasters, type RasterCell } from './rasters';
import { planView, standIn, viewIndexOf, viewLevel, type ViewRect } from './view-tiles';

// The tree's indices are offset by 2^39 units: a level-ℓ node at the origin has index 2^(39-ℓ).
const at = (level: number, i: number, j: number): CellNode => ({ level, ix: 2 ** (39 - level) + i, iy: 2 ** (39 - level) + j });

// The raster plan's grid: 4 × 4 cells of 2,000 primitives, each in a square of 1,022 units within a level-10 node, so
// no box reaches a neighbour. At T = 4,096 and R = 16,384 the top (level 12) and its four children have rasters.
function grid(): RasterCell[] {
  const cells: RasterCell[] = [];
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      cells.push({ node: at(10, i, j), primitives: 2000, box: [i * 1024 + 1, j * 1024 + 1, (i + 1) * 1024 - 1, (j + 1) * 1024 - 1] });
    }
  }
  return cells;
}

function index() {
  const cells = grid();
  const plan = planRasters(cells, { t: 4096, r: 16_384 })!;
  return viewIndexOf(cells, [...storedRasters(plan)].map((p) => cellKey(p.node)));
}

const keys = (nodes: readonly { node: CellNode }[]) => nodes.map((t) => cellKey(t.node));

describe('the tiles of a view (D33, PRD §5.17)', () => {
  it('draws the level whose raster pixel spans one to two of the screen\'s', () => {
    // 256 px of 8 units each: a level-11 node.
    expect(viewLevel(8)).toBe(11);
    expect(viewLevel(5)).toBe(11);
    expect(viewLevel(4)).toBe(10);
    expect(viewLevel(4.01)).toBe(11);
    expect(viewLevel(1e-9)).toBe(FLOOR_LEVEL);
    expect(viewLevel(1e20)).toBe(ROOT_LEVEL);
  });

  it('knows the drawing\'s top node and the nodes with a raster', () => {
    const view = index();
    expect(view.top).toEqual(at(12, 0, 0));
    expect([...view.rasters].sort()).toEqual([at(12, 0, 0), at(11, 0, 0), at(11, 1, 0), at(11, 0, 1), at(11, 1, 1)].map(cellKey).sort());
  });

  it('shows the top node\'s raster from its own level up, however far out the view is', () => {
    const whole: ViewRect = { x: 2048, y: 2048, pixel: 16, width: 1000, height: 1000 };
    expect(planView(index(), whole)).toEqual({ level: 12, tiles: [{ node: at(12, 0, 0), raster: true, cells: [], primitives: 0 }], cells: [] });
    const far = planView(index(), { ...whole, pixel: 1000 });
    expect(far.level).toBe(12);
    expect(keys(far.tiles)).toEqual([cellKey(at(12, 0, 0))]);
  });

  it('shows a raster for each node that has one', () => {
    const plan = planView(index(), { x: 2048, y: 2048, pixel: 8, width: 512, height: 512 });
    expect(plan.level).toBe(11);
    expect(plan.tiles.every((t) => t.raster)).toBe(true);
    expect(keys(plan.tiles).sort()).toEqual([at(11, 0, 0), at(11, 1, 0), at(11, 0, 1), at(11, 1, 1)].map(cellKey).sort());
  });

  it('draws a node without one from the cells that reach it, nearest the view\'s centre first', () => {
    // At level 10, x from 300 to 1,900 and y from 352 to 2,048: the south-west quarter, the centre in its north-east
    // node. The row from y = 2,048 only touches the view's edge, so it is not in it.
    const plan = planView(index(), { x: 1100, y: 1200, pixel: 4, width: 400, height: 424 });
    expect(plan.level).toBe(10);
    expect(plan.tiles.map((t) => [cellKey(t.node), t.raster, t.cells, t.primitives])).toEqual([
      [cellKey(at(10, 1, 1)), false, [5], 2000],
      [cellKey(at(10, 0, 1)), false, [4], 2000],
      [cellKey(at(10, 1, 0)), false, [1], 2000],
      [cellKey(at(10, 0, 0)), false, [0], 2000],
    ]);
    expect(plan.cells).toEqual([0, 1, 4, 5]);
  });

  it('draws a cell into every node it comes within the margin of', () => {
    // A margin of 1 pixel is 4 units at level 10: every box is a unit short of its node's sides.
    const plan = planView(index(), { x: 512, y: 512, pixel: 4, width: 200, height: 200 }, 1);
    expect(plan.tiles).toEqual([{ node: at(10, 0, 0), raster: false, cells: [0, 1, 4, 5], primitives: 8000 }]);
  });

  it('leaves out a node nothing reaches', () => {
    expect(planView(index(), { x: 50_000, y: 50_000, pixel: 4, width: 512, height: 512 }).tiles).toEqual([]);
    expect(planView(viewIndexOf([{ node: at(10, 0, 0), primitives: 1, box: null }], []), { x: 0, y: 0, pixel: 4, width: 512, height: 512 })).toEqual({
      level: 10,
      tiles: [],
      cells: [],
    });
  });

  it('draws only the nodes a turned view reaches, not those of its bounding box (styles PRD D9, S5)', () => {
    // A strip of 400 × 4 pixels at 4 units a pixel, turned 45° and centred where its line crosses no grid corner.
    const view: ViewRect = { x: 1536, y: 1836, pixel: 4, width: 400, height: 4, rotation: Math.PI / 4 };
    const reached = new Set<string>();
    for (let u = -800; u <= 800; u += 2) {
      for (let v = -8; v <= 8; v += 2) {
        const x = 1536 + (u - v) * Math.SQRT1_2;
        const y = 1836 + (u + v) * Math.SQRT1_2;
        reached.add(cellKey(at(10, Math.floor(x / 1024), Math.floor(y / 1024))));
      }
    }
    const plan = planView(index(), view);
    expect(plan.level).toBe(10);
    expect(new Set(keys(plan.tiles))).toEqual(reached);
    // Its bounding box, x from 965 to 2,107 and y from 1,265 to 2,407, holds six nodes.
    expect(reached.size).toBeLessThan(6);
  });

  it('stands a node in with the part of its nearest ancestor\'s raster that covers it', () => {
    const view = index();
    // The level-10 node east of the origin lies in the south-east quarter of its parent's square.
    expect(standIn(at(10, 1, 0), view)).toEqual({ node: at(11, 0, 0), crop: [0.5, 0, 1, 0.5] });
    expect(standIn(at(9, 3, 3), view)).toEqual({ node: at(11, 0, 0), crop: [0.75, 0.75, 1, 1] });
    // A raster tile still loading has its parent's.
    expect(standIn(at(11, 1, 1), view)).toEqual({ node: at(12, 0, 0), crop: [0.5, 0.5, 1, 1] });
    expect(standIn(at(12, 0, 0), view)).toBeNull();
    // A drawing with no rasters has nothing to stand in.
    expect(standIn(at(10, 1, 0), viewIndexOf(grid(), []))).toBeNull();
    expect(cellBounds(at(10, 1, 0))).toEqual([1024, 0, 2048, 1024]);
  });
});
