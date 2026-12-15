import type { BlockRecord, Entity } from '@mintplayer/mercator-cad';
import { BoundsSink, type DrawContext, type GlyphRef, type Matrix, type Vec2, entityBounds } from './draw';

// D33's cells (docs/mercator_PRD.md §5.11): the entities of each block record live in the cells of a loose quadtree
// over a fixed grid in drawing units. A node at level ℓ covers 2^ℓ units from a multiple of 2^ℓ, so a cell's key needs
// no extents. An entity sits in the deepest node whose bounds, grown by half the node on each side, hold its box, and a
// node splits past CELL_ENTITIES entities or CELL_BYTES of records. A block definition whose records fit in
// PACKED_BLOCK_BYTES has no tree: it is packed, in definition order, into a pack of up to PACK_BYTES.

export const CELL_ENTITIES = 4096;
export const CELL_BYTES = 2 * 1024 * 1024;
export const PACKED_BLOCK_BYTES = 64 * 1024;
export const PACK_BYTES = 1024 * 1024;
/** The root covers 2^40 units, from -2^39. */
export const ROOT_LEVEL = 40;
/**
 * No node splits below 2^-12 units (a quarter millimetre in metres): a centre shifted by 2^39 keeps only 13 bits of
 * fraction, so a finer grid would not tell entities apart.
 */
export const FLOOR_LEVEL = -12;
const SHIFT = 2 ** 39;

/** A node of a block record's tree. */
export interface CellNode {
  level: number;
  ix: number;
  iy: number;
}

export const ROOT: CellNode = { level: ROOT_LEVEL, ix: 0, iy: 0 };

/** A node's key, unique within its block record. */
export function cellKey(node: CellNode): string {
  return `${node.level}/${node.ix}/${node.iy}`;
}

/** The node a key names. */
export function cellNodeOf(key: string): CellNode {
  const [level, ix, iy] = key.split('/').map(Number);
  return { level, ix, iy };
}

/** The node's bounds, not grown: [minX, minY, maxX, maxY]. */
export function cellBounds(node: CellNode): [number, number, number, number] {
  const side = 2 ** node.level;
  return [node.ix * side - SHIFT, node.iy * side - SHIFT, (node.ix + 1) * side - SHIFT, (node.iy + 1) * side - SHIFT];
}

/** A child of a node: 0 to 3, bit 0 east and bit 1 north. */
export function childNode(node: CellNode, child: number): CellNode {
  return { level: node.level - 1, ix: 2 * node.ix + (child & 1), iy: 2 * node.iy + (child >> 1) };
}

/**
 * The child of the node that a box goes to, or -1 when it stays: no box (NaN), larger than a child, outside the node,
 * or the node is on the floor.
 */
export function childOf(minX: number, minY: number, maxX: number, maxY: number, node: CellNode): number {
  if (node.level <= FLOOR_LEVEL || !(maxX >= minX && maxY >= minY)) return -1;
  const side = 2 ** (node.level - 1);
  if (Math.max(maxX - minX, maxY - minY) > side) return -1;
  const qx = Math.floor(((minX + maxX) / 2 + SHIFT) / side) - 2 * node.ix;
  const qy = Math.floor(((minY + maxY) / 2 + SHIFT) / side) - 2 * node.iy;
  if (qx < 0 || qx > 1 || qy < 0 || qy > 1) return -1;
  return qx + 2 * qy;
}

/**
 * An entry of the import's index, ENTRY numbers: the entity's box (minX, minY, maxX, maxY; NaN for none), then where its
 * records lie in the spool, their length in bytes, its block record's number, and the primitives it draws (§5.16).
 */
export const ENTRY = 8;
export const ENTRY_OFFSET = 4;
export const ENTRY_LENGTH = 5;
export const ENTRY_OWNER = 6;
export const ENTRY_PRIMITIVES = 7;

