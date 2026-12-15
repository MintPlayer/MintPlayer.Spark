import type { BlockRecord } from './generated/blocks/blockrecord';
import type { CadDocument } from './generated/document';
import { ensureRootDictionary, numberedObject } from './generated/imaging';
import { colorByBlock, type Color } from './generated/color';
import { MultiLeader, MultiLeaderLeaderLine, MultiLeaderLeaderRoot } from './generated/entities/multileader';
import { MultiLeaderStyle } from './generated/objects/multileaderstyle';
import type { TextStyle } from './generated/tables/textstyle';
import { XYZ } from './generated/math/points';
import type { MultiLeaderGeometry } from './leader-layout';

// Writing a MULTILEADER the way AutoCAD stores one (annotation PRD D29, M12): the context data (roots, lines, text with its place, height, style, the
// landing, the arrow and its size, the scale) and the entity's own copies of what its style says, so a file opens in AutoCAD without an audit error.
// What the entity and the context hold was compared with real ones (the report of M12): the same fields, with a line holding only its tip and the
// root's connection point closing it.

/** What a leader looks like besides where it is: the style's own values, which the entity copies and marks where it differs. */
export interface MultiLeaderLook {
  readonly lineColor: Color;
  /** A line weight in the CAD's own units (-2 by block). */
  readonly lineWeight: number;
  readonly textColor: Color;
  /** The attachment of the leader to the text, per side (TextAttachmentType: 1 is the middle of the top line). */
  readonly leftAttachment: number;
  readonly rightAttachment: number;
  /** The text's justification (0 left, 1 centre, 2 right). */
  readonly alignment: number;
}

export const defaultMultiLeaderLook: MultiLeaderLook = {
  lineColor: colorByBlock,
  lineWeight: -2,
  textColor: colorByBlock,
  leftAttachment: 1,
  rightAttachment: 1,
  alignment: 0,
};

/** The objects a leader refers to: its style, its text style, its arrow block and the block it points at. */
export interface MultiLeaderRefs {
  readonly style: MultiLeaderStyle | null;
  readonly textStyle: TextStyle | null;
  readonly arrow: BlockRecord | null;
  readonly block: BlockRecord | null;
}

// DXF 90 of a multileader: which of the style's properties it overrides.
const OVERRIDE = { path: 0x1, lineColor: 0x2, lineWeight: 0x8, landing: 0x10, gap: 0x20, dogleg: 0x40, distance: 0x80, arrow: 0x100, arrowSize: 0x200, contentType: 0x400, textStyle: 0x800, left: 0x1000, textColor: 0x8000, textHeight: 0x10000, frame: 0x20000, right: 0x2000000, scale: 0x1000000 } as const;

const xyz = (p: readonly [number, number], z: number): XYZ => new XYZ(p[0], p[1], z);

/** The flags of what this leader holds that its style does not say. */
function overrides(entity: MultiLeader, g: MultiLeaderGeometry, look: MultiLeaderLook, style: MultiLeaderStyle | null): number {
  if (style === null) return 0;
  const c = entity.contextData;
  const differs = (a: number, b: number): boolean => Math.abs(a - b) > 1e-9;
  let flags = 0;
  if (entity.pathType !== style.pathType) flags |= OVERRIDE.path;
  if (look.lineColor.index !== style.lineColor.index) flags |= OVERRIDE.lineColor;
  if (look.lineWeight !== style.leaderLineWeight) flags |= OVERRIDE.lineWeight;
  if (entity.enableLanding !== style.enableLanding) flags |= OVERRIDE.landing;
  if (entity.enableDogleg !== style.enableDogleg) flags |= OVERRIDE.dogleg;
  if (differs(c.landingGap, style.landingGap)) flags |= OVERRIDE.gap;
  if (differs(entity.landingDistance, style.landingDistance)) flags |= OVERRIDE.distance;
  if ((entity.arrowhead?.name ?? '') !== (style.arrowhead?.name ?? '')) flags |= OVERRIDE.arrow;
  if (differs(c.arrowheadSize, style.arrowheadSize)) flags |= OVERRIDE.arrowSize;
  if (entity.contentType !== style.contentType) flags |= OVERRIDE.contentType;
  if ((entity.textStyle?.name ?? '') !== (style.textStyle?.name ?? '')) flags |= OVERRIDE.textStyle;
  if (differs(c.textHeight, style.textHeight)) flags |= OVERRIDE.textHeight;
  if (look.textColor.index !== style.textColor.index) flags |= OVERRIDE.textColor;
  if (entity.textFrame !== style.textFrame) flags |= OVERRIDE.frame;
  if (look.leftAttachment !== style.textLeftAttachment) flags |= OVERRIDE.left;
  if (look.rightAttachment !== style.textRightAttachment) flags |= OVERRIDE.right;
  if (differs(g.scale, style.scaleFactor)) flags |= OVERRIDE.scale;
  return flags;
}

