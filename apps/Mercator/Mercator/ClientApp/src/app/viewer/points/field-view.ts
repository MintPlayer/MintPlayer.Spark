import { formatLength, type LengthUnit } from '@mintplayer/mercator-core';
import { photographKey, type FieldTime, type PointField } from '@mintplayer/mercator-formats';

// What the surveyor noted on a point, as Properties and the report show it (docs/mercator_field_notes_PRD.md D45 to D51): text, ready to
// show, from the field data of the point's source. A label is a translation key; an attribute's name is the code file's own.

/** A point's field data, the name of the file it was read from, and the URLs of the photographs the drawing keeps (D50), by `photographKey`. */
export interface PointFieldOf {
  readonly job: string;
  readonly point: PointField;
  readonly photographs?: ReadonlyMap<string, string>;
  /** The source it was read from: its report is made of it (D52). */
  readonly source?: string;
}

/** A photograph of the point: its name, and where the drawing keeps it; null when it wasn't given along with the job. */
export interface FieldPhotograph {
  readonly name: string;
  readonly url: string | null;
}

/** A line of the section: a translation key, and the value. */
export interface FieldLine {
  readonly label: string;
  readonly value: string;
}

/** An attribute's line: the code it belongs to, its own name, and its value. */
export interface FieldAttributeLine {
  readonly code: string;
  readonly name: string;
  readonly value: string;
}

export interface FieldView {
  readonly job: string;
  /** The source it was read from, whose report can be made (D52); null when it isn't known. */
  readonly source: string | null;
  /** When it was measured, in the controller's local time with its zone (D46). */
  readonly measured: string | null;
  readonly attributes: readonly FieldAttributeLine[];
  /** The attributes are another point's with this one's name (D45). */
  readonly attributesByName: boolean;
  readonly notes: readonly string[];
  /** PDOP, HDOP, VDOP, RMS, satellites and the observation (D48); empty for a point the total station measured. */
  readonly gps: readonly FieldLine[];
  /** How far the point was off when it was set out (D49); empty for one that wasn't. */
  readonly setOut: readonly FieldLine[];
  readonly photographs: readonly FieldPhotograph[];
}

/** What a value that wasn't given shows. */
export const NO_VALUE = '—';

const two = (value: number): string => String(value).padStart(2, '0');

/** A field time as the controller showed it: its local date and time, and its zone (D46). `2026-03-14 10:32:05 UTC+01:00`; without the zone for a column. */
export function fieldTimeText({ local, zone }: FieldTime, withZone = true): string {
  const at = new Date(Date.UTC(1980, 0, 1) + Math.floor(local) * 1000);
  const date = `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
  const time = `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())}`;
  return withZone ? `${date} ${time} ${fieldZoneText(zone)}` : `${date} ${time}`;
}

/** A field time's zone as the controller showed it: `UTC+01:00` for Belgium in winter, whose zone is -60 (D46). */
export function fieldZoneText(zone: number): string {
  // UTC is the local time plus the zone: the offset shown is the other way round.
  const offset = -zone;
  const minutes = Math.abs(offset);
  return `UTC${offset < 0 ? '-' : '+'}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** The point's field data as text, lengths in `unit`. */
export function fieldView({ job, point, photographs, source }: PointFieldOf, unit: LengthUnit): FieldView {
  const length = (metres: number | null): string => (metres === null ? NO_VALUE : formatLength(metres, unit, { suffix: true }));
  const dop = (value: number | null): string => (value === null ? NO_VALUE : value.toFixed(1));
  const lines = (entries: readonly (readonly [string, string | null])[]): FieldLine[] =>
    entries.flatMap(([label, value]) => (value === null ? [] : [{ label, value }]));
  const { gps, setOut } = point;
  return {
    job,
    source: source ?? null,
    measured: point.measured === null ? null : fieldTimeText(point.measured),
    // A photograph's file is among the photographs: its attribute says only that there is one.
    attributes: point.attributes
      .filter(({ kind }) => kind !== 'photo')
      .map(({ code, name, value }) => ({ code, name, value: value === null || value === '' ? NO_VALUE : String(value) })),
    attributesByName: point.attributesByName,
    notes: point.notes,
    gps:
      gps === null
        ? []
        : lines([
            ['app.fieldPdop', dop(gps.pdop)],
            ['app.fieldHdop', dop(gps.hdop)],
            ['app.fieldVdop', dop(gps.vdop)],
            ['app.fieldRms', length(gps.rms)],
            ['app.fieldSatellites', gps.satellites === null ? NO_VALUE : String(gps.satellites)],
            ['app.fieldObserved', gps.observed === null ? NO_VALUE : `${Math.round(gps.observed)} s`],
          ]),
    setOut:
      setOut === null
        ? []
        : lines([
            ['app.fieldNorth', length(setOut.north)],
            ['app.fieldEast', length(setOut.east)],
            ['app.fieldHeight', length(setOut.height)],
            ['app.fieldLine', setOut.line?.name ?? null],
            ['app.fieldStation', setOut.line === null ? null : length(setOut.line.station)],
            ['app.fieldSideways', setOut.line === null ? null : length(setOut.line.sideways)],
            ['app.fieldLineHeight', setOut.line === null ? null : length(setOut.line.height)],
          ]),
    photographs: point.photographs.map((name) => ({ name, url: photographs?.get(photographKey(name)) ?? null })),
  };
}
