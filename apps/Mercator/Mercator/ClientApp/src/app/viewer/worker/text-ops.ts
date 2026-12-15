import {
  AttachmentPointType,
  DEFAULT_DRAWING_SCALE,
  MText,
  TextEntity,
  TextHorizontalAlignment,
  TextVerticalAlignmentType,
  XYZ,
  type CadDocument,
  type Entity,
  type TextStyle,
} from '@mintplayer/mercator-cad';
import { setPaperHeight, unitsPerMetreOfDocument, type CommandOp, type TextJustify } from '@mintplayer/mercator-snap';
import { printedHeight } from '../text-defaults';

// The entities TEXT and MTEXT make (styles PRD D11, D39): each command ends in an op, and the worker puts its entity in the
// drawing with the current text style (`$TEXTSTYLE`). Apart from the worker so that it can be tested.

/** What a text command asks for. */
export type TextOp = Extract<CommandOp, { kind: 'text' | 'mtext' }>;

/** How wide the average glyph is as a fraction of the height, for the height ALIGNED justification derives from two points [U: no font metrics in the worker]. */
const AVERAGE_ADVANCE = 0.6;

/** The horizontal and vertical alignment AutoCAD's justification names. */
const JUSTIFICATIONS: Readonly<Record<TextJustify, readonly [TextHorizontalAlignment, TextVerticalAlignmentType]>> = {
  left: [TextHorizontalAlignment.Left, TextVerticalAlignmentType.Baseline],
  center: [TextHorizontalAlignment.Center, TextVerticalAlignmentType.Baseline],
  right: [TextHorizontalAlignment.Right, TextVerticalAlignmentType.Baseline],
  aligned: [TextHorizontalAlignment.Aligned, TextVerticalAlignmentType.Baseline],
  middle: [TextHorizontalAlignment.Middle, TextVerticalAlignmentType.Middle],
  fit: [TextHorizontalAlignment.Fit, TextVerticalAlignmentType.Baseline],
  topLeft: [TextHorizontalAlignment.Left, TextVerticalAlignmentType.Top],
  topCenter: [TextHorizontalAlignment.Center, TextVerticalAlignmentType.Top],
  topRight: [TextHorizontalAlignment.Right, TextVerticalAlignmentType.Top],
  middleLeft: [TextHorizontalAlignment.Left, TextVerticalAlignmentType.Middle],
  middleCenter: [TextHorizontalAlignment.Center, TextVerticalAlignmentType.Middle],
  middleRight: [TextHorizontalAlignment.Right, TextVerticalAlignmentType.Middle],
  bottomLeft: [TextHorizontalAlignment.Left, TextVerticalAlignmentType.Bottom],
  bottomCenter: [TextHorizontalAlignment.Center, TextVerticalAlignmentType.Bottom],
  bottomRight: [TextHorizontalAlignment.Right, TextVerticalAlignmentType.Bottom],
};

/** The style an op names, else the drawing's current one (`$TEXTSTYLE`), else Standard. */
function styleOf(document: CadDocument, name: string | null): TextStyle | null {
  return document.textStyles.get(name ?? document.header.currentTextStyleName) ?? document.textStyles.get('Standard') ?? null;
}

/** The height a style gives, or a printed 2.5 mm at the drawing's scale when it has none. */
export function defaultTextHeight(style: TextStyle | null, scale: number = DEFAULT_DRAWING_SCALE): number {
  return style !== null && style.height > 0 ? style.height : printedHeight(scale);
}

function textEntity(document: CadDocument, op: Extract<TextOp, { kind: 'text' }>, scale: number): TextEntity {
  const style = styleOf(document, op.style);
  const text = new TextEntity();
  const [horizontal, vertical] = JUSTIFICATIONS[op.justify];
  text.value = op.value;
  text.style = style;
  text.horizontalAlignment = horizontal;
  text.verticalAlignment = vertical;
  text.insertPoint = new XYZ(op.at[0], op.at[1], 0);
  text.rotation = op.rotation;
  text.height = op.height ?? defaultTextHeight(style, scale);
  if (op.end !== null && (op.justify === 'aligned' || op.justify === 'fit')) {
    // The baseline runs between the two points: the rotation follows it, and the second point is the alignment point.
    const dx = op.end[0] - op.at[0];
    const dy = op.end[1] - op.at[1];
    text.alignmentPoint = new XYZ(op.end[0], op.end[1], 0);
    text.rotation = Math.atan2(dy, dx);
    // ALIGNED keeps the proportions, so the width sets the height; FIT stretches the glyphs between the points at the height given.
    if (op.justify === 'aligned' || op.height === null) text.height = Math.max(Math.hypot(dx, dy) / (Math.max(1, op.value.length) * AVERAGE_ADVANCE * text.widthFactor), 1e-9);
  } else if (op.justify !== 'left') {
    // Every other justification is anchored at its second alignment point (DXF 11): the point the user gave.
    text.alignmentPoint = new XYZ(op.at[0], op.at[1], 0);
  }
  // Annotation PRD D1: a height given in mm on paper is kept so, and follows the drawing's scale.
  if (op.paper !== undefined) setPaperHeight(text, op.paper.mm, op.paper.scale, unitsPerMetreOfDocument(document));
  return text;
}

function mtextEntity(document: CadDocument, op: Extract<TextOp, { kind: 'mtext' }>, scale: number): MText {
  const style = styleOf(document, op.style);
  const mtext = new MText();
  mtext.value = op.value;
  mtext.style = style;
  mtext.height = op.height ?? defaultTextHeight(style, scale);
  if (op.paper !== undefined) setPaperHeight(mtext, op.paper.mm, op.paper.scale, unitsPerMetreOfDocument(document));
  mtext.attachmentPoint = AttachmentPointType.TopLeft;
  mtext.insertPoint = new XYZ(op.at[0], op.at[1], 0);
  // The box's width, and the direction its lines run (DXF 11) for the rotation.
  mtext.rectangleWidth = op.width;
  mtext.alignmentPoint = new XYZ(Math.cos(op.rotation), Math.sin(op.rotation), 0);
  return mtext;
}

/** The entities the ops make, in order. `scale` is the drawing's 1:n (D29), for a style without a height. */
export function textEntities(document: CadDocument, ops: readonly TextOp[], scale: number = DEFAULT_DRAWING_SCALE): Entity[] {
  return ops.map((op) => (op.kind === 'text' ? textEntity(document, op, scale) : mtextEntity(document, op, scale)));
}
