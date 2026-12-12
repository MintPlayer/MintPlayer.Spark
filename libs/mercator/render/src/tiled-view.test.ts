import { cellBounds, cellKey, type CellNode } from './cells';
import { planRasters, storedRasters, type RasterCell } from './rasters';
import { TiledView, cellSetKey } from './tiled-view';
import { planView, viewIndexOf, type ViewRect } from './view-tiles';

// The fixture of view-tiles.test.ts: 4 × 4 cells of 2,000 primitives under a level-12 top, rasters at levels 12 and 11.
const at = (level: number, i: number, j: number): CellNode => ({ level, ix: 2 ** (39 - level) + i, iy: 2 ** (39 - level) + j });

function index() {
  const cells: RasterCell[] = [];
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      cells.push({ node: at(10, i, j), primitives: 2000, box: [i * 1024 + 1, j * 1024 + 1, (i + 1) * 1024 - 1, (j + 1) * 1024 - 1] });
    }
  }
  const plan = planRasters(cells, { t: 4096, r: 16_384 })!;
  return viewIndexOf(cells, [...storedRasters(plan)].map((p) => cellKey(p.node)));
}

// The south-west quarter at level 10 (cells 0, 1, 4 and 5), and the north-east one (10, 11, 14 and 15).
const southWest: ViewRect = { x: 1100, y: 1200, pixel: 4, width: 400, height: 424 };
const northEast: ViewRect = { x: 3100, y: 3200, pixel: 4, width: 400, height: 424 };
// The whole drawing at level 11: four rasters.
const whole: ViewRect = { x: 2048, y: 2048, pixel: 8, width: 512, height: 512 };

function setUp(budgets = { vertexBytes: 1e9, rasterBytes: 1e9 }) {
  const deleted: string[] = [];
  const view = new TiledView(
    index(),
    {
      deleteTileSet: (key) => deleted.push(key),
      deleteRaster: (key) => deleted.push(key),
    },
    budgets,
  );
  return { view, deleted, plan: (rect: ViewRect) => view.frame(planView(view.index, rect)) };
}