/** What a split needs to know of a node's entries, gathered as they go by. */
export class EntryStats {
  count = 0;
  bytes = 0;
  // Of the boxed entries: their centres' bounds and their largest side. An entry without a box stays wherever it is.
  boxed = 0;
  unboxed = 0;
  minCx = Infinity;
  minCy = Infinity;
  maxCx = -Infinity;
  maxCy = -Infinity;
  largest = 0;

  add(minX: number, minY: number, maxX: number, maxY: number, length: number): void {
    this.count++;
    this.bytes += length;
    if (!(maxX >= minX && maxY >= minY)) {
      this.unboxed++;
      return;
    }
    this.boxed++;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    if (cx < this.minCx) this.minCx = cx;
    if (cy < this.minCy) this.minCy = cy;
    if (cx > this.maxCx) this.maxCx = cx;
    if (cy > this.maxCy) this.maxCy = cy;
    this.largest = Math.max(this.largest, maxX - minX, maxY - minY);
  }

  /** Whether the node holding these entries is a cell: few enough, small enough, or one entity. */
  get fits(): boolean {
    return this.count <= 1 || (this.count <= CELL_ENTITIES && this.bytes <= CELL_BYTES);
  }
}

/**
 * The node a split of `node` reaches first that keeps an entry or sends entries to two children: the levels above it,
 * where every entry goes to one child, hold nothing.
 */
export function descend(node: CellNode, stats: EntryStats): CellNode {
  if (stats.unboxed > 0 || stats.boxed === 0) return node;
  let at = node;
  while (at.level > FLOOR_LEVEL) {
    const side = 2 ** (at.level - 1);
    if (stats.largest > side) break;
    const low = childOf(stats.minCx, stats.minCy, stats.minCx, stats.minCy, at);
    const high = childOf(stats.maxCx, stats.maxCy, stats.maxCx, stats.maxCy, at);
    if (low < 0 || low !== high) break;
    at = childNode(at, low);
  }
  return at;
}

/**
 * Builds a node's subtree from entries in memory: each cell is handed to `emit` with its entries' indices, a node that
 * keeps entries included. `entries` holds ENTRY numbers per entry.
 */
export function buildCells(entries: Float64Array, items: Uint32Array, node: CellNode, emit: (node: CellNode, items: Uint32Array) => void): void {
  const stack: [CellNode, Uint32Array][] = [[node, items]];
  while (stack.length > 0) {
    const [top, list] = stack.pop()!;
    const stats = new EntryStats();
    for (const i of list) {
      const at = i * ENTRY;
      stats.add(entries[at], entries[at + 1], entries[at + 2], entries[at + 3], entries[at + ENTRY_LENGTH]);
    }
    if (stats.fits) {
      emit(top, list);
      continue;
    }
    const at = descend(top, stats);
    const kinds = new Int8Array(list.length);
    const counts = [0, 0, 0, 0, 0];
    for (let j = 0; j < list.length; j++) {
      const e = list[j] * ENTRY;
      const kind = childOf(entries[e], entries[e + 1], entries[e + 2], entries[e + 3], at);
      kinds[j] = kind;
      counts[kind + 1]++;
    }
    const parts = counts.map((count) => new Uint32Array(count));
    const filled = [0, 0, 0, 0, 0];
    for (let j = 0; j < list.length; j++) {
      const part = kinds[j] + 1;
      parts[part][filled[part]++] = list[j];
    }
    if (parts[0].length > 0) emit(at, parts[0]);
    for (let child = 3; child >= 0; child--) {
      if (parts[child + 1].length > 0) stack.push([childNode(at, child), parts[child + 1]]);
    }
  }
}

