/**
 * The one place that maps the CAD library's objects to this library's plain data and back. The types here are structural,
 * written after the CAD library's classes (`DimensionLinear`, `DimensionStyle`, ...), so a class instance fits and the CAD
 * library may change its classes without this library noticing, as long as these few names stay.
 */
import { defaultDimStyle, type DimensionData, type DimensionKind, type DimStyle, type OverrideRecord } from './dim-style';
import type { AnnotEntity, Pt3 } from './types';

interface XYZLike {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
interface NamedLike {
  readonly name: string;
}
interface Named {
  readonly name?: string;
}

/** The fields of the CAD library's `DimensionStyle` that this builder reads. */
export interface CadDimStyleLike {
  readonly name: string;
  readonly postFix?: string;
  readonly scaleFactor?: number;
  readonly arrowSize?: number;
  readonly extensionLineOffset?: number;
  readonly extensionLineExtension?: number;
  readonly dimensionLineIncrement?: number;
  readonly rounding?: number;
  readonly dimensionLineExtension?: number;
  readonly textHeight?: number;
  readonly centerMarkSize?: number;
  readonly tickSize?: number;
  readonly linearScaleFactor?: number;
  readonly dimensionLineGap?: number;
  readonly plusTolerance?: number;
  readonly minusTolerance?: number;
  readonly generateTolerances?: boolean;
  readonly limitsGeneration?: boolean;
  readonly textInsideHorizontal?: boolean;
  readonly textOutsideHorizontal?: boolean;
  readonly suppressFirstExtensionLine?: boolean;
  readonly suppressSecondExtensionLine?: boolean;
  readonly suppressFirstDimensionLine?: boolean;
  readonly suppressSecondDimensionLine?: boolean;
  readonly textVerticalAlignment?: number;
  readonly zeroHandling?: number;
  readonly alternateUnitDimensioning?: boolean;
  readonly alternateUnitScaleFactor?: number;
  readonly textOutsideExtensions?: boolean;
  readonly textInsideExtensions?: boolean;
  readonly suppressOutsideExtensions?: boolean;
  readonly separateArrowBlocks?: boolean;
  readonly textMovement?: number;
  readonly decimalPlaces?: number;
  readonly decimalSeparator?: number;
  readonly dimensionFit?: number;
  readonly isExtensionLineLengthFixed?: boolean;
  readonly fixedExtensionLineLength?: number;
  readonly dimensionUnit?: number;
  readonly angularUnit?: number;
  readonly angularDecimalPlaces?: number;
  readonly arrowBlock?: Named | null;
  readonly dimArrow1?: Named | null;
  readonly dimArrow2?: Named | null;
  readonly style?: Named | null;
}

/** The style of a CAD `DimensionStyle` record; a variable the record lacks keeps the default. */
export function dimStyleFromCad(s: CadDimStyleLike): DimStyle {
  const pick = <T,>(v: T | undefined, d: T): T => (v === undefined ? d : v);
  const d = defaultDimStyle;
  return {
    ...d,
    name: s.name,
    dimpost: pick(s.postFix, d.dimpost),
    dimscale: pick(s.scaleFactor, d.dimscale),
    dimasz: pick(s.arrowSize, d.dimasz),
    dimexo: pick(s.extensionLineOffset, d.dimexo),
    dimexe: pick(s.extensionLineExtension, d.dimexe),
    dimdli: pick(s.dimensionLineIncrement, d.dimdli),
    dimrnd: pick(s.rounding, d.dimrnd),
    dimdle: pick(s.dimensionLineExtension, d.dimdle),
    dimtxt: pick(s.textHeight, d.dimtxt),
    dimcen: pick(s.centerMarkSize, d.dimcen),
    dimtsz: pick(s.tickSize, d.dimtsz),
    dimlfac: pick(s.linearScaleFactor, d.dimlfac),
    dimgap: pick(s.dimensionLineGap, d.dimgap),
    dimtp: pick(s.plusTolerance, d.dimtp),
    dimtm: pick(s.minusTolerance, d.dimtm),
    dimtol: pick(s.generateTolerances, d.dimtol),
    dimlim: pick(s.limitsGeneration, d.dimlim),
    dimtih: pick(s.textInsideHorizontal, d.dimtih),
    dimtoh: pick(s.textOutsideHorizontal, d.dimtoh),
    dimse1: pick(s.suppressFirstExtensionLine, d.dimse1),
    dimse2: pick(s.suppressSecondExtensionLine, d.dimse2),
    dimsd1: pick(s.suppressFirstDimensionLine, d.dimsd1),
    dimsd2: pick(s.suppressSecondDimensionLine, d.dimsd2),
    dimtad: pick(s.textVerticalAlignment, d.dimtad),
    dimzin: pick(s.zeroHandling, d.dimzin),
    dimalt: pick(s.alternateUnitDimensioning, d.dimalt),
    dimaltf: pick(s.alternateUnitScaleFactor, d.dimaltf),
    dimtofl: pick(s.textOutsideExtensions, d.dimtofl),
    dimtix: pick(s.textInsideExtensions, d.dimtix),
    dimsoxd: pick(s.suppressOutsideExtensions, d.dimsoxd),
    dimsah: pick(s.separateArrowBlocks, d.dimsah),
    dimtmove: pick(s.textMovement, d.dimtmove),
    dimdec: pick(s.decimalPlaces, d.dimdec),
    dimdsep: s.decimalSeparator === undefined ? d.dimdsep : String.fromCharCode(s.decimalSeparator),
    dimatfit: pick(s.dimensionFit, d.dimatfit),
    dimfxlon: pick(s.isExtensionLineLengthFixed, d.dimfxlon),
    dimfxl: pick(s.fixedExtensionLineLength, d.dimfxl),
    dimlunit: pick(s.dimensionUnit, d.dimlunit),
    dimaunit: pick(s.angularUnit, d.dimaunit),
    dimadec: pick(s.angularDecimalPlaces, d.dimadec),
    dimblk: s.arrowBlock?.name ?? '',
    dimblk1: s.dimArrow1?.name ?? '',
    dimblk2: s.dimArrow2?.name ?? '',
    dimtxsty: s.style?.name ?? d.dimtxsty,
  };
}

/** A CAD dimension entity, as its classes have it. */
export interface CadDimensionLike {
  readonly flags: number;
  readonly attachmentPoint: number;
  readonly definitionPoint: XYZLike;
  readonly textMiddlePoint: XYZ3;
  readonly text: string;
  readonly textRotation: number;
  readonly measurement: number;
  readonly normal: XYZLike;
  readonly flipArrow1: boolean;
  readonly flipArrow2: boolean;
  readonly style: (CadDimStyleLike & NamedLike) | null;
  readonly rotation?: number;
  readonly extLineRotation?: number;
  readonly firstPoint?: XYZLike;
  readonly secondPoint?: XYZLike;
  readonly angleVertex?: XYZLike;
  readonly dimensionArc?: XYZLike;
  readonly leaderLength?: number;
  readonly featureLocation?: XYZLike;
  readonly leaderEndpoint?: XYZLike;
  readonly center?: XYZLike;
}
type XYZ3 = XYZLike;

const p3 = (p: XYZLike | undefined): Pt3 => (p ? [p.x, p.y, p.z] : [0, 0, 0]);

/**
 * A dimension from the CAD library. Which kind it is comes from `kind` (the class), not from the flags, because a DXF's
 * and a DWG's flags differ for the three-point angular. `overrides` are the `DSTYLE` pairs of its extended data, read by the
 * caller (the CAD library's typed codec when it has one).
 */
export function dimensionFromCad(
  d: CadDimensionLike,
  kind: DimensionKind,
  extras: { overrides?: readonly OverrideRecord[]; storedBlock?: readonly AnnotEntity[]; id?: string; typedSettled?: boolean; resolveHandle?: (h: string) => string | undefined } = {},
): DimensionData {
  return {
    id: extras.id,
    kind,
    style: d.style ? dimStyleFromCad(d.style) : defaultDimStyle,
    styleOverrides: extras.overrides,
    resolveHandle: extras.resolveHandle,
    definitionPoint: p3(d.definitionPoint),
    textMiddlePoint: p3(d.textMiddlePoint),
    text: d.text,
    textRotation: d.textRotation,
    textUserDefined: (d.flags & 128) !== 0,
    attachment: d.attachmentPoint,
    rotation: d.rotation ?? 0,
    extLineRotation: d.extLineRotation ?? 0,
    firstPoint: p3(d.firstPoint),
    secondPoint: p3(d.secondPoint),
    angleVertex: p3(d.angleVertex),
    dimensionArc: p3(d.dimensionArc),
    leaderLength: d.leaderLength ?? 0,
    featureLocation: p3(d.featureLocation),
    leaderEndpoint: p3(d.leaderEndpoint),
    ordinateX: (d.flags & 64) !== 0,
    center: p3(d.center),
    flipArrow1: d.flipArrow1,
    flipArrow2: d.flipArrow2,
    measurement: d.measurement,
    normal: p3(d.normal),
    storedBlock: extras.storedBlock,
    typedSettled: extras.typedSettled,
  };
}
