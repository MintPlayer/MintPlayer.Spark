import { cellBounds, cellKey, type CellNode } from './cells';
import {
  composeRaster, planRasters, premultiply, rasterBatches, redrawRasters, runRasterPlan, staleRasters, storedRasters, topNode, unpremultiply,
  type RasterCell,
  type RasterImages, type RasterPlan,
} from './rasters';

// The tree's indices are offset by 2^39 units: a level-ℓ node at the origin has index 2^(39-ℓ).
const at = (level: number, i: number, j: number): CellNode => ({ level, ix: 2 ** (39 - level) + i, iy: 2 ** (39 - level) + j });

// A 4 × 4 grid of cells, each 2,000 entities in a square of 1,022 units within a level-10 node, so no box reaches a
// neighbour: 32,000 entities over 4,096 units from the origin.
function grid(): RasterCell[] {
  const cells: RasterCell[] = [];
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      cells.push({ node: at(10, i, j), primitives:2000, box: [i * 1024 + 1, j * 1024 + 1, (i + 1) * 1024 - 1, (j + 1) * 1024 - 1] });
    }
  }
  return cells;
}

describe('the raster plan (D33, PRD §5.16)', () => {
  it('starts at the smallest node that holds the drawing', () => {
    const top = topNode(grid())!;
    expect(top.level).toBe(12);
    expect(cellBounds(top)).toEqual([0, 0, 4096, 4096]);
    expect(topNode([{ node: at(10, 0, 0), primitives:1, box: null }])).toBeNull();
  });

  it('keeps a raster over T, draws it from the vectors up to R, and composes a bigger one from its four children', () => {
    const plan = planRasters(grid(), { t: 4096, r: 16_384 })!;
    expect(plan.count).toBe(32_000);
    expect(plan.fromVectors).toBe(false);
    expect(plan.children.map((child) => child?.count)).toEqual([8000, 8000, 8000, 8000]);
    for (const child of plan.children) {
      expect(child).toMatchObject({ stored: true, fromVectors: true });
      // Drawn from the vectors, so its level-10 children (2,000 each, under T) are not needed.
      expect(child!.children).toEqual([null, null, null, null]);
    }
    expect([...storedRasters(plan)].map((p) => cellKey(p.node))).toHaveLength(5);
  });

  it('draws a child at or under T only for its parent\'s composition, and keeps none of it', () => {
    const plan = planRasters(grid(), { t: 8000, r: 16_384 })!;
    expect(plan.fromVectors).toBe(false);
    expect(plan.children.map((child) => child && { stored: child.stored, fromVectors: child.fromVectors })).toEqual(
      Array(4).fill({ stored: false, fromVectors: true }),
    );
    expect([...storedRasters(plan)]).toHaveLength(1);
    // Under T in all: no raster at all.
    expect(planRasters(grid(), { t: 32_000, r: 32_000 })).toBeNull();
  });

  it('counts a node\'s subtree, and draws it from every cell that reaches its square', () => {
    // A large entity kept high in the tree: counted once, at the top, but drawn into every child.
    const cells = [...grid(), { node: at(13, 0, 0), primitives:1, box: [0, 0, 4096, 4096] as const }];
    const plan = planRasters(cells, { t: 4096, r: 16_384 })!;
    expect(cellKey(plan.node)).toBe(cellKey(at(12, 0, 0)));
    expect(plan.count).toBe(32_001);
    expect(plan.children.map((child) => child?.count)).toEqual([8000, 8000, 8000, 8000]);
    expect(plan.children[3]!.cells).toEqual([10, 11, 14, 15, 16]);
  });

  it('draws a child with no entities of its own for its parent when a neighbour reaches into it', () => {
    // 20,000 entities in the south-west child, one of them reaching 100 units into the south-east one.
    const cells: RasterCell[] = [
      { node: at(11, 0, 0), primitives:19_999, box: [1, 1, 2047, 2047] },
      { node: at(11, 0, 0), primitives:1, box: [1, 1, 2148, 1000] },
      { node: at(11, 1, 1), primitives:1, box: [3000, 3000, 3001, 3001] },
    ];
    const plan = planRasters(cells, { t: 4096, r: 16_384 })!;
    expect(plan.fromVectors).toBe(false);
    expect(plan.children.map((child) => child && [child.count, child.cells])).toEqual([[20_000, [0, 1]], [0, [1]], null, [1, [2]]]);
  });

  it('draws a cell into a neighbour its box comes within the margin of, for what is drawn in pixels', () => {
    // The same cells, with a margin of 10 pixels: 80 units at level 11. The first cell's box ends a unit short of the
    // children's seams, so a point symbol on its edge shows in all three neighbours.
    const cells: RasterCell[] = [
      { node: at(11, 0, 0), primitives:19_999, box: [1, 1, 2047, 2047] },
      { node: at(11, 0, 0), primitives:1, box: [1, 1, 2148, 1000] },
      { node: at(11, 1, 1), primitives:1, box: [3000, 3000, 3001, 3001] },
    ];
    const plan = planRasters(cells, { t: 4096, r: 16_384, margin: 10 })!;
    expect(plan.children.map((child) => child && [child.count, child.cells])).toEqual([[20_000, [0, 1]], [0, [0, 1]], [0, [0]], [1, [0, 2]]]);
  });

  it('draws only what its box reaches when the margin would load more than B', () => {
    // The corpus's DXF: a stray entity across the origin made the top node the root, and at level 39 a margin of 5.5
    // pixels is 10^10 units, so the stray quadrant's raster loaded the whole drawing in one batch. Here B is under the
    // 19,999 the margin brings in: each neighbour keeps what its box reaches, and the margin where it costs nothing.
    const cells: RasterCell[] = [
      { node: at(11, 0, 0), primitives: 19_999, box: [1, 1, 2047, 2047] },
      { node: at(11, 0, 0), primitives: 1, box: [1, 1, 2148, 1000] },
      { node: at(11, 1, 1), primitives: 1, box: [3000, 3000, 3001, 3001] },
    ];
    const plan = planRasters(cells, { t: 4096, r: 16_384, margin: 10, b: 16_384 })!;
    expect(plan.children.map((child) => child && [child.count, child.cells, child.loaded])).toEqual([
      [20_000, [0, 1], 20_000],
      [0, [1], 1],
      null,
      [1, [2], 1],
    ]);
    // Under B, the margin stays.
    const roomy = planRasters(cells, { t: 4096, r: 16_384, margin: 10, b: 262_144 })!;
    expect(roomy.children.map((child) => child?.cells)).toEqual([[0, 1], [0, 1], [0], [0, 2]]);
  });
});

