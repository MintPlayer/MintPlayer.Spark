import { Insert, Point, XYZ, type BlockRecord, type Entity } from '@mintplayer/mercator-cad';
import { isSymbolBlock } from './primitives';

// A point's symbol (docs/mercator_styles_symbols_PRD.md D28). Choosing a symbol for a POINT replaces it by an INSERT of
// the symbol's block at the same place; choosing the drawing's `$PDMODE` writes the POINT back. Pure functions on
// entities, as nodes.ts's are: the worker gives them detached copies and puts the result in place of the old entity in
// one command (`replaceCommand`).
//
// **The handle is kept (S4).** A node that names a point entity names it by its handle (`H<hex>`, nodes.ts), in the
// MERCATOR xdata of every line and polyline that is linked to it, which may sit in cells the replacing command never
// loads. Re-pointing those links would mean loading and rewriting them all; keeping the handle changes none of them.
// The INSERT is the node from then on (`isPointEntity`), and back again.

/** Whether an INSERT is of a symbol's block (styles PRD D24). */
export const symbolInsert = (entity: Entity): entity is Insert => entity instanceof Insert && entity.block !== null && isSymbolBlock(entity.block);

/**
 * Whether the entity is a survey point as a node sees it: a POINT, or an INSERT of a symbol, which stands for one (D28).
 * Such an entity is itself the node its handle names, with its location (insertion point) as the vertex.
 */
export const isPointEntity = (entity: Entity): boolean => entity instanceof Point || symbolInsert(entity);

// What an entity of another class takes from the one it replaces: its place in the drawing (handle, owner, layer), how
// it looks (colour, linetype, lineweight, transparency, visibility), and the data other applications keep on it, which
// carries the comment (D42).
function inherit(to: Entity, from: Entity): void {
  to.handle = from.handle;
  to.owner = from.owner;
  to.layer = from.layer;
  to.color = from.color;
  to.isInvisible = from.isInvisible;
  to.lineType = from.lineType;
  to.lineTypeScale = from.lineTypeScale;
  to.lineWeight = from.lineWeight;
  to.transparency = from.transparency;
  to.material = from.material;
  to.extendedData = from.extendedData === null ? null : [...from.extendedData];
  to.xDictionary = from.xDictionary;
  if (to.xDictionary !== null) to.xDictionary.owner = to;
}

/**
 * The INSERT that replaces a POINT: of the symbol's block at the point's location, with the point's handle, layer,
 * colour and comment. `scale` is the INSERT's own scale (a print-size symbol's is n/1000, D4), `rotation` its turn.
 */
export function pointToInsert(point: Point, block: BlockRecord, scale: number, rotation: number): Insert {
  if (!isSymbolBlock(block)) throw new Error(`The block ${block.name} is not a symbol.`);
  const insert = new Insert();
  inherit(insert, point);
  insert.block = block;
  insert.insertPoint = new XYZ(point.location.x, point.location.y, point.location.z);
  insert.rotation = rotation;
  insert.xScale = scale;
  insert.yScale = scale;
  insert.zScale = scale;
  return insert;
}

/** The POINT that replaces a symbol's INSERT, `$PDMODE` again (D28): at its insertion point, with its handle, layer, colour and comment. */
export function insertToPoint(insert: Insert): Point {
  const point = new Point();
  inherit(point, insert);
  point.location = new XYZ(insert.insertPoint.x, insert.insertPoint.y, insert.insertPoint.z);
  return point;
}
