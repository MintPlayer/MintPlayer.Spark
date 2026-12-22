import { formatDrawingLength, formatLength, type LengthScale, type ReadoutAngleUnit } from '@mintplayer/mercator-core';
import { JOB_RECORD, type JobCorrection, type JobField, type JobPoints, type PointField } from '@mintplayer/mercator-formats';
import type { Report, ReportColumn, ReportTable } from '@mintplayer/mercator-survey';
import { fieldTimeText, fieldView, fieldZoneText, NO_VALUE, type FieldLine } from './field-view';
import { correctionValue, correctionWhat, type CorrectionSay } from './job-corrections-preview';
import type { PointRow } from './point-rows';

// The report of a job (docs/mercator_field_notes_PRD.md D52): from the kept source and the drawing. The job and its coordinate system, its
// own notes at the head (D47), the stations with how far their nails are off, the corrections that are on (field scans PRD D33), the
// drawing's points of the job as they stand now, the GPS points with their quality (D48), the set-out points (D49), and per code a table of
// its points' attributes. A note comes with what it hangs on. Lengths are in the drawing's unit; the corrections' in metres, as the
// corrections window has them.

/** What a job's report is made of. */
export interface JobReportOf {
  /** The kept file's name. */
  readonly job: string;
  readonly drawing: string;
  /** The drawing's coordinate system, as an EPSG code; null without one. */
  readonly crs: string | null;
  /** When the report is made, as the page writes it. */
  readonly made: string;
  readonly field: JobField;
  /** The drawing's points of the job, in the order they were drawn. */
  readonly points: readonly PointRow[];
  /** The stations and prisms of a `.job`, read with the corrections that are on; null for a JobXML, which has none to show. */
  readonly survey: Pick<JobPoints, 'stationPlaces' | 'prisms'> | null;
  /** The corrections that are on. */
  readonly corrections: readonly JobCorrection[];
}

/** How the report speaks: the page's texts and units. */
export interface JobReportSay {
  readonly t: (key: string) => string;
  readonly say: CorrectionSay;
  readonly scale: LengthScale;
  readonly angle: ReadoutAngleUnit;
}

const right = (label: string): ReportColumn => ({ label, right: true });

/**
 * A table without the columns no row fills: a job without photographs has no column for them, a station without notes none for those.
 * The first column names the row, and stays.
 */
function filled(table: ReportTable): ReportTable {
  if (table.rows.length === 0) return table;
  const kept = table.columns.map((_, i) => i === 0 || table.rows.some((row) => row[i] !== ''));
  return { ...table, columns: table.columns.filter((_, i) => kept[i]), rows: table.rows.map((row) => row.filter((_, i) => kept[i])) };
}
const notesText = (notes: readonly string[]): string => notes.join(' · ');

