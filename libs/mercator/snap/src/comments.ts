import {
  AttributeEntity,
  AttributeFlags,
  COMMENT_APP,
  Insert,
  isSurveyPoint,
  pointMarksOf,
  readKeyValues,
  readText,
  setPointMarks,
  setSurveyPoint,
  SURVEY_APP,
  surveyPointOf,
  writeText,
  type Entity,
  type PointLabelStyle,
} from '@mintplayer/mercator-cad';

// A shape's comment (styles PRD D13, D42): Pythagoras' "Commentaar". It is stored as MERCATOR_COMMENT extended data,
// which a DWG and a DXF both carry and other programs keep. On a symbol's INSERT it is also an invisible ATTRIB, which
// Pythagoras' import puts in the point's comment and AutoCAD shows.
//
// A survey point has its comment, which surveyors call its code, in the ATTRIB `Comment` alone, where it is also the label
// beside the point (docs/mercator_pythagoras_PRD.md D2, docs/mercator_surveying_PRD.md D1). It is the same comment, so the two
// tags are one, and no extended data repeat it: another program that changes the label changes the code.

/** The tag of the ATTRIB that carries a symbol's comment. */
export const COMMENT_TAG = 'COMMENT';

const commentAttribute = (insert: Insert): AttributeEntity | undefined => insert.attributes.find((attribute) => attribute.tagName.toUpperCase() === COMMENT_TAG);

/** The shape's comment; empty when it has none. */
export function commentOf(entity: Entity): string {
  if (isSurveyPoint(entity)) return surveyPointOf(entity).code || readText(entity, COMMENT_APP);
  const text = readText(entity, COMMENT_APP);
  return text === '' && entity instanceof Insert ? (commentAttribute(entity)?.value ?? '') : text;
}

/**
 * Sets the shape's comment, in place; an empty one takes it away. Give it a copy, not a document's own entity. `labels` says
 * how a survey point's new label looks.
 */
export function setComment(entity: Entity, text: string, labels?: PointLabelStyle): void {
  if (isSurveyPoint(entity)) {
    // A code that is corrected is no longer the one the file had, so the doubt about it goes (leftovers PRD D17), as in the points window.
    if (text !== surveyPointOf(entity).code) {
      const doubts = pointMarksOf(readKeyValues(entity, SURVEY_APP)).doubts ?? [];
      if (doubts.includes('code')) setPointMarks(entity, { doubts: doubts.filter((doubt) => doubt !== 'code') });
    }
    writeText(entity, COMMENT_APP, '');
    setSurveyPoint(entity, { code: text }, labels);
    return;
  }
  writeText(entity, COMMENT_APP, text);
  if (entity instanceof Insert) setCommentAttribute(entity, text);
}

function setCommentAttribute(insert: Insert, text: string): void {
  const existing = commentAttribute(insert);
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
