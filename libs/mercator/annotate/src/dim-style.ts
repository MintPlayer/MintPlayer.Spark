/**
 * A dimension's style and its own overrides (annotation PRD D4, F10).
 *
 * The style is a flat record named after the DIMxxx variables, so the DSTYLE codes map by a table. Two thirds of the real
 * dimensions change something of their style for themselves (F10), so the effective style is what every rule reads.
 *
 * SWAP POINT: how the overrides are read lives behind {@link OverrideCodec}. {@link dstyleCodec} reads the raw `DSTYLE`
 * extended data (what a DWG and a DXF carry). When the CAD library gets a typed codec, write an `OverrideCodec` over it and
 * pass it to {@link effectiveStyle}; nothing else changes.
 */
import type { Pt3 } from './types';
import type { AnnotEntity } from './types';

export type DimensionKind = 'linear' | 'aligned' | 'angular2' | 'angular3' | 'radius' | 'diameter' | 'ordinate' | 'arc';

/** The DIMxxx variables a dimension reads. Names are the AutoCAD variable names in lower case. */
export interface DimStyle {
  name: string;
  dimpost: string;
  dimapost: string;
  dimscale: number;
  dimasz: number;
  dimexo: number;
  dimdli: number;
  dimexe: number;
  dimrnd: number;
  dimdle: number;
  dimtp: number;
  dimtm: number;
  dimfxl: number;
  dimtxt: number;
  dimcen: number;
  dimtsz: number;
  dimaltf: number;
  dimlfac: number;
  dimtvp: number;
  dimtfac: number;
  dimgap: number;
  dimaltrnd: number;
  dimtol: boolean;
  dimlim: boolean;
  dimtih: boolean;
  dimtoh: boolean;
  dimse1: boolean;
  dimse2: boolean;
  /** 0 centred, 1 above, 2 outside, 3 JIS, 4 below. */
  dimtad: number;
  /** Zero suppression of the primary units: bit 4 leading, bit 8 trailing; 0..3 the feet and inches forms. */
  dimzin: number;
  /** Zero suppression of angles: 0 none, 1 leading, 2 trailing, 3 both. */
  dimazin: number;
  dimalt: boolean;
  dimaltd: number;
  dimtofl: boolean;
  dimsah: boolean;
  dimtix: boolean;
  dimsoxd: boolean;
  dimclrd: number;
  dimclre: number;
  dimclrt: number;
  /** Decimals of angles; -1 follows DIMDEC. */
  dimadec: number;
  dimdec: number;
  dimtdec: number;
  dimaltu: number;
  dimalttd: number;
  /** 0 decimal degrees, 1 degrees minutes seconds, 2 gradians (gon), 3 radians. */
  dimaunit: number;
  dimfrac: number;
  /** 1 scientific, 2 decimal, 3 engineering, 4 architectural, 5 fractional, 6 windows desktop. */
  dimlunit: number;
  /** The decimal separator: one character. */
  dimdsep: string;
  /** 0 the line moves with the text, 1 add a leader, 2 free. */
  dimtmove: number;
  dimjust: number;
  dimsd1: boolean;
  dimsd2: boolean;
  dimtolj: number;
  dimtzin: number;
  dimaltz: number;
  dimalttz: number;
  /** 0 both outside, 1 arrows first, 2 text first, 3 best fit. */
  dimatfit: number;
  dimfxlon: boolean;
  /** The text style's name. */
  dimtxsty: string;
  dimldrblk: string;
  /** The arrow block's name; '' is the closed filled arrow. */
  dimblk: string;
  dimblk1: string;
  dimblk2: string;
  dimlwd: number;
  dimlwe: number;
  dimtfill: number;
  /** 0 the symbol before the text, 1 above it, 2 none. */
  dimarcsym: number;
}

export const defaultDimStyle: DimStyle = {
  name: 'Standard',
  dimpost: '',
  dimapost: '',
  dimscale: 1,
  dimasz: 0.18,
  dimexo: 0.0625,
  dimdli: 0.38,
  dimexe: 0.18,
  dimrnd: 0,
  dimdle: 0,
  dimtp: 0,
  dimtm: 0,
  dimfxl: 1,
  dimtxt: 0.18,
  dimcen: 0.09,
  dimtsz: 0,
  dimaltf: 25.4,
  dimlfac: 1,
  dimtvp: 0,
  dimtfac: 1,
  dimgap: 0.09,
  dimaltrnd: 0,
  dimtol: false,
  dimlim: false,
  dimtih: true,
  dimtoh: true,
  dimse1: false,
  dimse2: false,
  dimtad: 0,
  dimzin: 0,
  dimazin: 0,
  dimalt: false,
  dimaltd: 2,
  dimtofl: false,
  dimsah: false,
  dimtix: false,
  dimsoxd: false,
  dimclrd: 0,
  dimclre: 0,
  dimclrt: 0,
  dimadec: -1,
  dimdec: 4,
  dimtdec: 4,
  dimaltu: 2,
  dimalttd: 2,
  dimaunit: 0,
  dimfrac: 0,
  dimlunit: 2,
  dimdsep: '.',
  dimtmove: 0,
  dimjust: 0,
  dimsd1: false,
  dimsd2: false,
  dimtolj: 1,
  dimtzin: 0,
  dimaltz: 0,
  dimalttz: 0,
  dimatfit: 3,
  dimfxlon: false,
  dimtxsty: 'Standard',
  dimldrblk: '',
  dimblk: '',
  dimblk1: '',
  dimblk2: '',
  dimlwd: -2,
  dimlwe: -2,
  dimtfill: 0,
  dimarcsym: 0,
};

