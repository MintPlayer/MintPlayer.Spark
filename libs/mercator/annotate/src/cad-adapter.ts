/**
 * The one place that maps the CAD library's objects to this library's plain data and back. The types here are structural,
 * written after the CAD library's classes (`DimensionLinear`, `DimensionStyle`, ...), so a class instance fits and the CAD
 * library may change its classes without this library noticing, as long as these few names stay.
 */
import { CODES, defaultDimStyle, type DimensionData, type DimensionKind, type DimStyle, type OverrideRecord } from './dim-style';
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
  readonly dimensionTextArrowFit?: number;
  readonly dimensionFit?: number;
  readonly isExtensionLineLengthFixed?: boolean;
  readonly fixedExtensionLineLength?: number;
  readonly linearUnitFormat?: number;
  readonly dimensionUnit?: number;
  readonly angularUnit?: number;
  readonly angularDecimalPlaces?: number;
  readonly arrowBlock?: Named | null;
  readonly dimArrow1?: Named | null;
  readonly dimArrow2?: Named | null;
  readonly style?: Named | null;
}

type FieldKind = 'num' | 'bool' | 'str' | 'color' | 'char' | 'block' | 'textStyle';

/** One DIMxxx variable and the fields of the CAD library's `DimensionStyle` that hold it (the first is the one read; every one is written). */
export interface DimStyleCadField {
  readonly key: keyof DimStyle;
  readonly fields: readonly string[];
  readonly kind: FieldKind;
}

const f = (key: keyof DimStyle, kind: FieldKind, ...fields: string[]): DimStyleCadField => ({ key, fields, kind });

/**
 * Every variable of {@link DimStyle} against the CAD library's field (annotation PRD D4, M10): the reader and the writer of a style's
 * record both go through it, so they cannot disagree. DIMLUNIT and DIMATFIT have two fields in the library (the new and the old code):
 * the old one is read only when the new one is absent, and both are written.
 */
