import { AttributeEntity, AttributeFlags, COMMENT_APP, Insert, readText, writeText, type Entity } from '@mintplayer/mercator-cad';

// A shape's comment (styles PRD D13, D42): Pythagoras' "Commentaar". It is stored as MERCATOR_COMMENT extended data,
// which a DWG and a DXF both carry and other programs keep. On a symbol's INSERT it is also an invisible ATTRIB, which
// Pythagoras' import puts in the point's comment and AutoCAD shows.

/** The tag of the ATTRIB that carries a symbol's comment. */
export const COMMENT_TAG = 'COMMENT';

/** The shape's comment; empty when it has none. */
export function commentOf(entity: Entity): string {
  return readText(entity, COMMENT_APP);
}

/** Sets the shape's comment, in place; an empty one takes it away. Give it a copy, not a document's own entity. */
export function setComment(entity: Entity, text: string): void {
  writeText(entity, COMMENT_APP, text);
  if (entity instanceof Insert) setCommentAttribute(entity, text);
}

function setCommentAttribute(insert: Insert, text: string): void {
  const existing = insert.attributes.find((attribute) => attribute.tagName === COMMENT_TAG);
  if (text === '') {
    if (existing !== undefined) insert.attributes = insert.attributes.filter((attribute) => attribute !== existing);
    return;
  }
  if (existing !== undefined) {
    existing.value = text;
    return;
  }
  const attribute = new AttributeEntity();
  attribute.tagName = COMMENT_TAG;
  attribute.value = text;
  attribute.flags = AttributeFlags.Hidden;
  attribute.insertPoint = insert.insertPoint;
  attribute.layer = insert.layer;
  attribute.owner = insert.owner;
  insert.attributes.push(attribute);
}
