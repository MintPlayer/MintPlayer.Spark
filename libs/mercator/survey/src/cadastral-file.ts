// The coordinate file that goes with a plan filed before a deed (docs/mercator_surveying_PRD.md D24, F5). The ministerial
// decree of 18 November 2013, art. 6 § 2, prescribes a text file of three parts:
//   1° a header: the plan's author, the surveyor-expert's identification at the Federale Raad van landmeters-experten, the
//      plan's date, the parcels concerned and, where there is one, the lot number;
//   2° a line of 9 characters "=";
//   3° a table whose elements are separated by a tab, with the x and y coordinates of every corner.
// Art. 2 (as replaced in 2021, item 12bis) adds that a corner has a name and that the coordinate system is stated.
//
// What the decree leaves open, and this file chooses: the wording and order of the header lines (the order is the decree's),
// the date's notation, the table's columns, its decimals and decimal sign, the line ending and the encoding.

/** The two systems the decree names: "Lambert 1972 of Lambert 2008". */
export type CadastralCoordinateSystem = 'lambert72' | 'lambert2008';

export interface CadastralCorner {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

export interface CadastralParcel {
  readonly name: string;
  readonly corners: readonly CadastralCorner[];
}

/** Every field is optional here, so that what is missing can be named rather than refused by the type. */
export interface CadastralInput {
  /** The plan's author. */
  readonly author?: string;
  /** The surveyor-expert's number at the Federale Raad (or the cadastre's number for a civil servant). */
  readonly surveyorId?: string;
  /** The plan's date as `YYYY-MM-DD`. */
  readonly planDate?: string;
  /** The lot number, where the plan has one. */
  readonly lotNumber?: string;
  readonly coordinateSystem?: CadastralCoordinateSystem;
  readonly parcels: readonly CadastralParcel[];
}

export type CadastralField = 'author' | 'surveyorId' | 'planDate' | 'coordinateSystem' | 'parcels' | 'parcelName' | 'corners' | 'cornerName' | 'coordinates';

/** An obligatory field that is empty; `parcel` names the parcel a parcel's field belongs to. */
export interface CadastralMissing {
  readonly field: CadastralField;
  readonly parcel?: string;
}

export type CadastralFileResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly missing: readonly CadastralMissing[] };

/** The words of the file. Dutch, as the file goes to the Belgian administration. */
export interface CadastralLabels {
  readonly author: string;
  readonly surveyor: string;
  readonly date: string;
  readonly parcels: string;
  readonly lot: string;
  readonly coordinateSystem: string;
  readonly parcel: string;
  readonly corner: string;
  readonly x: string;
  readonly y: string;
}

export const CADASTRAL_LABELS: CadastralLabels = {
  author: 'Auteur',
  surveyor: 'Landmeter-expert',
  date: 'Datum',
  parcels: 'Percelen',
  lot: 'Kavel',
  coordinateSystem: 'Coördinatenstelsel',
  parcel: 'Perceel',
  corner: 'Hoekpunt',
  x: 'X',
  y: 'Y',
};

export interface CadastralOptions {
  readonly labels?: CadastralLabels;
  /** Decimals of a coordinate: three, a millimetre, unless said otherwise. */
  readonly decimals?: number;
}

const SYSTEMS: Readonly<Record<CadastralCoordinateSystem, string>> = { lambert72: 'Lambert 1972', lambert2008: 'Lambert 2008' };
/** The 9 characters of the decree's separator line. */
export const CADASTRAL_SEPARATOR = '=========';
const EOL = '\r\n';

const blank = (text: string | undefined): boolean => text === undefined || text.trim() === '';
/** A field's text on one line: a tab or a line break would break the file's structure. */
const field = (text: string): string => text.replaceAll(/[\t\r\n]+/gu, ' ').trim();

/** `YYYY-MM-DD` as `DD/MM/YYYY`, when it is a date. */
function belgianDate(iso: string | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(iso ?? '');
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${match[3]}/${match[2]}/${match[1]}` : null;
}

/** The obligatory fields that are empty, none when the file can be written. */
export function cadastralMissing(input: CadastralInput): CadastralMissing[] {
  const missing: CadastralMissing[] = [];
  if (blank(input.author)) missing.push({ field: 'author' });
  if (blank(input.surveyorId)) missing.push({ field: 'surveyorId' });
  if (belgianDate(input.planDate) === null) missing.push({ field: 'planDate' });
  if (input.coordinateSystem === undefined || !(input.coordinateSystem in SYSTEMS)) missing.push({ field: 'coordinateSystem' });
  if (input.parcels.length === 0) missing.push({ field: 'parcels' });
  for (const parcel of input.parcels) {
    if (blank(parcel.name)) missing.push({ field: 'parcelName' });
    if (parcel.corners.length < 3) missing.push({ field: 'corners', parcel: parcel.name });
    for (const corner of parcel.corners) {
      if (blank(corner.name)) missing.push({ field: 'cornerName', parcel: parcel.name });
      if (!Number.isFinite(corner.x) || !Number.isFinite(corner.y)) missing.push({ field: 'coordinates', parcel: parcel.name });
    }
  }
  return missing;
}

/**
 * The file's text: the header, the line of nine "=", and the table (a heading row, then a row per corner: parcel, corner,
 * x, y). The decree's lot number line is left out when the plan has no lot. Nothing is written while a field is missing.
 */
export function cadastralFile(input: CadastralInput, options: CadastralOptions = {}): CadastralFileResult {
  const missing = cadastralMissing(input);
  if (missing.length > 0) return { ok: false, missing };
  const labels = options.labels ?? CADASTRAL_LABELS;
  const decimals = options.decimals ?? 3;
  const number = (value: number): string => (Object.is(value, -0) ? 0 : value).toFixed(decimals).replace(/^-(0\.?0*)$/u, '$1');
  const header = [
    `${labels.author}: ${field(input.author!)}`,
    `${labels.surveyor}: ${field(input.surveyorId!)}`,
    `${labels.date}: ${belgianDate(input.planDate)!}`,
    `${labels.parcels}: ${input.parcels.map((p) => field(p.name)).join(', ')}`,
    ...(blank(input.lotNumber) ? [] : [`${labels.lot}: ${field(input.lotNumber!)}`]),
    `${labels.coordinateSystem}: ${SYSTEMS[input.coordinateSystem!]}`,
  ];
  const table = [
    [labels.parcel, labels.corner, labels.x, labels.y].join('\t'),
    ...input.parcels.flatMap((p) => p.corners.map((c) => [field(p.name), field(c.name), number(c.x), number(c.y)].join('\t'))),
  ];
  return { ok: true, text: [...header, CADASTRAL_SEPARATOR, ...table].join(EOL) + EOL };
}