describe('runRasterPlan', () => {
  // Opaque, so a composed pixel is its child's colour.
  const image = (value: number): RasterImages => ({
    colour: Uint8Array.from({ length: 256 * 256 * 4 }, (_, i) => (i % 4 === 3 ? 255 : value)),
    layer: new Uint8Array(256 * 256 * 4),
  });

  async function run(b: number) {
    const plan = planRasters(grid(), { t: 4096, r: 16_384 })!;
    const opened: number[][] = [];
    const stored: [string, number][] = [];
    const counts = await runRasterPlan(plan, b, {
      open: async (batch) => {
        opened.push(batch.cells);
        return (node: RasterPlan) => image(10 * (1 + plan.children.indexOf(node)));
      },
      store: async (node, images) => {
        stored.push([cellKey(node.node), images.colour[(255 * 256) * 4]]);
      },
    });
    return { plan, opened, stored, counts };
  }

  it('draws each batch\'s nodes, and composes a parent once its last child is done', async () => {
    const { plan, opened, stored, counts } = await run(8_000);
    expect(counts).toMatchObject({ batches: 4, stored: 5, fromVectors: 4, composed: 1, forComposition: 0 });
    // A batch per child (8,000 each), loading its own four cells.
    expect(opened).toEqual([[0, 1, 4, 5], [2, 3, 6, 7], [8, 9, 12, 13], [10, 11, 14, 15]]);
    // The parent last, its bottom-left pixel from the south-west child.
    expect(stored.map(([key]) => key)).toEqual([...plan.children.map((c) => cellKey(c!.node)), cellKey(plan.node)]);
    expect(stored.at(-1)![1]).toBe(10);
  });

  it('packs consecutive subtrees into one batch while they fit in B, so each batch loads the head and blocks once', async () => {
    // Two children of 8,000 fit in 16,384: the four make two batches, not four.
    const { opened, stored, counts } = await run(16_384);
    expect(counts).toMatchObject({ batches: 2, stored: 5, fromVectors: 4, composed: 1 });
    expect(opened).toEqual([[0, 1, 2, 3, 4, 5, 6, 7], [8, 9, 10, 11, 12, 13, 14, 15]]);
    expect(stored.at(-1)![1]).toBe(10);
  });

  it('packs by what a batch loads, the cells that reach in from above included', () => {
    // An entity kept at the top that reaches every child, worth 6,000 primitives: each child loads 14,000, so two no
    // longer fit in 16,384.
    const cells = [...grid(), { node: at(12, 0, 0), primitives: 6000, box: [0, 0, 4096, 4096] as const }];
    const plan = planRasters(cells, { t: 4096, r: 16_384 })!;
    expect(plan.children.map((child) => child!.loaded)).toEqual([14_000, 14_000, 14_000, 14_000]);
    expect(rasterBatches(plan, 16_384).map((batch) => batch.roots.length)).toEqual([1, 1, 1, 1]);
    expect(rasterBatches(plan, 28_000).map((batch) => batch.roots.length)).toEqual([2, 2]);
  });

  it('takes a whole subtree of at most B entities as one batch', async () => {
    const { opened, counts } = await run(32_000);
    expect(counts.batches).toBe(1);
    expect(opened).toEqual([Array.from({ length: 16 }, (_, i) => i)]);
    expect(rasterBatches(planRasters(grid(), { t: 4096, r: 16_384 })!, 32_000)[0].drawn).toHaveLength(4);
  });
});

