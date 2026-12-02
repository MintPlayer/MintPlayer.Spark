import { cellBounds, cellKey, type CellNode } from './cells';
import {
  composeRaster, planRasters, premultiply, rasterBatches, runRasterPlan, storedRasters, topNode, unpremultiply, type RasterCell,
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
      cells.push({ node: at(10, i, j), entities: 2000, box: [i * 1024 + 1, j * 1024 + 1, (i + 1) * 1024 - 1, (j + 1) * 1024 - 1] });
    }
  }
  return cells;
}

describe('the raster plan (D33, PRD §5.16)', () => {
  it('starts at the smallest node that holds the drawing', () => {
    const top = topNode(grid())!;
    expect(top.level).toBe(12);
    expect(cellBounds(top)).toEqual([0, 0, 4096, 4096]);
    expect(topNode([{ node: at(10, 0, 0), entities: 1, box: null }])).toBeNull();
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
    const cells = [...grid(), { node: at(13, 0, 0), entities: 1, box: [0, 0, 4096, 4096] as const }];
    const plan = planRasters(cells, { t: 4096, r: 16_384 })!;
    expect(cellKey(plan.node)).toBe(cellKey(at(12, 0, 0)));
    expect(plan.count).toBe(32_001);
    expect(plan.children.map((child) => child?.count)).toEqual([8000, 8000, 8000, 8000]);
    expect(plan.children[3]!.cells).toEqual([10, 11, 14, 15, 16]);
  });

  it('draws a child with no entities of its own for its parent when a neighbour reaches into it', () => {
    // 20,000 entities in the south-west child, one of them reaching 100 units into the south-east one.
    const cells: RasterCell[] = [
      { node: at(11, 0, 0), entities: 19_999, box: [1, 1, 2047, 2047] },
      { node: at(11, 0, 0), entities: 1, box: [1, 1, 2148, 1000] },
      { node: at(11, 1, 1), entities: 1, box: [3000, 3000, 3001, 3001] },
    ];
    const plan = planRasters(cells, { t: 4096, r: 16_384 })!;
    expect(plan.fromVectors).toBe(false);
    expect(plan.children.map((child) => child && [child.count, child.cells])).toEqual([[20_000, [0, 1]], [0, [1]], null, [1, [2]]]);
  });
});

describe('runRasterPlan', () => {
  const image = (value: number): RasterImages => ({
    colour: new Uint8Array(256 * 256 * 4).fill(value),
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
    const { plan, opened, stored, counts } = await run(16_384);
    expect(counts).toMatchObject({ batches: 4, stored: 5, fromVectors: 4, composed: 1, forComposition: 0 });
    // A batch per child (8,000 each), loading its own four cells.
    expect(opened).toEqual([[0, 1, 4, 5], [2, 3, 6, 7], [8, 9, 12, 13], [10, 11, 14, 15]]);
    // The parent last, its bottom-left pixel from the south-west child.
    expect(stored.map(([key]) => key)).toEqual([...plan.children.map((c) => cellKey(c!.node)), cellKey(plan.node)]);
    expect(stored.at(-1)![1]).toBe(10);
  });

  it('takes a whole subtree of at most B entities as one batch', async () => {
    const { opened, counts } = await run(32_000);
    expect(counts.batches).toBe(1);
    expect(opened).toEqual([Array.from({ length: 16 }, (_, i) => i)]);
    expect(rasterBatches(planRasters(grid(), { t: 4096, r: 16_384 })!, 32_000)[0].drawn).toHaveLength(4);
  });
});

describe('composeRaster', () => {
  it('scales each child to half into its quadrant, the north ones on top, averaging colour and keeping a layer', () => {
    const size = 4;
    const child = (value: number, layer: number) => ({
      colour: new Uint8Array(size * size * 4).fill(value),
      layer: Uint8Array.from({ length: size * size * 4 }, (_, i) => (i % 8 === 0 ? layer : i % 8 === 2 ? 255 : 0)),
    });
    const composed = composeRaster([child(10, 1), child(20, 2), child(30, 3), null], size);
    const pixel = (image: Uint8Array, x: number, y: number) => [...image.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];
    // South-west (child 0) at the bottom left, south-east (1) bottom right, north-west (2) top left, north-east (3) empty.
    expect(pixel(composed.colour, 0, 3)).toEqual([10, 10, 10, 10]);
    expect(pixel(composed.colour, 3, 3)).toEqual([20, 20, 20, 20]);
    expect(pixel(composed.colour, 0, 0)).toEqual([30, 30, 30, 30]);
    expect(pixel(composed.colour, 3, 0)).toEqual([0, 0, 0, 0]);
    // Each 2 × 2 block of a child holds one drawn layer pixel, its first: the composed pixel takes it whole.
    expect(pixel(composed.layer, 1, 2)).toEqual([1, 0, 255, 0]);
    expect(pixel(composed.layer, 2, 0)).toEqual([0, 0, 0, 0]);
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