/**
 * Where a new entity's records go in a layout's tree when it is saved (§5.36), given the tree's stored cells. The walk
 * is buildCells' own: from the root down along `childOf`, while a stored cell lies below. It ends at a stored leaf
 * (the entity joins it), at the node it straddles (the keeper there, stored or new), or at a node with nothing stored
 * under it (a new leaf). So an entity the import placed is placed in the same cell again.
 *
 * A save never moves an entity to another cell. Instead, several new entities at once are divided as the import divides
 * them, and a leaf that is full keeps what it has and passes new entities on to the nodes under it (`placeAll`).
 */
export class CellPlacement {
  /**
   * The cells, by key: the most entities each held, and the box they reach (null for none). An entity removed or undone is
   * not taken off: a cell counted too full is only divided sooner.
   */
  private readonly cells = new Map<string, { entities: number; box: [number, number, number, number] | null }>();
  /** The nodes strictly above a stored cell. */
  private readonly above = new Set<string>();

  constructor(nodes: Iterable<CellNode>) {
    for (const node of nodes) this.add(node);
  }

  /** Notes a stored cell: one the tree had, or one a save made. `entities` is how many it holds at least. */
  add(node: CellNode, entities = 0, box: readonly [number, number, number, number] | null = null): void {
    const held = this.cells.get(cellKey(node));
    if (held === undefined) this.cells.set(cellKey(node), { entities, box: box === null ? null : [...box] });
    else {
      held.entities = Math.max(held.entities, entities);
      if (box !== null) held.box = held.box === null ? [...box] : joinedBox(held.box, box);
    }
    let at = node;
    while (at.level < ROOT_LEVEL) {
      at = { level: at.level + 1, ix: Math.floor(at.ix / 2), iy: Math.floor(at.iy / 2) };
      const key = cellKey(at);
      if (this.above.has(key)) return;
      this.above.add(key);
    }
  }

  /** The cell node for an entity with this box (NaN for none). */
  place(minX: number, minY: number, maxX: number, maxY: number): CellNode {
    let at = ROOT;
    for (;;) {
      if (!this.above.has(cellKey(at))) return at;
      const child = childOf(minX, minY, maxX, maxY, at);
      if (child < 0) return at;
      at = childNode(at, child);
    }
  }

  /**
   * The cell nodes of new entities, each given by an entry as the import's index has them (ENTRY numbers), and noted as
   * placed there. Those that come to the same new leaf are divided as the import divides a node. Those that come to a leaf
   * they don't fit in any more go under it, from the node where they and what it holds part.
   */
  placeAll(entries: Float64Array): CellNode[] {
    const count = entries.length / ENTRY;
    const groups = new Map<string, { node: CellNode; items: number[] }>();
    for (let i = 0; i < count; i++) {
      const at = i * ENTRY;
      const node = this.place(entries[at], entries[at + 1], entries[at + 2], entries[at + 3]);
      const key = cellKey(node);
      const group = groups.get(key);
      if (group === undefined) groups.set(key, { node, items: [i] });
      else group.items.push(i);
    }
    const nodes = new Array<CellNode>(count);
    for (const { node, items } of groups.values()) {
      this.divide(entries, Uint32Array.from(items), node, (cell, list) => {
        let box: [number, number, number, number] | null = null;
        for (const i of list) {
          nodes[i] = cell;
          const at = i * ENTRY;
          if (!(entries[at + 2] >= entries[at] && entries[at + 3] >= entries[at + 1])) continue;
          const own: [number, number, number, number] = [entries[at], entries[at + 1], entries[at + 2], entries[at + 3]];
          box = box === null ? own : joinedBox(box, own);
        }
        this.add(cell, (this.cells.get(cellKey(cell))?.entities ?? 0) + list.length, box);
      });
    }
    return nodes;
  }