describe('a tiled view (D33, PRD §5.17)', () => {
  it('asks for what a view lacks, nearest the centre first, and draws nothing it has not got', () => {
    const { plan } = setUp();
    const { frame, missingCells, missingRasters } = plan(southWest);
    expect(missingCells).toEqual([5, 4, 1, 0]);
    expect(missingRasters).toEqual([]);
    expect(frame).toEqual({ rasters: [], vectors: { squares: [], sets: [] } });
  });

  it('stands an ancestor\'s raster in for a tile until its cells have all loaded', () => {
    const { view, plan } = setUp();
    view.rasterLoaded(cellKey(at(11, 0, 0)), 100);
    view.cellLoaded(5, 100);
    view.cellLoaded(4, 100);
    const { frame, missingCells } = plan(southWest);
    expect(missingCells).toEqual([1, 0]);
    // Tiles 5 and 4 draw from their cells; 1 and 0 show their quarter of the level-11 raster.
    expect(frame.vectors).toEqual({ squares: [cellBounds(at(10, 1, 1)), cellBounds(at(10, 0, 1))], sets: [cellSetKey(5), cellSetKey(4)] });
    expect(frame.rasters).toEqual([
      { key: cellKey(at(11, 0, 0)), square: cellBounds(at(10, 1, 0)), crop: [0.5, 0, 1, 0.5] },
      { key: cellKey(at(11, 0, 0)), square: cellBounds(at(10, 0, 0)), crop: [0, 0, 0.5, 0.5] },
    ]);
  });

  it('draws a raster tile from its raster once it has loaded, its parent\'s until then', () => {
    const { view, plan } = setUp();
    view.rasterLoaded(cellKey(at(12, 0, 0)), 100);
    view.rasterLoaded(cellKey(at(11, 1, 1)), 100);
    const { frame, missingRasters } = plan(whole);
    expect(missingRasters.sort()).toEqual([at(11, 0, 0), at(11, 1, 0), at(11, 0, 1)].map(cellKey).sort());
    const own = frame.rasters.find((r) => r.key === cellKey(at(11, 1, 1)));
    expect(own).toEqual({ key: cellKey(at(11, 1, 1)), square: cellBounds(at(11, 1, 1)) });
    expect(frame.rasters.filter((r) => r.key === cellKey(at(12, 0, 0))).map((r) => r.crop)).toHaveLength(3);
  });

  it('lets go of a raster drawn again after a save and asks for it anew, and draws a removed one\'s cells (§5.36)', () => {
    const { view, deleted, plan } = setUp();
    const ne = cellKey(at(11, 1, 1));
    view.rasterLoaded(ne, 100);
    view.rasterChanged(ne, true);
    expect(deleted).toEqual([ne]);
    expect(view.rasterBytes).toBe(0);
    expect(plan(whole).missingRasters).toContain(ne);

    // Removed: its quarter draws from its cells.
    view.rasterChanged(ne, false);
    const { missingRasters, missingCells } = plan(northEast);
    expect(missingRasters).toEqual([]);
    expect(missingCells.sort((a, b) => a - b)).toEqual([10, 11, 14, 15]);
    view.rasterChanged(ne, true);
    expect(plan(whole).missingRasters).toContain(ne);
  });

  it('evicts what was drawn longest ago once over its budget, never what the frame draws', () => {
    const { view, deleted, plan } = setUp({ vertexBytes: 250, rasterBytes: 1e9 });
    for (const i of [0, 1, 4, 5]) view.cellLoaded(i, 100);
    plan(southWest);
    // Over the budget, but all of it drawn: nothing goes.
    expect(deleted).toEqual([]);
    for (const i of [10, 11]) view.cellLoaded(i, 100);
    plan(northEast);
    // The south-west cells were drawn longest ago; the two north-east ones are drawn now, and stay over the budget.
    expect(deleted.sort()).toEqual([0, 1, 4, 5].map(cellSetKey).sort());
    expect(view.vertexBytes).toBe(200);
    // An evicted cell is asked for again when a view needs it.
    expect(plan(southWest).missingCells.sort()).toEqual([0, 1, 4, 5]);
  });

  it('stands the children\'s rasters in for a raster tile on a zoom out, sharper than an ancestor\'s', () => {
    // 8 × 8 cells of 2,000 primitives: rasters at levels 13 (the top), 12 and 11.
    const cells: RasterCell[] = [];
    for (let j = 0; j < 8; j++) {
      for (let i = 0; i < 8; i++) cells.push({ node: at(10, i, j), primitives: 2000, box: [i * 1024 + 1, j * 1024 + 1, (i + 1) * 1024 - 1, (j + 1) * 1024 - 1] });
    }
    const index = viewIndexOf(cells, [...storedRasters(planRasters(cells, { t: 4096, r: 16_384 })!)].map((p) => cellKey(p.node)));
    const view = new TiledView(index, { deleteTileSet: () => {}, deleteRaster: () => {} });
    const southWest = [0, 1, 2, 3].map((c) => at(11, c & 1, c >> 1));
    for (const node of southWest) view.rasterLoaded(cellKey(node), 100);
    // The whole drawing at level 12, with no level-12 raster held: the south-west tile shows its four children.
    let { frame, missingRasters } = view.frame(planView(index, { x: 4096, y: 4096, pixel: 16, width: 512, height: 512 }));
    expect(missingRasters).toHaveLength(4);
    expect(frame.rasters).toEqual(expect.arrayContaining(southWest.map((node) => ({ key: cellKey(node), square: cellBounds(node) }))));
    expect(frame.rasters).toHaveLength(4);
    // With the top held as well, the south-west tile still shows its children, and the three others the top's quarters.
    view.rasterLoaded(cellKey(at(13, 0, 0)), 100);
    ({ frame } = view.frame(planView(index, { x: 4096, y: 4096, pixel: 16, width: 512, height: 512 })));
    expect(frame.rasters.filter((r) => r.key !== cellKey(at(13, 0, 0)))).toHaveLength(4);
    expect(frame.rasters.filter((r) => r.key === cellKey(at(13, 0, 0))).map((r) => r.square)).toEqual(
      expect.arrayContaining([at(12, 1, 0), at(12, 0, 1), at(12, 1, 1)].map(cellBounds)),
    );
    // Some children held and no ancestor: what is held is better than nothing.
    const partial = new TiledView(index, { deleteTileSet: () => {}, deleteRaster: () => {} });
    partial.rasterLoaded(cellKey(southWest[0]), 100);
    ({ frame } = partial.frame(planView(index, { x: 4096, y: 4096, pixel: 16, width: 512, height: 512 })));
    expect(frame.rasters).toEqual([{ key: cellKey(southWest[0]), square: cellBounds(southWest[0]) }]);
  });

  it('evicts rasters on their own budget', () => {
    const { view, deleted, plan } = setUp({ vertexBytes: 1e9, rasterBytes: 250 });
    view.rasterLoaded(cellKey(at(12, 0, 0)), 100);
    plan({ ...whole, pixel: 16 });
    view.rasterLoaded(cellKey(at(11, 0, 0)), 100);
    // The level-11 view draws the south-west raster and the top's quarters; nothing goes.
    plan(whole);
    expect(deleted).toEqual([]);
    view.rasterLoaded(cellKey(at(11, 1, 1)), 100);
    // A view of the north-east quarter alone draws neither the top nor the south-west raster. Both were drawn last in
    // the same frame; the top loaded first, so it goes, and that is enough.
    plan({ x: 3072, y: 3072, pixel: 8, width: 200, height: 200 });
    expect(deleted).toEqual([cellKey(at(12, 0, 0))]);
    expect(view.rasterBytes).toBe(200);
  });

  it('plans several views in one frame, as a layout\'s viewports, and evicts nothing any of them draws (§5.23)', () => {
    const { view, deleted } = setUp({ vertexBytes: 250, rasterBytes: 1e9 });
    for (const i of [0, 1, 4, 5, 10, 11, 14, 15]) view.cellLoaded(i, 100);
    const [south, north] = view.frames([planView(view.index, southWest), planView(view.index, northEast)]);
    // Both quarters draw, over the budget: nothing goes, as one view's frame would have let the other's go.
    expect(deleted).toEqual([]);
    expect(south.frame.vectors.sets).toHaveLength(4);
    expect(north.frame.vectors.sets).toHaveLength(4);
    // The next frame draws the south-west alone: the north-east goes.
    view.frame(planView(view.index, southWest));
    expect(deleted.sort()).toEqual([10, 11, 14, 15].map(cellSetKey).sort());
  });

  it('keys what it draws and lets go by its prefix, so two layouts share a renderer, and releases it all (§5.23)', () => {
    const deleted: string[] = [];
    const view = new TiledView(index(), { deleteTileSet: (key) => deleted.push(key), deleteRaster: (key) => deleted.push(key) }, { vertexBytes: 1e9, rasterBytes: 1e9 }, '6DAA45/');
    expect(view.setKey(5)).toBe(`6DAA45/${cellSetKey(5)}`);
    expect(view.rasterKey(cellKey(at(11, 0, 0)))).toBe(`6DAA45/${cellKey(at(11, 0, 0))}`);
    view.rasterLoaded(cellKey(at(11, 0, 0)), 100);
    view.cellLoaded(5, 100);
    view.cellLoaded(4, 100);
    const { frame, missingRasters, drawnCells } = view.frame(planView(view.index, southWest));
    expect(frame.vectors.sets).toEqual([`6DAA45/${cellSetKey(5)}`, `6DAA45/${cellSetKey(4)}`]);
    // The cells it draws as vectors, by their number: what the page asks snaps for (§5.24).
    expect(drawnCells).toEqual([5, 4]);
    expect(frame.rasters.map((r) => r.key)).toEqual([`6DAA45/${cellKey(at(11, 0, 0))}`, `6DAA45/${cellKey(at(11, 0, 0))}`]);
    // The worker's names stay its own.
    expect(missingRasters.every((key) => !key.startsWith('6DAA45/'))).toBe(true);
    view.release();
    expect(deleted.sort()).toEqual([`6DAA45/${cellKey(at(11, 0, 0))}`, `6DAA45/${cellSetKey(4)}`, `6DAA45/${cellSetKey(5)}`].sort());
    expect([view.vertexBytes, view.rasterBytes, view.hasCell(5)]).toEqual([0, 0, false]);
  });
});
