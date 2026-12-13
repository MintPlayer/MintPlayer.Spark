import { cellBounds, cellKey, cellNodeOf, childNode, FLOOR_LEVEL, ROOT, type CellNode } from './cells';

/**
 * The rasters of a layout's tree (D33, PRD §5.16, S16). A raster is its node's square, 2^ℓ units from a multiple of
 * 2^ℓ, at RASTER_SIZE pixels. A node's count is the primitives of the cells in its subtree: what a frame draws, an
 * INSERT's block included. A node over T has a stored raster. One over at most R is drawn from the vectors: every cell
 * whose box reaches its square, its subtree's, its ancestors' and any loose neighbour's. A bigger one is its four
 * children's images, each scaled to half; a child at or under T is then drawn for that only.
 */
export const RASTER_SIZE = 256;

/** A cell as the raster pass sees it: its node, the primitives its entities draw and the box they reach (null for none). */
export interface RasterCell {
  node: CellNode;
  primitives: number;
  box: readonly [number, number, number, number] | null;
}

/** A node of the plan. */
export interface RasterPlan {
  node: CellNode;
  /** The primitives of the cells in the node's subtree. */
  count: number;
  /**
   * The cells whose box comes within the margin of the node's square, as indices of the planner's input: what drawing
   * it loads. Those its box reaches alone when the margin would load more than B.
   */
  cells: number[];
  /**
   * The primitives of those cells: what drawing it from the vectors loads, the cells that reach in from its ancestors
   * and neighbours included. A batch is bounded by it.
   */
  loaded: number;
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
  /** A node over T primitives has a raster. */
  t: number;
  /** A raster over R primitives is composed from its children. */
  r: number;
  /**
   * How far past its box, in the raster's pixels, a cell draws: what is drawn in pixels (line widths, point symbols)
   * reaches past an entity's box. A cell that comes this close to a square is drawn into it, so a point symbol on a
   * seam shows on both sides. 0 when left out.
   */
  margin?: number;
  /**
   * The most a node loads through its margin (B, §5.16). Over it, the node draws only the cells its box reaches. The
   * margin can bring in far more than the node's own: a square much larger than the cells beside it comes within a
   * few of its pixels of all of them. There, what crosses its seam is a pixel or two. Unbounded when left out.
   */
  b?: number;
}

/** Whether a cell's box comes within `pad` units of a square: what a raster or a view's tile draws it for. */
export const reaches = (box: RasterCell['box'], square: readonly number[], pad: number): boolean =>
  box !== null && box[0] <= square[2] + pad && box[2] >= square[0] - pad && box[1] <= square[3] + pad && box[3] >= square[1] - pad;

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
  const pad = ((limits.margin ?? 0) * (square[2] - square[0])) / RASTER_SIZE;
  // What reaches with the margin is what its children choose from: their squares lie within it, and their margins are
  // half of it.
  const reaching = candidates.filter((i) => reaches(cells[i].box, square, pad));
  const sum = (list: readonly number[]) => list.reduce((total, i) => total + cells[i].primitives, 0);
  let drawn = reaching;
  let loaded = sum(reaching);
  if (limits.b !== undefined && loaded > limits.b && pad > 0) {
    drawn = reaching.filter((i) => reaches(cells[i].box, square, 0));
    loaded = sum(drawn);
  }
  // Nothing reaches: blank. A child with no entities of its own may still show a neighbour's.
  if (drawn.length === 0) return null;
  const count = reaching.reduce((total, i) => total + (inSubtree(nodes[i], node) ? cells[i].primitives : 0), 0);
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
  return { node, count, cells: drawn, loaded, stored, fromVectors, children };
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
 * A batch of the pass: consecutive subtrees, depth first, that load at most B primitives together (or one drawn from
 * the vectors, which is drawn whole anyway). `drawn` are their nodes drawn from the vectors, children before parents;
 * `cells` every cell that reaches one of them.
 */
export interface RasterBatch {
  roots: RasterPlan[];
  drawn: RasterPlan[];
  cells: number[];
}

/**
 * The batches of a plan, depth first: memory follows B, not the drawing. Above them the pass only composes. A batch is
 * bounded by what it loads (`loaded`, which counts a cell that reaches several of its subtrees more than once, so it
 * errs high). The subtrees under a node that loads more than B are packed into batches up to B, so each batch, which
 * opens the head and loads every block again, carries as much as it may: the corpus's DWG drew 106 batches of a
 * subtree each, 27 s of loading.
 */
