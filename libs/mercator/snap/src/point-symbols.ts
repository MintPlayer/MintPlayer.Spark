import {
  COMMENT_APP,
  Insert,
  isSurveyPoint,
  Point,
  readText,
  setSurveyPoint,
  transformEntity,
  TransformRefused,
  translation,
  writeText,
  XYZ,
  type BlockRecord,
  type Entity,
  type PointLabelStyle,
  type SurveyPoint,
} from '@mintplayer/mercator-cad';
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

/**
 * Whether an INSERT stands for a point: one of a symbol's block (styles PRD D24), or a survey point, whatever its block
 * (docs/mercator_surveying_PRD.md D1): the points of a Pythagoras drawing have blocks that are no symbols of ours.
 */
export const symbolInsert = (entity: Entity): entity is Insert => entity instanceof Insert && (isSurveyPoint(entity) || (entity.block !== null && isSymbolBlock(entity.block)));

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
  return pointAs(point, block, scale, rotation);
}

/**
 * The survey point that replaces a POINT (D1): an INSERT of `block` at its place, with its handle, layer and colour, and what
 * `change` says. The POINT's Z is its height; at 0 it has none. Its comment becomes the code.
 */
export function pointToSurveyPoint(point: Point, block: BlockRecord, change: Partial<SurveyPoint>, style: PointLabelStyle): Insert {
  const insert = pointAs(point, block, 1, 0);
  const z = point.location.z;
  const code = readText(insert, COMMENT_APP);
  writeText(insert, COMMENT_APP, '');
  setSurveyPoint(insert, { ...(z === 0 ? {} : { height: z }), ...(code === '' ? {} : { code }), ...change }, style);
  return insert;
}

/**
 * Gives a point another symbol, in place: its labels, number and height stay. With no turn of its own asked for, it keeps the
 * one it had.
 */
export function withSymbol(insert: Insert, block: BlockRecord, scale: number, rotation: number = insert.rotation): void {
  insert.block = block;
  insert.rotation = rotation;
  insert.xScale = scale;
  insert.yScale = scale;
  insert.zScale = scale;
}

/** Moves a point's INSERT to a place, its labels with it; its height stays. */
export function movePointTo(insert: Insert, to: readonly [number, number]): void {
  try {
    transformEntity(insert, translation(to[0] - insert.insertPoint.x, to[1] - insert.insertPoint.y));
  } catch (error) {
    if (!(error instanceof TransformRefused)) throw error;
    insert.insertPoint = new XYZ(to[0], to[1], insert.insertPoint.z);
  }
}

function pointAs(point: Point, block: BlockRecord, scale: number, rotation: number): Insert {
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