describe('staleRasters (§5.36)', () => {
  const versioned = (version: number, changed: number[] = []) => grid().map((cell, i) => ({ ...cell, version: changed.includes(i) ? version : 0 }));
  const rasters = (version: number) => [at(12, 0, 0), at(11, 0, 0), at(11, 1, 0), at(11, 0, 1), at(11, 1, 1)].map((node) => ({ node, version }));
  const keys = (set: Set<string>) => [...set].sort();

  it('finds a raster older than a cell in its subtree', () => {
    expect(keys(staleRasters(versioned(3, [0]), rasters(0)))).toEqual([cellKey(at(11, 0, 0)), cellKey(at(12, 0, 0))].sort());
    expect(staleRasters(versioned(3, [0]), rasters(3)).size).toBe(0);
  });

  it('finds one older than a cell above it whose box reaches its square, and only that one', () => {
    const above = [...versioned(0), { node: at(13, 0, 0), primitives: 1, box: [0, 0, 10, 10] as const, version: 5 }];
    expect(keys(staleRasters(above, rasters(0)))).toEqual([cellKey(at(11, 0, 0)), cellKey(at(12, 0, 0))].sort());
  });
});

describe('redrawRasters, after a save (§5.36)', () => {
  const image = (value: number): RasterImages => ({
    colour: Uint8Array.from({ length: 256 * 256 * 4 }, (_, i) => (i % 4 === 3 ? 255 : value)),
    layer: new Uint8Array(256 * 256 * 4),
  });

  async function redraw(cells: RasterCell[], before: string[], changed: [number, number, number, number][]) {
    const plan = planRasters(cells, { t: 4096, r: 16_384 });
    const log: string[] = [];
    const counts = await redrawRasters(plan, new Set(before), changed, { t: 4096, r: 16_384 }, {
      open: async () => (node) => {
        log.push(`draw ${cellKey(node.node)}`);
        return image(20);
      },
      load: async (node) => {
        log.push(`load ${cellKey(node.node)}`);
        return image(10);
      },
      // Its bottom-left pixel: the south-west child's in a composed raster.
      store: async (node, images) => {
        log.push(`store ${cellKey(node.node)} ${images.colour[255 * 256 * 4]}`);
      },
      remove: async (node) => {
        log.push(`remove ${cellKey(node)}`);
      },
    });
    return { plan: plan!, log, counts };
  }

  const keys = (plan: RasterPlan) => [...storedRasters(plan)].map((p) => cellKey(p.node));

  it('draws again the rasters a change reaches, the composed ones above it from their clean children as stored', async () => {
    const all = keys(planRasters(grid(), { t: 4096, r: 16_384 })!);
    // A line in the south-west child.
    const { plan, log, counts } = await redraw(grid(), all, [[100, 100, 200, 100]]);
    const [sw, se, nw, ne] = plan.children.map((c) => cellKey(c!.node));
    expect(log).toEqual([`draw ${sw}`, `store ${sw} 20`, `load ${se}`, `load ${nw}`, `load ${ne}`, `store ${cellKey(plan.node)} 20`]);
    expect(counts).toMatchObject({ drawn: 1, loaded: 3, composed: 1, stored: 2, removed: 0 });
  });

  it('removes a raster that fell to T or under, and draws one that rose over it', async () => {
    const all = keys(planRasters(grid(), { t: 4096, r: 16_384 })!);
    // The north-east child's cells lost most of their entities: 4,000 in all, under T.
    const fewer = grid().map((cell, i) => ([10, 11, 14, 15].includes(i) ? { ...cell, primitives: 1000 } : cell));
    const { plan, log } = await redraw(fewer, all, [[3000, 3000, 3001, 3001]]);
    const ne = cellKey(plan.children[3]!.node);
    expect(log).toContain(`remove ${ne}`);
    // Composed again, it is drawn for its parent only.
    expect(log).toContain(`draw ${ne}`);
    expect(log.some((line) => line.startsWith(`store ${ne}`))).toBe(false);

    // The other way: a child that had no raster gains one.
    const { log: rose } = await redraw(grid(), all.filter((key) => key !== ne), [[3000, 3000, 3001, 3001]]);
    expect(rose).toContain(`store ${ne} 20`);
  });

  it('leaves everything alone when no change reaches a raster, and draws a clean child that cannot be loaded', async () => {
    const all = keys(planRasters(grid(), { t: 4096, r: 16_384 })!);
    const { log } = await redraw(grid(), all, [[1e6, 1e6, 1e6 + 1, 1e6 + 1]]);
    expect(log).toEqual([]);

    const plan = planRasters(grid(), { t: 4096, r: 16_384 })!;
    const missing: string[] = [];
    await redrawRasters(plan, new Set(all), [[100, 100, 200, 100]], { t: 4096, r: 16_384 }, {
      open: async (cells) => (node) => {
        expect(node.cells.every((cell) => cells.includes(cell))).toBe(true);
        missing.push(cellKey(node.node));
        return image(20);
      },
      load: async () => null,
      store: async () => undefined,
      remove: async () => undefined,
    });
    expect(missing).toHaveLength(4);
  });

  // Surveying PRD S2: 100,000 points drawn into an open drawing had 70 rasters, and each read its cells again.
  it('loads the cells of rasters drawn one after another once, as many as B allows', async () => {
    const opened = async (b: number | undefined): Promise<number[]> => {
      const limits = { t: 4096, r: 16_384, b };
      const sizes: number[] = [];
      let open: readonly number[] = [];
      const drawn: string[] = [];
      const plan = planRasters(grid(), limits)!;
      await redrawRasters(plan, new Set(), [[0, 0, 4000, 4000]], limits, {
        open: async (cells) => {
          open = cells;
          sizes.push(cells.length);
          return (node) => {
            expect(node.cells.every((cell) => open.includes(cell))).toBe(true);
            drawn.push(cellKey(node.node));
            return image(20);
          };
        },
        load: async () => null,
        store: async () => undefined,
        remove: async () => undefined,
      });
      expect(drawn).toEqual(plan.children.map((child) => cellKey(child!.node)));
      return sizes;
    };
    const all = await opened(undefined);
    expect(all).toEqual([16]);
    const each = planRasters(grid(), { t: 4096, r: 16_384 })!.children.map((child) => child!.loaded);
    expect(await opened(each[0] + each[1])).toHaveLength(2);
    expect(await opened(each[0])).toHaveLength(4);
  });
});