/**
 * Writes the geometry and the look into `entity`: the context data whole, and the entity's copies of what the style says, with the flags of what
 * differs. The entity's handle, owner and layer are the caller's.
 */
export function writeMultiLeader(entity: MultiLeader, g: MultiLeaderGeometry, look: MultiLeaderLook, refs: MultiLeaderRefs, mode: 'new' | 'edit' = 'new'): void {
  // An edit changes where things are and keeps what the file holds of the look: colours, attachments, columns, the mask, the style.
  const keep = mode === 'edit';
  const style = refs.style;
  const c = entity.contextData;
  const z = g.z;
  const text = g.text;
  const block = g.block;
  const firstRoot = g.roots[0];
  const tip = firstRoot?.lines[0]?.points[0] ?? text?.at ?? block?.at ?? ([0, 0] as const);

  if (!keep) entity.style = style;
  if (!keep) entity.textStyle = refs.textStyle;
  entity.contentType = text !== null ? 2 : block !== null ? 1 : 0;
  entity.pathType = g.path === 'spline' ? 2 : g.path === 'invisible' ? 0 : 1;
  if (!keep) entity.lineColor = look.lineColor;
  if (!keep) entity.leaderLineWeight = look.lineWeight;
  entity.enableLanding = g.landingOn;
  entity.enableDogleg = g.landingOn;
  entity.landingDistance = firstRoot?.landing ?? 0;
  entity.arrowhead = refs.arrow;
  entity.arrowheadSize = g.arrowSize;
  if (!keep) entity.textLeftAttachment = look.leftAttachment;
  if (!keep) entity.textRightAttachment = look.rightAttachment;
  if (!keep) entity.textTopAttachment = 0;
  if (!keep) entity.textBottomAttachment = 0;
  if (!keep) entity.textAngle = 1;
  if (!keep) entity.textAlignment = look.alignment;
  if (!keep) entity.textColor = look.textColor;
  entity.textFrame = text?.frame ?? false;
  entity.textAttachmentPoint = text?.attachment ?? 1;
  if (!keep) entity.textAttachmentDirection = 0;
  entity.blockContent = refs.block;
  entity.blockContentScale = new XYZ(block?.scale[0] ?? 1, block?.scale[1] ?? 1, 1);
  entity.blockContentRotation = block?.rotation ?? 0;
  entity.scaleFactor = g.scale;
  if (!keep) entity.enableAnnotationScale = false;

  c.scaleFactor = g.scale;
  c.contentBasePoint = xyz(text?.at ?? block?.at ?? tip, z);
  c.textHeight = text?.height ?? 0;
  c.arrowheadSize = g.arrowSize;
  c.landingGap = g.gap;
  if (!keep) c.textLeftAttachment = look.leftAttachment;
  if (!keep) c.textRightAttachment = look.rightAttachment;
  if (!keep) c.textTopAttachment = 0;
  if (!keep) c.textBottomAttachment = 0;
  if (!keep) c.textAlignment = look.alignment;
  if (!keep) c.blockContentConnection = 0;
  c.hasTextContents = text !== null;
  c.hasContentsBlock = text === null && block !== null;
  c.textLabel = text?.value ?? '';
  if (!keep) c.textNormal = new XYZ(0, 0, 1);
  if (!keep) c.textStyle = refs.textStyle;
  c.textLocation = xyz(text?.at ?? [0, 0], z);
  c.direction = xyz(text?.direction ?? [1, 0], 0);
  if (!keep) c.textRotation = 0;
  c.boundaryWidth = text?.boxWidth ?? 0;
  c.boundaryHeight = text?.boxHeight ?? 0;
  if (!keep) c.lineSpacingFactor = text?.lineSpacing ?? 1;
  if (!keep) c.lineSpacing = 1;
  if (!keep) c.textColor = look.textColor;
  c.textAttachmentPoint = text?.attachment ?? 1;
  if (!keep) c.flowDirection = 5;
  if (!keep) c.backgroundFillColor = colorByBlock;
  if (!keep) c.backgroundScaleFactor = 1.5;
  if (!keep) c.backgroundTransparency = 0;
  c.backgroundFillEnabled = text?.mask ?? false;
  if (!keep) c.backgroundMaskFillOn = text?.mask ?? false;
  if (!keep) c.columnType = 0;
  if (!keep) c.textHeightAutomatic = false;
  if (!keep) c.columnWidth = 0;
  if (!keep) c.columnGutter = 0;
  if (!keep) c.columnFlowReversed = false;
  if (!keep) c.columnSizes.length = 0;
  if (!keep) c.wordBreak = false;
  c.basePoint = xyz(tip, z);
  if (!keep) c.baseDirection = new XYZ(1, 0, 0);
  if (!keep) c.baseVertical = new XYZ(0, 1, 0);
  if (!keep) c.normalReversed = false;
  c.blockContent = refs.block;
  if (!keep) c.blockContentNormal = new XYZ(0, 0, 1);
  c.blockContentLocation = xyz(block?.at ?? [0, 0], z);
  c.blockContentScale = new XYZ(block?.scale[0] ?? 1, block?.scale[1] ?? 1, 1);
  c.blockContentRotation = block?.rotation ?? 0;
  if (!keep) c.blockContentColor = colorByBlock;
  c.transformationMatrix.length = 0;
  if (c.hasContentsBlock && block !== null) {
    // The block's place as AutoCAD keeps it: the scale and the turn, then the place, in the DWG's order of the 16 numbers.
    const cos = Math.cos(block.rotation);
    const sin = Math.sin(block.rotation);
    c.transformationMatrix.push(cos * block.scale[0], sin * block.scale[0], 0, 0, -sin * block.scale[1], cos * block.scale[1], 0, 0, 0, 0, 1, 0, block.at[0], block.at[1], z, 1);
  }

  c.leaderRoots.length = 0;
  g.roots.forEach((root, rootIndex) => {
    const out = new MultiLeaderLeaderRoot();
    out.contentValid = true;
    out.unknown = true;
    out.connectionPoint = xyz(root.connection, z);
    out.direction = xyz(root.direction, 0);
    out.landingDistance = root.landing;
    out.leaderIndex = rootIndex;
    out.textAttachmentDirection = 0;
    root.lines.forEach((line, lineIndex) => {
      const made = new MultiLeaderLeaderLine();
      made.index = lineIndex;
      made.pathType = g.path === 'spline' ? 2 : 1;
      made.overrideFlags = 0;
      for (const p of line.points) made.points.push(xyz(p, z));
      out.lines.push(made);
    });
    c.leaderRoots.push(out);
  });

  if (!keep) entity.propertyOverrideFlags = overrides(entity, g, look, style);
}