/** One record of the `DSTYLE` extended data after its opening brace: DXF group code and value, as read. */
export type OverrideRecord = readonly [group: number, value: string | number];

/** What a codec found: the variables the dimension overrides, and the codes it did not know. */
export interface DimOverrides {
  readonly values: Partial<DimStyle>;
  readonly unknownCodes: readonly number[];
}

/** Reads a dimension's own overrides. The one interface to swap when the CAD library has a typed codec. */
export interface OverrideCodec {
  decode(records: readonly OverrideRecord[], resolveHandle?: (handle: string) => string | undefined): DimOverrides;
}

type Kind = 'str' | 'num' | 'bool' | 'int' | 'char' | 'name';
/** DSTYLE group code -> variable and kind. The DIMxxx codes are the ones of the DXF reference's DIMSTYLE table. */
export const CODES: Readonly<Record<number, readonly [keyof DimStyle, Kind]>> = {
  3: ['dimpost', 'str'],
  4: ['dimapost', 'str'],
  40: ['dimscale', 'num'],
  41: ['dimasz', 'num'],
  42: ['dimexo', 'num'],
  43: ['dimdli', 'num'],
  44: ['dimexe', 'num'],
  45: ['dimrnd', 'num'],
  46: ['dimdle', 'num'],
  47: ['dimtp', 'num'],
  48: ['dimtm', 'num'],
  49: ['dimfxl', 'num'],
  140: ['dimtxt', 'num'],
  141: ['dimcen', 'num'],
  142: ['dimtsz', 'num'],
  143: ['dimaltf', 'num'],
  144: ['dimlfac', 'num'],
  145: ['dimtvp', 'num'],
  146: ['dimtfac', 'num'],
  147: ['dimgap', 'num'],
  148: ['dimaltrnd', 'num'],
  69: ['dimtfill', 'int'],
  71: ['dimtol', 'bool'],
  72: ['dimlim', 'bool'],
  73: ['dimtih', 'bool'],
  74: ['dimtoh', 'bool'],
  75: ['dimse1', 'bool'],
  76: ['dimse2', 'bool'],
  77: ['dimtad', 'int'],
  78: ['dimzin', 'int'],
  79: ['dimazin', 'int'],
  170: ['dimalt', 'bool'],
  171: ['dimaltd', 'int'],
  172: ['dimtofl', 'bool'],
  173: ['dimsah', 'bool'],
  174: ['dimtix', 'bool'],
  175: ['dimsoxd', 'bool'],
  176: ['dimclrd', 'int'],
  177: ['dimclre', 'int'],
  178: ['dimclrt', 'int'],
  179: ['dimadec', 'int'],
  271: ['dimdec', 'int'],
  272: ['dimtdec', 'int'],
  273: ['dimaltu', 'int'],
  274: ['dimalttd', 'int'],
  275: ['dimaunit', 'int'],
  276: ['dimfrac', 'int'],
  277: ['dimlunit', 'int'],
  278: ['dimdsep', 'char'],
  279: ['dimtmove', 'int'],
  280: ['dimjust', 'int'],
  281: ['dimsd1', 'bool'],
  282: ['dimsd2', 'bool'],
  283: ['dimtolj', 'int'],
  284: ['dimtzin', 'int'],
  285: ['dimaltz', 'int'],
  286: ['dimalttz', 'int'],
  289: ['dimatfit', 'int'],
  290: ['dimfxlon', 'bool'],
  340: ['dimtxsty', 'name'],
  341: ['dimldrblk', 'name'],
  342: ['dimblk', 'name'],
  343: ['dimblk1', 'name'],
  344: ['dimblk2', 'name'],
  371: ['dimlwd', 'int'],
  372: ['dimlwe', 'int'],
};

const asNumber = (v: string | number): number => (typeof v === 'number' ? v : Number(String(v).replace(',', '.')));

/** Reads the pairs after `DSTYLE {`: 1070 code, then the value record. Both the DWG's and the DXF's xdata have this shape. */
export const dstyleCodec: OverrideCodec = {
  decode(records, resolveHandle) {
    const values: Record<string, string | number | boolean> = {};
    const unknown: number[] = [];
    for (let i = 0; i + 1 < records.length; i += 2) {
      const code = asNumber(records[i][1]);
      const raw = records[i + 1][1];
      const entry = CODES[code];
      if (!entry) {
        unknown.push(code);
        continue;
      }
      const [key, kind] = entry;
      switch (kind) {
        case 'str':
          values[key] = String(raw);
          break;
        case 'num':
          values[key] = asNumber(raw);
          break;
        case 'int':
          values[key] = Math.trunc(asNumber(raw));
          break;
        case 'bool':
          values[key] = asNumber(raw) !== 0;
          break;
        case 'char':
          values[key] = String.fromCharCode(asNumber(raw));
          break;
        case 'name': {
          const text = String(raw);
          values[key] = text === '0' || text === '' ? '' : (resolveHandle?.(text) ?? '');
          break;
        }
      }
    }
    return { values: values as Partial<DimStyle>, unknownCodes: unknown };
  },
};