  private divide(entries: Float64Array, items: Uint32Array, node: CellNode, emit: (node: CellNode, items: Uint32Array) => void): void {
    const held = this.cells.get(cellKey(node));
    if (held === undefined) {
      buildCells(entries, items, node, emit);
      return;
    }
    const stats = new EntryStats();
    for (const i of items) {
      const at = i * ENTRY;
      stats.add(entries[at], entries[at + 1], entries[at + 2], entries[at + 3], entries[at + ENTRY_LENGTH]);
    }
    // What comes to a node above other cells stays there: it fits in no child. So does anything while there is room, or
    // where what the leaf holds has no box to part from.
    const room = stats.fits && held.entities + stats.count <= CELL_ENTITIES;
    if (room || held.box === null || this.above.has(cellKey(node))) {
      emit(node, items);
      return;
    }
    // The held cell's corners count as two entries without a size: what it holds may lie anywhere between them.
    const [minX, minY, maxX, maxY] = held.box;
    stats.add(minX, minY, minX, minY, 0);
    stats.add(maxX, maxY, maxX, maxY, 0);
    const at = descend(node, stats);
    const parts: number[][] = [[], [], [], [], []];
    for (const i of items) {
      const e = i * ENTRY;
      parts[childOf(entries[e], entries[e + 1], entries[e + 2], entries[e + 3], at) + 1].push(i);
    }
    if (parts[0].length > 0) emit(at, Uint32Array.from(parts[0]));
    for (let child = 0; child < 4; child++) {
      if (parts[child + 1].length > 0) buildCells(entries, Uint32Array.from(parts[child + 1]), childNode(at, child), emit);
    }
  }
}

