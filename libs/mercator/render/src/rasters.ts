import { cellBounds, childNode, FLOOR_LEVEL, ROOT, type CellNode } from './cells';

/**
 * The rasters of a layout's tree (D33, PRD §5.16, S16). A raster is its node's square, 2^ℓ units from a multiple of
 * 2^ℓ, at RASTER_SIZE pixels. A node's count is the entities of the cells in its subtree. A node over T has a stored
 * raster. One over at most R is drawn from the vectors: every cell whose box reaches its square, its subtree's, its
 * ancestors' and any loose neighbour's. A bigger one is its four children's images, each scaled to half; a child at or
 * under T is then drawn for that only.
 */
export const RASTER_SIZE = 256;

/** A cell as the raster pass sees it: its node, its entities and the box they reach (null for none). */
export interface RasterCell {
  node: CellNode;
  entities: number;
  box: readonly [number, number, number, number] | null;
}

/** A node of the plan. */
export interface RasterPlan {
  node: CellNode;
  /** The entities of the cells in the node's subtree. */
  count: number;
  /** The cells whose box reaches the node's square, as indices of the planner's input: what drawing it loads. */
  cells: number[];
  /** Over T: its raster is kept. At or under T, it is drawn only for its parent's composition. */
  stored: boolean;
  /** At most R: drawn from the vectors. Over R: composed from its children. */
  fromVectors: boolean;
  /**
   * Its children: all four (null where nothing reaches) when it is composed; else only those it does not draw for, the
   * ones over T, which are drawn on their own.
   */
  children: (RasterPlan | null)[];
}

export interface RasterLimits {
  /** A node over T entities has a raster. */
  t: number;
  /** A raster over R entities is composed from its children. */
  r: number;
}

const reaches = (box: RasterCell['box'], square: readonly number[]): boolean =>
  box !== null && box[0] <= square[2] && box[2] >= square[0] && box[1] <= square[3] && box[3] >= square[1];

/**
 * The smallest node whose square holds every cell's box: the level a view of the whole drawing shows. Rasters start
 * there; above it, the view scales the top one down. Null when no cell has a box.
 */
export function topNode(cells: readonly RasterCell[]): CellNode | null {
  const boxes = cells.map((cell) => cell.box).filter((box): box is NonNullable<RasterCell['box']> => box !== null);
  if (boxes.length === 0) return null;
  const all = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  let node = ROOT;
  for (;;) {
    if (node.level <= FLOOR_LEVEL) return node;
    let inside: CellNode | null = null;
    for (let child = 0; child < 4 && inside === null; child++) {
      const candidate = childNode(node, child);
      const square = cellBounds(candidate);
      if (all[0] >= square[0] && all[1] >= square[1] && all[2] <= square[2] && all[3] <= square[3]) inside = candidate;
    }
    if (inside === null) return node;
    node = inside;
  }
}

/** Whether a node lies in another's subtree, the other included. */
export function inSubtree(node: CellNode, of: CellNode): boolean {
  if (node.level > of.level) return false;
  const scale = 2 ** (of.level - node.level);
  return Math.floor(node.ix / scale) === of.ix && Math.floor(node.iy / scale) === of.iy;
}

/** The plan of a layout's rasters, from its top node; null when it has no raster at all (nothing over T). */
export function planRasters(cells: readonly RasterCell[], limits: RasterLimits): RasterPlan | null {
  if (limits.r < limits.t) throw new Error(`R (${limits.r}) is below T (${limits.t}).`);
  const top = topNode(cells);
  if (top === null) return null;
  // A cell above the top (its entities stay high in the tree, but all lie within the top's square) counts at the top.
  const nodes = cells.map((cell) => (inSubtree(top, cell.node) ? top : cell.node));
  const plan = planNode(cells, nodes, top, cells.map((_, i) => i), limits, false);
  return plan !== null && plan.stored ? plan : null;
}