/** A multileader style with the values a drawing without one needs: AutoCAD's own "Standard", in the sizes given (drawing units). */
export function newMultiLeaderStyle(name: string, values: { readonly arrowSize: number; readonly textHeight: number; readonly landingGap: number; readonly landingDistance: number; readonly spline?: boolean; readonly arrow?: BlockRecord | null; readonly textStyle?: TextStyle | null; readonly scale?: number }): MultiLeaderStyle {
  const style = new MultiLeaderStyle();
  style.name = name;
  style.contentType = 2;
  style.pathType = values.spline === true ? 2 : 1;
  style.arrowheadSize = values.arrowSize;
  style.arrowhead = values.arrow ?? null;
  style.textHeight = values.textHeight;
  style.landingGap = values.landingGap;
  style.landingDistance = values.landingDistance;
  style.enableLanding = true;
  style.enableDogleg = true;
  style.textStyle = values.textStyle ?? null;
  style.scaleFactor = values.scale ?? 1;
  style.textLeftAttachment = 1;
  style.textRightAttachment = 1;
  style.lineColor = colorByBlock;
  style.textColor = colorByBlock;
  style.leaderLineWeight = -2;
  style.maxLeaderSegmentsPoints = 2;
  style.breakGapSize = values.landingGap * 1.5;
  style.alignSpace = values.textHeight;
  return style;
}


/**
 * The multileader style of this name in the drawing, made in its dictionary (ACAD_MLEADERSTYLE, made too when the drawing has none) from `values`
 * when the drawing lacks it. A leader of a drawing without a style opens in AutoCAD only with one.
 */
export function ensureMultiLeaderStyle(document: CadDocument, name: string, values: Parameters<typeof newMultiLeaderStyle>[1]): MultiLeaderStyle | null {
  const dictionary = ensureRootDictionary(document, 'ACAD_MLEADERSTYLE');
  if (dictionary === null) return null;
  const found = dictionary.get(name);
  if (found instanceof MultiLeaderStyle) return found;
  const style = newMultiLeaderStyle(name, { textStyle: document.textStyles.get(document.header.currentTextStyleName || 'Standard'), ...values });
  numberedObject(document, style);
  dictionary.add(name, style);
  return style;
}

/**
 * Makes a MULTILEADER in `block` from a geometry and its look, with its style (made when the drawing has none) and the blocks and text style it names.
 * The entity gets its handle from the document; the caller sets the layer. Null for a drawing without a root dictionary.
 */
export function addMultiLeader(document: CadDocument, block: BlockRecord, g: MultiLeaderGeometry, look: MultiLeaderLook, style: MultiLeaderStyle | null): MultiLeader {
  const entity = new MultiLeader();
  writeMultiLeader(entity, g, look, {
    style,
    textStyle: g.text?.styleName ? document.textStyles.get(g.text.styleName) : null,
    arrow: g.arrow === '' ? null : document.blockRecords.get(g.arrow),
    block: g.block === null ? null : document.blockRecords.get(g.block.name),
  });
  numberedObject(document, entity);
  entity.owner = block;
  block.entities.push(entity);
  return entity;
}