/** The smallest box that holds both. */
export const joinedBox = (a: readonly [number, number, number, number], b: readonly [number, number, number, number]): [number, number, number, number] =>
  [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** The packs of small blocks: each block's number, in definition order, grouped while a pack stays within PACK_BYTES. */
export function packBlocks(blocks: readonly { block: number; bytes: number }[]): number[][] {
  const packs: number[][] = [];
  let pack: number[] = [];
  let bytes = 0;
  for (const block of blocks) {
    if (pack.length > 0 && bytes + block.bytes > PACK_BYTES) {
      packs.push(pack);
      pack = [];
      bytes = 0;
    }
    pack.push(block.block);
    bytes += block.bytes;
  }
  if (pack.length > 0) packs.push(pack);
  return packs;
}

/**
 * The boxes of the block records whose entities an import has met, in each block's own units, and the primitives each
 * draws. An INSERT's box takes its block's box through its transform (draw.ts's `DrawSink.block`), and its count adds
 * the block's; a block not met yet is noted, and the import works both out again once every block is known. So is a
 * block one of whose entities itself waits for a block: its box and count are not whole yet.
 */
export class BlockBoxes {
  private readonly boxes = new Map<BlockRecord, [number, number, number, number]>();
  private readonly primitives = new Map<BlockRecord, number>();
  private readonly waiting = new Set<BlockRecord>();

  /** Grows the block's box by an entity's, and its count by what the entity draws. */
  add(record: BlockRecord, box: readonly [number, number, number, number] | null, primitives = 0): void {
    if (primitives !== 0) this.primitives.set(record, (this.primitives.get(record) ?? 0) + primitives);
    if (box === null) return;
    const known = this.boxes.get(record);
    if (known === undefined) {
      this.boxes.set(record, [box[0], box[1], box[2], box[3]]);
      return;
    }
    known[0] = Math.min(known[0], box[0]);
    known[1] = Math.min(known[1], box[1]);
    known[2] = Math.max(known[2], box[2]);
    known[3] = Math.max(known[3], box[3]);
  }

  /** The block's box; undefined when none of its entities has a box (yet). */
  boxOf(record: BlockRecord): readonly [number, number, number, number] | undefined {
    return this.boxes.get(record);
  }

  /** The primitives the block draws, its own INSERTs' blocks included. */
  primitivesOf(record: BlockRecord): number {
    return this.primitives.get(record) ?? 0;
  }

  /** One of the block's entities waits for a block: an INSERT of it waits too, until `settled`. */
  wait(record: BlockRecord): void {
    this.waiting.add(record);
  }

  /** The block's waiting entities are settled: its box and count are whole. */
  settled(record: BlockRecord): void {
    this.waiting.delete(record);
  }

  /** Whether an INSERT can take the block's box and count now. */
  known(record: BlockRecord): boolean {
    return this.boxes.has(record) && !this.waiting.has(record);
  }
}

/** A block an entity draws through a matrix, whose box was not known when the entity's was taken. */
export interface PendingBlock {
  record: BlockRecord;
  matrix: Matrix;
}

/** An entity as the import measures it (D33): its box, and the primitives it draws, which the raster counts add up (§5.16). */
export interface ImportMeasure {
  box: [number, number, number, number] | null;
  /** Segments, arcs, points, glyphs and fill vertices, a known block's included; a pending block's come later. */
  primitives: number;
}

/**
 * An entity's box and count during an import, its blocks taken by their boxes and counts (D33). `pending` gets the
 * blocks not known yet.
 */
export function importMeasure(entity: Entity, context: DrawContext, blocks: BlockBoxes, pending: PendingBlock[]): ImportMeasure {
  const sink = new BlockBoundsSink(blocks, pending);
  const box = entityBounds(entity, context, sink);
  return { box, primitives: sink.primitives };
}

/**
 * Measures entities of an open document as the import does (`importMeasure`). Such a document has all its blocks, so a block is
 * measured when the first INSERT of it is, and kept: an INSERT's box and count are never left waiting. It goes with the document
 * as it stands: one whose blocks changed needs another.
 */
export class EntityMeasurer {
  private readonly blocks = new BlockBoxes();
  private readonly measured = new Set<BlockRecord>();

  constructor(readonly context: DrawContext) {}

  measure(entity: Entity): ImportMeasure {
    const pending: PendingBlock[] = [];
    const measure = importMeasure(entity, this.context, this.blocks, pending);
    const missing = pending.filter(({ record }) => !this.measured.has(record));
    if (missing.length === 0) return measure;
    for (const { record } of missing) this.add(record);
    return importMeasure(entity, this.context, this.blocks, []);
  }

  private add(record: BlockRecord): void {
    if (this.measured.has(record)) return;
    // Before its entities, so that a block that holds itself ends.
    this.measured.add(record);
    for (const entity of record.entities) {
      const { box, primitives } = this.measure(entity);
      this.blocks.add(record, box, primitives);
    }
  }
}

/** Grows a box by another's, through a matrix: its four corners. */
export function addBoxThrough(sink: BoundsSink, box: readonly [number, number, number, number], m: Matrix): void {
  for (const [x, y] of [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]] as const) {
    sink.add(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
  }
}

/** Takes the box and counts what is drawn, as the scene would draw it (a fill counts its vertices). */
class BlockBoundsSink extends BoundsSink {
  primitives = 0;

  constructor(private readonly blocks: BlockBoxes, private readonly pending: PendingBlock[]) {
    super();
  }

  override segment(a: Vec2, b: Vec2): void {
    this.primitives++;
    super.segment(a, b);
  }

  override arc(center: Vec2, radius: number, start: number, sweep: number): void {
    this.primitives++;
    super.arc(center, radius, start, sweep);
  }

  override point(at: Vec2): void {
    this.primitives++;
    super.point(at);
  }

  override glyph(matrix: Matrix, glyph: GlyphRef): void {
    this.primitives++;
    super.glyph(matrix, glyph);
  }

  override fill(loops: number[][]): void {
    for (const loop of loops) this.primitives += loop.length / 2;
    super.fill(loops);
  }

  block(record: BlockRecord, matrix: Matrix): boolean {
    if (!this.blocks.known(record)) {
      this.pending.push({ record, matrix });
    } else {
      addBoxThrough(this, this.blocks.boxOf(record)!, matrix);
      this.primitives += this.blocks.primitivesOf(record);
    }
    return true;
  }
}