function planNode(
  cells: readonly RasterCell[],
  nodes: readonly CellNode[],
  node: CellNode,
  candidates: number[],
  limits: RasterLimits,
  forParent: boolean,
): RasterPlan | null {
  const square = cellBounds(node);
  const reaching = candidates.filter((i) => reaches(cells[i].box, square));
  // Nothing reaches: blank. A child with no entities of its own may still show a neighbour's.
  if (reaching.length === 0) return null;
  const count = reaching.reduce((sum, i) => sum + (inSubtree(nodes[i], node) ? cells[i].entities : 0), 0);
  const stored = count > limits.t;
  if (!stored && !forParent) return null;
  const fromVectors = count <= limits.r || node.level <= FLOOR_LEVEL;
  const children: (RasterPlan | null)[] = [];
  if (stored && node.level > FLOOR_LEVEL) {
    for (let child = 0; child < 4; child++) {
      const plan = planNode(cells, nodes, childNode(node, child), reaching, limits, !fromVectors);
      children.push(plan);
    }
  }
  return { node, count, cells: reaching, stored, fromVectors, children };
}

/** Every stored raster of a plan, parents before children. */
export function* storedRasters(plan: RasterPlan | null): Generator<RasterPlan> {
  if (plan === null) return;
  if (plan.stored) yield plan;
  for (const child of plan.children) yield* storedRasters(child);
}

/** A raster's two images, RGBA rows from the top down: its colour (premultiplied, with coverage) and its layers. */
export interface RasterImages {
  colour: Uint8Array;
  layer: Uint8Array;
}

/**
 * A batch of the pass: the subtree of `root`, which holds at most B entities (or is drawn from the vectors anyway).
 * `drawn` are its nodes drawn from the vectors, children before parents; `cells` every cell that reaches one of them.
 */
export interface RasterBatch {
  root: RasterPlan;
  drawn: RasterPlan[];
  cells: number[];
}

/** The batches of a plan, depth first: memory follows B, not the drawing. Above them the pass only composes. */
export function rasterBatches(plan: RasterPlan, b: number): RasterBatch[] {
  const batches: RasterBatch[] = [];
  const visit = (node: RasterPlan): void => {
    if (node.fromVectors || node.count <= b) {
      const drawn: RasterPlan[] = [];
      const collect = (at: RasterPlan): void => {
        for (const child of at.children) if (child !== null) collect(child);
        if (at.fromVectors) drawn.push(at);
      };
      collect(node);
      const cells = [...new Set(drawn.flatMap((at) => at.cells))].sort((x, y) => x - y);
      batches.push({ root: node, drawn, cells });
      return;
    }
    for (const child of node.children) if (child !== null) visit(child);
  };
  visit(plan);
  return batches;
}

/** What the pass asks of its host: a batch's drawing, and the stored rasters' keeping. */
export interface RasterHost {
  /** Loads a batch and returns what draws its nodes; the batch is let go when the next one starts. */
  open(batch: RasterBatch): Promise<(node: RasterPlan) => RasterImages>;
  store(node: RasterPlan, images: RasterImages): Promise<void>;
}

export interface RasterPassCounts {
  batches: number;
  stored: number;
  fromVectors: number;
  composed: number;
  /** Drawn or composed only for a parent's composition. */
  forComposition: number;
  composeMs: number;
}

/**
 * Runs a plan: each batch's nodes are drawn, and a composed node is composed once its last child is done. Only the
 * images still waiting for a parent are held, so memory follows the batch and the tree's depth.
 */