export const DIM_STYLE_CAD: readonly DimStyleCadField[] = [
  f('dimpost', 'str', 'postFix'),
  f('dimapost', 'str', 'alternateDimensioningSuffix'),
  f('dimscale', 'num', 'scaleFactor'),
  f('dimasz', 'num', 'arrowSize'),
  f('dimexo', 'num', 'extensionLineOffset'),
  f('dimdli', 'num', 'dimensionLineIncrement'),
  f('dimexe', 'num', 'extensionLineExtension'),
  f('dimrnd', 'num', 'rounding'),
  f('dimdle', 'num', 'dimensionLineExtension'),
  f('dimtp', 'num', 'plusTolerance'),
  f('dimtm', 'num', 'minusTolerance'),
  f('dimfxl', 'num', 'fixedExtensionLineLength'),
  f('dimtxt', 'num', 'textHeight'),
  f('dimcen', 'num', 'centerMarkSize'),
  f('dimtsz', 'num', 'tickSize'),
  f('dimaltf', 'num', 'alternateUnitScaleFactor'),
  f('dimlfac', 'num', 'linearScaleFactor'),
  f('dimtvp', 'num', 'textVerticalPosition'),
  f('dimtfac', 'num', 'toleranceScaleFactor'),
  f('dimgap', 'num', 'dimensionLineGap'),
  f('dimaltrnd', 'num', 'alternateUnitRounding'),
  f('dimtol', 'bool', 'generateTolerances'),
  f('dimlim', 'bool', 'limitsGeneration'),
  f('dimtih', 'bool', 'textInsideHorizontal'),
  f('dimtoh', 'bool', 'textOutsideHorizontal'),
  f('dimse1', 'bool', 'suppressFirstExtensionLine'),
  f('dimse2', 'bool', 'suppressSecondExtensionLine'),
  f('dimsd1', 'bool', 'suppressFirstDimensionLine'),
  f('dimsd2', 'bool', 'suppressSecondDimensionLine'),
  f('dimalt', 'bool', 'alternateUnitDimensioning'),
  f('dimtofl', 'bool', 'textOutsideExtensions'),
  f('dimtix', 'bool', 'textInsideExtensions'),
  f('dimsoxd', 'bool', 'suppressOutsideExtensions'),
  f('dimsah', 'bool', 'separateArrowBlocks'),
  f('dimfxlon', 'bool', 'isExtensionLineLengthFixed'),
  f('dimtad', 'num', 'textVerticalAlignment'),
  f('dimzin', 'num', 'zeroHandling'),
  f('dimazin', 'num', 'angularZeroHandling'),
  f('dimaltd', 'num', 'alternateUnitDecimalPlaces'),
  f('dimadec', 'num', 'angularDecimalPlaces'),
  f('dimdec', 'num', 'decimalPlaces'),
  f('dimtdec', 'num', 'toleranceDecimalPlaces'),
  f('dimaltu', 'num', 'alternateUnitFormat'),
  f('dimalttd', 'num', 'alternateUnitToleranceDecimalPlaces'),
  f('dimaunit', 'num', 'angularUnit'),
  f('dimfrac', 'num', 'fractionFormat'),
  f('dimlunit', 'num', 'linearUnitFormat', 'dimensionUnit'),
  f('dimtmove', 'num', 'textMovement'),
  f('dimjust', 'num', 'textHorizontalAlignment'),
  f('dimtolj', 'num', 'toleranceAlignment'),
  f('dimtzin', 'num', 'toleranceZeroHandling'),
  f('dimaltz', 'num', 'alternateUnitZeroHandling'),
  f('dimalttz', 'num', 'alternateUnitToleranceZeroHandling'),
  f('dimatfit', 'num', 'dimensionTextArrowFit', 'dimensionFit'),
  f('dimtfill', 'num', 'textBackgroundFillMode'),
  f('dimlwd', 'num', 'dimensionLineWeight'),
  f('dimlwe', 'num', 'extensionLineWeight'),
  f('dimarcsym', 'num', 'arcLengthSymbolPosition'),
  f('dimclrd', 'color', 'dimensionLineColor'),
  f('dimclre', 'color', 'extensionLineColor'),
  f('dimclrt', 'color', 'textColor'),
  f('dimdsep', 'char', 'decimalSeparator'),
  f('dimtxsty', 'textStyle', 'style'),
  f('dimblk', 'block', 'arrowBlock'),
  f('dimblk1', 'block', 'dimArrow1'),
  f('dimblk2', 'block', 'dimArrow2'),
  f('dimldrblk', 'block', 'leaderArrow'),
];

/**
 * The obsolete codes (DIMUNIT 270, DIMFIT 287, the second field of those two variables) are read only when the newer one (DIMLUNIT, DIMATFIT)
 * is absent: it holds the class default and the obsolete one does not (a file of R14 or older has only the obsolete). The values are the
 * CAD library's own defaults for the two fields of each. A DIMFIT above 3 has no DIMATFIT of its own: it reads as 3.
 */
const OBSOLETE_DEFAULTS: Readonly<Record<string, { newer: number; obsolete: number; most: number }>> = {
  dimlunit: { newer: 2, obsolete: 2, most: 8 },
  dimatfit: { newer: 3, obsolete: 0, most: 3 },
};

/** The style of a CAD `DimensionStyle` record; a variable the record lacks keeps the default. */
export function dimStyleFromCad(s: CadDimStyleLike): DimStyle {
  const out: Record<string, string | number | boolean> = { ...defaultDimStyle, name: s.name };
  for (const { key, fields, kind } of DIM_STYLE_CAD) {
    let value = (s as unknown as Record<string, unknown>)[fields[0]];
    const old = OBSOLETE_DEFAULTS[key];
    if (old !== undefined && fields.length > 1) {
      const obsolete = (s as unknown as Record<string, unknown>)[fields[1]];
      if ((value === undefined || value === old.newer) && typeof obsolete === 'number' && obsolete !== old.obsolete) value = Math.min(obsolete, old.most);
    }
    if (kind === 'block') out[key] = (value as Named | null | undefined)?.name ?? '';
    else if (kind === 'textStyle') out[key] = (value as Named | null | undefined)?.name ?? defaultDimStyle.dimtxsty;
    else if (value === undefined || value === null) continue;
    else if (kind === 'color') {
      // A true colour has no index: the default stands (the record keeps its own).
      const index = (value as { index?: number }).index;
      if (typeof index === 'number' && index >= 0) out[key] = index;
    } else if (kind === 'char') out[key] = String.fromCharCode(value as number);
    else out[key] = value as number | boolean | string;
  }
  return out as unknown as DimStyle;
}