export function jobReport(of: JobReportOf, { t, say, scale, angle }: JobReportSay): Report {
  const { field, points } = of;
  const fieldOf = (point: PointRow): PointField | undefined => (point.source === undefined ? undefined : field.points.get(point.source.record));
  const measured = points.map((point) => fieldOf(point)?.measured ?? null).find((time) => time !== null) ?? null;
  const facts: [string, string][] = [
    [t('app.fieldJob'), of.job],
    [t('app.jobReportDrawing'), of.drawing],
    [t('app.jobReportSystem'), of.crs ?? NO_VALUE],
    [t('app.jobReportPoints'), String(points.length)],
    ...(measured === null ? [] : [[t('app.jobReportZone'), fieldZoneText(measured.zone)] as [string, string]]),
    [t('app.jobReportMade'), of.made],
    // The job's own notes at the head (D47).
    ...(field.notes.get(JOB_RECORD) ?? []).map((note): [string, string] => [t('app.fieldNotes'), note]),
  ];

  const tables: ReportTable[] = [];
  const stations = of.survey?.stationPlaces ?? [];
  if (stations.length > 0) {
    const kind = (station: (typeof stations)[number]): string =>
      t(station.kind === 'nail' ? 'app.jobCorrectionsKindNail' : station.kind === 'free' ? 'app.jobCorrectionsKindFree' : 'app.jobCorrectionsKindOther');
    tables.push({
      title: t('app.jobCorrectionsStations'),
      columns: [{ label: t('app.jobCorrectionsStation') }, { label: t('app.jobCorrectionsKind') }, right(t('app.jobCorrectionsInstrumentHeight')), right(t('app.jobReportMiss')), { label: t('app.fieldNotes') }],
      rows: stations.map((station) => [
        station.name,
        kind(station),
        formatLength(station.instrumentHeight, 'm', { decimals: 3, suffix: true }),
        station.miss === null ? NO_VALUE : formatLength(station.miss, 'm', { decimals: 3, suffix: true }),
        notesText(field.notes.get(station.record) ?? []),
      ]),
    });
  }
  if (of.corrections.length > 0) {
    tables.push({
      title: t('app.jobReportCorrections'),
      columns: [{ label: t('app.jobReportCorrection') }, { label: t('app.jobReportValue') }],
      rows: of.corrections.map((correction) => [correctionWhat(correction, of.survey, say), correctionValue(correction, of.survey, angle)]),
    });
  }

  tables.push({
    title: t('app.jobReportPoints'),
    columns: [
      { label: t('app.propPointNumber') },
      { label: t('app.pointsCode') },
      right(t('app.pointsX')),
      right(t('app.pointsY')),
      right(t('app.propPointHeight')),
      { label: t('app.pointsMeasured') },
      { label: t('app.fieldNotes') },
      right(t('app.fieldPhotographs')),
    ],
    rows: points.map((point) => {
      const own = fieldOf(point);
      return [
        point.number,
        point.code,
        formatDrawingLength(point.x, scale),
        formatDrawingLength(point.y, scale),
        point.height === null ? '' : formatDrawingLength(point.height, scale),
        own === undefined || own.measured === null ? '' : fieldTimeText(own.measured, false),
        notesText(own?.notes ?? []),
        own === undefined || own.photographs.length === 0 ? '' : String(own.photographs.length),
      ];
    }),
  });

  // GPS and setting out: a column per line that any point has, in the order Properties shows them.
  const viewed = points.flatMap((point) => {
    const own = fieldOf(point);
    return own === undefined ? [] : [{ point, view: fieldView({ job: of.job, point: own }, scale.unit) }];
  });
  const linesTable = (title: string, lines: (view: (typeof viewed)[number]['view']) => readonly FieldLine[]): void => {
    const shown = viewed.filter(({ view }) => lines(view).length > 0);
    if (shown.length === 0) return;
    const labels = [...new Set(shown.flatMap(({ view }) => lines(view).map(({ label }) => label)))];
    tables.push({
      title,
      columns: [{ label: t('app.propPointNumber') }, ...labels.map((label) => right(t(label)))],
      rows: shown.map(({ point, view }) => [point.number, ...labels.map((label) => lines(view).find((line) => line.label === label)?.value ?? '')]),
    });
  };
  linesTable(t('app.fieldGps'), (view) => view.gps);
  linesTable(t('app.fieldSetOut'), (view) => view.setOut);

  // Per code a table of its points' attributes, a column per attribute, in the order the points give them.
  const codes = new Map<string, { names: string[]; rows: Map<string, string>[]; numbers: string[] }>();
  let byName = false;
  for (const { point, view } of viewed) {
    const mine = new Map<string, Map<string, string>>();
    for (const attribute of view.attributes) {
      const values = mine.get(attribute.code) ?? new Map<string, string>();
      values.set(attribute.name, attribute.value);
      mine.set(attribute.code, values);
    }
    if (mine.size > 0 && view.attributesByName) byName = true;
    for (const [code, values] of mine) {
      const table = codes.get(code) ?? { names: [], rows: [], numbers: [] };
      for (const name of values.keys()) if (!table.names.includes(name)) table.names.push(name);
      table.rows.push(values);
      table.numbers.push(view.attributesByName ? `${point.number} *` : point.number);
      codes.set(code, table);
    }
  }
  for (const [code, { names, rows, numbers }] of codes) {
    tables.push({
      title: say('app.jobReportCode', code),
      columns: [{ label: t('app.propPointNumber') }, ...names.map((label) => ({ label }))],
      rows: rows.map((values, i) => [numbers[i], ...names.map((name) => values.get(name) ?? '')]),
    });
  }

  return { title: say('app.jobReportTitle', of.job), facts, tables: tables.map(filled), remarks: byName ? [`* ${t('app.fieldAttributesByName')}`] : [] };
}