export async function runRasterPlan(plan: RasterPlan, b: number, host: RasterHost): Promise<RasterPassCounts> {
  const counts: RasterPassCounts = { batches: 0, stored: 0, fromVectors: 0, composed: 0, forComposition: 0, composeMs: 0 };
  const parentOf = new Map<RasterPlan, { parent: RasterPlan; slot: number }>();
  const waiting = new Map<RasterPlan, { images: (RasterImages | null)[]; left: number }>();
  const index = (node: RasterPlan): void => {
    if (!node.fromVectors) waiting.set(node, { images: [null, null, null, null], left: node.children.filter((c) => c !== null).length });
    node.children.forEach((child, slot) => {
      if (child === null) return;
      // A node drawn from the vectors draws its whole square: its children are drawn for themselves.
      if (!node.fromVectors) parentOf.set(child, { parent: node, slot });
      index(child);
    });
  };
  index(plan);

  const done = async (node: RasterPlan, images: RasterImages): Promise<void> => {
    if (node.stored) {
      counts.stored++;
      await host.store(node, images);
    } else {
      counts.forComposition++;
    }
    const link = parentOf.get(node);
    if (link === undefined) return;
    const wait = waiting.get(link.parent)!;
    wait.images[link.slot] = images;
    if (--wait.left > 0) return;
    waiting.delete(link.parent);
    counts.composed++;
    const started = performance.now();
    const composed = composeRaster(wait.images);
    counts.composeMs += performance.now() - started;
    await done(link.parent, composed);
  };

  for (const batch of rasterBatches(plan, b)) {
    counts.batches++;
    const draw = await host.open(batch);
    for (const node of batch.drawn) {
      counts.fromVectors++;
      await done(node, draw(node));
    }
  }
  if (waiting.size > 0) throw new Error(`${waiting.size} composed rasters were never completed.`);
  return counts;
}

/**
 * A composed raster: each child's image scaled to half into its quadrant (child bit 0 east, bit 1 north; rows run from
 * the top, so the north children fill the top half). Colour averages each 2×2 block, premultiplied. A layer pixel takes
 * the first of its four that holds a layer: an id cannot be averaged.
 */
export function composeRaster(children: readonly (RasterImages | null)[], size = RASTER_SIZE): RasterImages {
  const colour = new Uint8Array(size * size * 4);
  const layer = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let child = 0; child < 4; child++) {
    const images = children[child];
    if (images === null || images === undefined) continue;
    const left = (child & 1) * half;
    const top = (child >> 1) === 1 ? 0 : half;
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        const out = ((top + y) * size + left + x) * 4;
        const a = ((2 * y) * size + 2 * x) * 4;
        const quad = [a, a + 4, a + size * 4, a + size * 4 + 4];
        for (let c = 0; c < 4; c++) {
          colour[out + c] = (images.colour[quad[0] + c] + images.colour[quad[1] + c] + images.colour[quad[2] + c] + images.colour[quad[3] + c] + 2) >> 2;
        }
        const taken = quad.find((at) => images.layer[at + 2] !== 0);
        if (taken !== undefined) layer.set(images.layer.subarray(taken, taken + 4), out);
      }
    }
  }
  return { colour, layer };
}

/**
 * A colour image laid over a background, as a frame that drew it directly would hold it: premultiplied, so each pixel
 * is its colour plus the background times what it leaves uncovered. `background` is GL colour (0 to 1).
 */
export function compositeRaster(colour: Uint8Array, background: readonly [number, number, number] | readonly number[]): Uint8Array {
  const out = new Uint8Array(colour.length);
  const bg = background.map((c) => Math.round(c * 255));
  for (let i = 0; i < colour.length; i += 4) {
    const uncovered = 1 - colour[i + 3] / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.min(255, Math.round(colour[i + c] + bg[c] * uncovered));
    out[i + 3] = 255;
  }
  return out;
}

/**
 * A premultiplied colour image as an image file holds it, unpremultiplied (§5.16): the stored rasters go through a
 * canvas, which keeps colour so. Each channel is rounded to the nearest, so premultiplying it again gives back every
 * byte: the error is at most half a step, scaled by alpha / 255.
 */
export function unpremultiply(colour: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(colour.length);
  for (let i = 0; i < colour.length; i += 4) {
    const alpha = colour[i + 3];
    if (alpha !== 0) for (let c = 0; c < 3; c++) out[i + c] = Math.round((colour[i + c] * 255) / alpha);
    out[i + 3] = alpha;
  }
  return out;
}

/** The other way: what a decoded image's pixels are once premultiplied, as a texture holds them. */
export function premultiply(colour: Uint8Array | Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(colour.length);
  for (let i = 0; i < colour.length; i += 4) {
    const alpha = colour[i + 3];
    for (let c = 0; c < 3; c++) out[i + c] = Math.round((colour[i + c] * alpha) / 255);
    out[i + 3] = alpha;
  }
  return out;
}