type RecordJson = null | boolean | number | string | { [member: string]: RecordJson };

/** How a style's names turn into the handles of the records they stand for. */
export interface DimStyleNames {
  /** The handle (as the records write it) of the text style of this name, or null when the drawing has none. */
  textStyle(name: string): string | null;
  /** The same for a block (an arrow). */
  block(name: string): string | null;
}

/**
 * The members of a DIMSTYLE record to set so that it holds `after`: only those that differ from `before` (all of them when `before`
 * is null). A member whose value is null is taken away (a name with nothing: no arrow block). A name the drawing has no record for is
 * left as it is, and a colour of a true colour stays (the style only knows indexes). Written the way the records hold the class.
 */
export function dimStyleRecordPatch(before: DimStyle | null, after: DimStyle, names: DimStyleNames): Record<string, RecordJson> {
  const patch: Record<string, RecordJson> = {};
  for (const { key, fields, kind } of DIM_STYLE_CAD) {
    const value = after[key];
    if (before !== null && before[key] === value) continue;
    let member: RecordJson;
    if (kind === 'color') member = { $t: 'Color', value: value as number };
    else if (kind === 'char') member = String(value).charCodeAt(0);
    else if (kind === 'block' || kind === 'textStyle') {
      if (value === '') member = null;
      else {
        const handle = kind === 'block' ? names.block(value as string) : names.textStyle(value as string);
        if (handle === null) continue;
        member = { $h: handle };
      }
    } else member = value as RecordJson;
    for (const field of fields) patch[field] = member;
  }
  return patch;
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

/** The CAD library's `DimensionOverrides` (`dimensionOverridesOf`): the group codes the dimension overrides and a style that holds their values. */
export interface CadOverridesLike {
  readonly codes: readonly number[];
  readonly values: CadDimStyleLike;
}

/** The variables a dimension overrides, as a patch of this library's style: only the codes the set names, with their values. */
export function overridesFromCad(overrides: CadOverridesLike): Partial<DimStyle> {
  const full = dimStyleFromCad(overrides.values);
  const out: Record<string, unknown> = {};
  for (const code of overrides.codes) {
    const entry = CODES[code];
    if (entry !== undefined) out[entry[0]] = full[entry[0]];
  }
  return out as Partial<DimStyle>;
}

/**
 * A patch of this library's style as what to write into the CAD library's overrides: the group codes to mark (`DimensionOverrides.mark`)
 * and the values to set on its style, by the CAD fields (every field of a variable that has two). Names (arrow blocks, the text style) are not here: the caller has the tables to find them by.
 */
export function overridesToCad(patch: Partial<DimStyle>): { codes: number[]; values: Record<string, string | number | boolean> } {
  const codes: number[] = [];
  const values: Record<string, string | number | boolean> = {};
  const fieldsOf = new Map(DIM_STYLE_CAD.map((entry) => [entry.key, entry]));
  for (const [code, [key]] of Object.entries(CODES)) {
    const value = patch[key];
    if (value === undefined) continue;
    codes.push(Number(code));
    const entry = fieldsOf.get(key);
    // A name is the caller's to find (a record in a table); a colour is a number for it to turn into one.
    if (entry === undefined || entry.kind === 'block' || entry.kind === 'textStyle') continue;
    for (const field of entry.fields) values[field] = entry.kind === 'char' ? String(value).charCodeAt(0) : (value as string | number | boolean);
  }
  return { codes, values };
}