/** Finds the `DSTYLE` group in an application's records (group code, value) and returns the pairs inside its braces. */
export function dstyleRecordsOf(xdata: readonly OverrideRecord[] | undefined): OverrideRecord[] {
  if (!xdata) return [];
  let i = 0;
  while (i < xdata.length && !(xdata[i][0] === 1000 && xdata[i][1] === 'DSTYLE')) i++;
  i++;
  if (i < xdata.length && xdata[i][0] === 1002) i++;
  const out: OverrideRecord[] = [];
  while (i < xdata.length && xdata[i][0] !== 1002) out.push(xdata[i++]);
  return out;
}

/** What the rules need of a dimension: its kind, its definition and its own overrides. */
export interface DimensionData {
  readonly id?: string;
  readonly kind: DimensionKind;
  /** The dimension's base style (DIMSTYLE record). */
  readonly style: DimStyle;
  /** The raw ACAD xdata records of the dimension (DSTYLE inside), or already the DSTYLE pairs. */
  readonly styleOverrides?: readonly OverrideRecord[];
  readonly resolveHandle?: (handle: string) => string | undefined;
  /** Group 10: the point the dimension line passes through (linear, aligned), or a circle point, or the origin. */
  readonly definitionPoint: Pt3;
  /** Group 11. */
  readonly textMiddlePoint: Pt3;
  /** Group 1: '' measured, ' ' none, else typed, with `<>` for the measured value. */
  readonly text: string;
  /** Group 53, radians. */
  readonly textRotation: number;
  /** Flag 128: the user put the text where it is. */
  readonly textUserDefined: boolean;
  readonly attachment: number;
  /** Linear: the rotation of the dimension line (group 50), radians. */
  readonly rotation: number;
  /** Group 52, radians; 0 none. */
  readonly extLineRotation: number;
  /** Group 13 and 14. */
  readonly firstPoint: Pt3;
  readonly secondPoint: Pt3;
  /** Group 15: an angular's vertex, a radial's chord point. */
  readonly angleVertex: Pt3;
  /** Group 16: an angular's arc point. */
  readonly dimensionArc: Pt3;
  /** Radial: group 40. */
  readonly leaderLength: number;
  /** Ordinate: group 13 and 14, and flag 64. */
  readonly featureLocation: Pt3;
  readonly leaderEndpoint: Pt3;
  readonly ordinateX: boolean;
  /** Arc length: the centre. */
  readonly center: Pt3;
  readonly flipArrow1: boolean;
  readonly flipArrow2: boolean;
  /** Group 42 as stored. */
  readonly measurement: number;
  readonly normal: Pt3;
  /** The block stored in the file, when it has one. */
  readonly storedBlock?: readonly AnnotEntity[];
  /** D23: the user said that the typed number is meant (Mercator's xdata, {@link TYPED_SETTLED_KEY}). */
  readonly typedSettled?: boolean;
}

const zero3: Pt3 = [0, 0, 0];

/** A dimension with every field defaulted: tests and hosts give only what they have. */
export function dimensionData(init: Partial<DimensionData> & Pick<DimensionData, 'kind'>): DimensionData {
  return {
    style: defaultDimStyle,
    definitionPoint: zero3,
    textMiddlePoint: zero3,
    text: '',
    textRotation: 0,
    textUserDefined: false,
    attachment: 5,
    rotation: 0,
    extLineRotation: 0,
    firstPoint: zero3,
    secondPoint: zero3,
    angleVertex: zero3,
    dimensionArc: zero3,
    leaderLength: 0,
    featureLocation: zero3,
    leaderEndpoint: zero3,
    ordinateX: false,
    center: zero3,
    flipArrow1: false,
    flipArrow2: false,
    measurement: 0,
    normal: [0, 0, 1],
    ...init,
  };
}

/** The style the dimension is drawn with: its base style plus its own overrides (F10: two thirds of the real ones have some). */
export function effectiveStyle(dimension: DimensionData, codec: OverrideCodec = dstyleCodec): DimStyle {
  if (!dimension.styleOverrides || dimension.styleOverrides.length === 0) return dimension.style;
  const pairs = dimension.styleOverrides.some((r) => r[0] === 1000 && r[1] === 'DSTYLE')
    ? dstyleRecordsOf(dimension.styleOverrides)
    : dimension.styleOverrides;
  const { values } = codec.decode(pairs, dimension.resolveHandle);
  return { ...dimension.style, ...values };
}