describe('composeRaster', () => {
  const size = 4;
  const pixel = (image: Uint8Array, x: number, y: number) => [...image.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];
  // A child whose every pixel is this premultiplied colour, its layer image empty unless given.
  const filled = (rgba: number[], layer: Uint8Array = new Uint8Array(size * size * 4)): RasterImages => ({
    colour: Uint8Array.from({ length: size * size * 4 }, (_, i) => rgba[i % 4]),
    layer,
  });

  it('scales each child to half into its quadrant, the north ones on top, keeping a layer', () => {
    const layer = (id: number) => Uint8Array.from({ length: size * size * 4 }, (_, i) => (i % 8 === 0 ? id : i % 8 === 2 ? 255 : 0));
    const composed = composeRaster([filled([10, 10, 10, 255], layer(1)), filled([20, 20, 20, 255], layer(2)), filled([30, 30, 30, 255], layer(3)), null], size);
    // South-west (child 0) at the bottom left, south-east (1) bottom right, north-west (2) top left, north-east (3) empty.
    expect(pixel(composed.colour, 0, 3)).toEqual([10, 10, 10, 255]);
    expect(pixel(composed.colour, 3, 3)).toEqual([20, 20, 20, 255]);
    expect(pixel(composed.colour, 0, 0)).toEqual([30, 30, 30, 255]);
    expect(pixel(composed.colour, 3, 0)).toEqual([0, 0, 0, 0]);
    // Each 2 × 2 block of a child holds one drawn layer pixel, its first: the composed pixel takes it whole.
    expect(pixel(composed.layer, 1, 2)).toEqual([1, 0, 255, 0]);
    expect(pixel(composed.layer, 2, 0)).toEqual([0, 0, 0, 0]);
  });

  it('keeps a one-pixel line whole, as the parent drawn from the vectors would draw it (§5.16)', () => {
    // A vertical line through the child's second column: half of each 2 × 2 block on the west.
    const colour = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) colour.set([200, 200, 200, 255], (y * size + 1) * 4);
    const composed = composeRaster([{ colour, layer: new Uint8Array(size * size * 4) }, null, null, null], size);
    expect(pixel(composed.colour, 0, 2)).toEqual([200, 200, 200, 255]);
    expect(pixel(composed.colour, 0, 3)).toEqual([200, 200, 200, 255]);
    expect(pixel(composed.colour, 1, 3)).toEqual([0, 0, 0, 0]);
  });

  it('lays the four over each other: coverage adds up as layers of paint, colour is what covers on average', () => {
    // Four quarter-covered pixels of a mid grey: 1 − (1 − 64/255)^4 of the pixel covered, still the same grey.
    expect(pixel(composeRaster([filled([32, 32, 32, 64]), null, null, null], size).colour, 0, 3)).toEqual([87, 87, 87, 175]);
    // Black and light grey, opaque, in a checkerboard: the mean.
    const colour = Uint8Array.from({ length: size * size * 4 }, (_, i) => {
      const at = i >> 2;
      return i % 4 === 3 ? 255 : ((at % size) + (at >> 2)) % 2 === 0 ? 0 : 200;
    });
    expect(pixel(composeRaster([{ colour, layer: new Uint8Array(size * size * 4) }, null, null, null], size).colour, 1, 2)).toEqual([100, 100, 100, 255]);
  });
});

describe('unpremultiply', () => {
  it('gives back every premultiplied byte once premultiplied again, faint pixels included', () => {
    // Every premultiplied pair: a channel is at most its alpha.
    const pixels: number[] = [];
    for (let alpha = 0; alpha < 256; alpha++) for (let c = 0; c <= alpha; c++) pixels.push(c, c, c, alpha);
    const colour = Uint8Array.from(pixels);
    expect(premultiply(unpremultiply(colour))).toEqual(colour);
  });
});