export function rasterBatches(plan: RasterPlan, b: number): RasterBatch[] {
  // The subtrees a batch can take whole, depth first.
  const units: RasterPlan[] = [];
  const visit = (node: RasterPlan): void => {
    if (node.fromVectors || node.loaded <= b) units.push(node);
    else for (const child of node.children) if (child !== null) visit(child);
  };
  visit(plan);

  const batches: RasterBatch[] = [];
  let roots: RasterPlan[] = [];
  let count = 0;
  const close = (): void => {
    if (roots.length === 0) return;
    const drawn: RasterPlan[] = [];
    const collect = (at: RasterPlan): void => {
      for (const child of at.children) if (child !== null) collect(child);
      if (at.fromVectors) drawn.push(at);
    };
    for (const root of roots) collect(root);
    const cells = [...new Set(drawn.flatMap((at) => at.cells))].sort((x, y) => x - y);
    batches.push({ roots, drawn, cells });
    roots = [];
    count = 0;
  };
  for (const unit of units) {
    if (count + unit.loaded > b) close();
    roots.push(unit);
    count += unit.loaded;
  }
  close();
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
 * The rasters a viewer must not show (§5.36), by `cellKey`: those older than a cell in their subtree, or than a cell
 * above them whose box reaches their square. Their cells are drawn instead until a redraw lands. One layout's cells and
 * rasters, with the content versions they were saved or drawn at.
 */
export function staleRasters(
  cells: readonly (RasterCell & { version: number })[],
  rasters: readonly { node: CellNode; version: number }[],
): Set<string> {
  const stale = new Set<string>();
  if (rasters.length === 0) return stale;
  const oldest = Math.min(...rasters.map((raster) => raster.version));
  const newer = cells.filter((cell) => cell.version > oldest);
  for (const raster of rasters) {
    const square = cellBounds(raster.node);
    const older = newer.some(
      (cell) =>
        cell.version > raster.version &&
        (contains(raster.node, cell.node) || (contains(cell.node, raster.node) && reaches(cell.box, square, 0))),
    );
    if (older) stale.add(cellKey(raster.node));
  }
  return stale;
}

/** Whether node `b` is `a` or under it. Indices pass 2^31, so no shifts. */
function contains(a: CellNode, b: CellNode): boolean {
  if (b.level > a.level) return false;
  const side = 2 ** (a.level - b.level);
  return Math.floor(b.ix / side) === a.ix && Math.floor(b.iy / side) === a.iy;
}

/** What the redraw after a save asks of its host (§5.36). */
export interface RedrawHost {
  /**
   * Loads cells (as indices of the planner's input) and returns what draws a node whose cells are among them. They are let
   * go when the next ones are opened.
   */
  open(cells: readonly number[]): Promise<(node: RasterPlan) => RasterImages>;
  /** A stored raster's images as they are, for a parent composed again; null when they can't be had. */
  load(node: RasterPlan): Promise<RasterImages | null>;
  store(node: RasterPlan, images: RasterImages): Promise<void>;
  /** Removes a raster whose node fell to T or under. */
  remove(node: CellNode): Promise<void>;
}

export interface RedrawCounts {
  drawn: number;
  loaded: number;
  composed: number;
  stored: number;
  removed: number;
}

/**
 * Draws a layout's rasters again after a save (D33, §5.36). `plan` is the plan of the cells after it, `before` the
 * rasters stored before it (by `cellKey`), `changed` the boxes of what the save added or removed. A stored raster whose
 * square comes within the margin of a changed box is drawn again, its ancestors with it; one that rose over T is drawn;
 * one that fell to T or under is removed. A composed raster takes its clean children as stored.
 *
 * Nodes drawn one after another share one loading of their cells, up to B primitives together (`limits.b`): a large
 * import into an open drawing draws all of its rasters here, and reading the cells takes far longer than drawing.
 */
export async function redrawRasters(
  plan: RasterPlan | null,
  before: ReadonlySet<string>,
  changed: readonly (readonly [number, number, number, number])[],
  limits: RasterLimits,
  host: RedrawHost,
): Promise<RedrawCounts> {
  const counts: RedrawCounts = { drawn: 0, loaded: 0, composed: 0, stored: 0, removed: 0 };
  const now = new Set([...storedRasters(plan)].map((node) => cellKey(node.node)));
  for (const key of before) {
    if (now.has(key)) continue;
    await host.remove(cellNodeOf(key));
    counts.removed++;
  }
  if (plan === null) return counts;

  // A child's padded square lies within its parent's: a clean node has no dirty node under it.
  const dirty = (node: RasterPlan): boolean => {
    const square = cellBounds(node.node);
    const pad = ((limits.margin ?? 0) * (square[2] - square[0])) / RASTER_SIZE;
    return changed.some((box) => reaches(box, square, pad));
  };
  const clean = (node: RasterPlan): boolean => before.has(cellKey(node.node)) && !dirty(node);

  // What is drawn from the vectors, in the order below, when every clean child can be loaded; and the cells each is drawn
  // with. A node whose cells are all there already costs nothing: one under a node drawn before it.
  const order: RasterPlan[] = [];
  const foresee = (node: RasterPlan): void => {
    if (node.fromVectors) order.push(node);
    for (const child of node.children) {
      if (child === null || (child.stored ? clean(child) : node.fromVectors)) continue;
      foresee(child);
    }
  };
  if (plan.stored && !clean(plan)) foresee(plan);
  const cellsFor = new Map<RasterPlan, Set<number>>();
  let batch = new Set<number>();
  let loaded = 0;
  for (const node of order) {
    if (node.cells.some((cell) => !batch.has(cell))) {
      if (batch.size > 0 && loaded + node.loaded > (limits.b ?? Infinity)) {
        batch = new Set();
        loaded = 0;
      }
      loaded += node.loaded;
      for (const cell of node.cells) batch.add(cell);
    }
    cellsFor.set(node, batch);
  }
  let opened: { cells: Set<number>; draw: (node: RasterPlan) => RasterImages } | null = null;
  const drawn = async (node: RasterPlan): Promise<RasterImages> => {
    // One not foreseen stands in for a raster that could not be loaded.
    const cells = cellsFor.get(node) ?? new Set(node.cells);
    if (opened?.cells !== cells) opened = { cells, draw: await host.open([...cells].sort((a, b) => a - b)) };
    return opened.draw(node);
  };

  // Draws a node (and keeps it if stored), then the stored children a node drawn from the vectors leaves to themselves.
  const redraw = async (node: RasterPlan): Promise<RasterImages> => {
    let images: RasterImages;
    if (node.fromVectors) {
      counts.drawn++;
      images = await drawn(node);
    } else {
      const children: (RasterImages | null)[] = [];
      for (const child of node.children) children.push(child === null ? null : await childImages(child));
      counts.composed++;
      images = composeRaster(children);
    }
    if (node.stored) {
      await host.store(node, images);
      counts.stored++;
    }
    if (node.fromVectors) for (const child of node.children) if (child !== null) await walk(child);
    return images;
  };
  const childImages = async (child: RasterPlan): Promise<RasterImages> => {
    if (child.stored && clean(child)) {
      const loaded = await host.load(child);
      if (loaded !== null) {
        counts.loaded++;
        return loaded;
      }
    }
    return redraw(child);
  };
  const walk = async (node: RasterPlan): Promise<void> => {
    if (!node.stored || clean(node)) return;
    await redraw(node);
  };
  await walk(plan);
  return counts;
}

/**
 * A composed raster: each child's image scaled to half into its quadrant (child bit 0 east, bit 1 north; rows run from
 * the top, so the north children fill the top half). A layer pixel takes the first of its four that holds a layer: an
 * id cannot be averaged.
 *
 * The colour lays each 2×2 block's four pixels over each other, as four spots of the parent's pixel size (§5.16): the
 * pixel is covered 1 − Π(1 − aᵢ), in the mean colour of what covers it. A line one pixel wide covers half of each block
 * it crosses, so it stays a whole pixel, as the parent drawn from the vectors draws it; averaging would halve it at each
 * composed level, and a large drawing's top would fade to nothing. What is drawn at a size in pixels and is larger
 * than one (a point symbol) still comes out at half its size.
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
        let uncovered = 1;
        let alphas = 0;
        for (const at of quad) {
          uncovered *= 1 - images.colour[at + 3] / 255;
          alphas += images.colour[at + 3];
        }
        if (alphas !== 0) {
          const alpha = (1 - uncovered) * 255;
          for (let c = 0; c < 3; c++) {
            const sum = images.colour[quad[0] + c] + images.colour[quad[1] + c] + images.colour[quad[2] + c] + images.colour[quad[3] + c];
            colour[out + c] = Math.round((sum / alphas) * alpha);
          }
          colour[out + 3] = Math.round(alpha);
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
