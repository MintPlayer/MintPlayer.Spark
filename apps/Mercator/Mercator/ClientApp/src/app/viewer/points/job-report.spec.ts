import { formatDrawingLength, formatLength, lengthScaleOf } from '@mintplayer/mercator-core';
import { JOB_RECORD, type JobField, type PointField, type StationPlace } from '@mintplayer/mercator-formats';
import { describe, expect, it } from 'vitest';
import { jobReport, type JobReportOf } from './job-report';
import type { PointRow } from './point-rows';

// docs/mercator_field_notes_PRD.md D52: the report of a job, from its kept source and the drawing. Made-up values only.

const SOURCE = 'e'.repeat(32);
const scale = lengthScaleOf('m', 3);
const t = (key: string): string => key;
const say = (key: string, ...values: (string | number)[]): string => [key, ...values].join(' ');
const metres = (value: number, suffix = false): string => formatLength(value, 'm', { decimals: 3, suffix });

const field = (record: number, more: Partial<PointField> = {}): PointField => ({
  record,
  attributes: [],
  attributesByName: false,
  notes: [],
  measured: null,
  gps: null,
  setOut: null,
  photographs: [],
  ...more,
});
const row = (number: string, record: number | null, more: Partial<PointRow> = {}): PointRow => ({
  handle: number,
  cell: 0,
  owner: 'A',
  x: 150000.5,
  y: 170000.25,
  number,
  code: 'tree',
  height: 12.5,
  layer: '0',
  ...(record === null ? {} : { source: { source: SOURCE, record } }),
  ...more,
});

const jobField: JobField = {
  points: new Map([
    [
      10,
      field(10, {
        attributes: [
          { code: 'tree', name: 'Kind', kind: 'list', value: 'Oak', item: 0 },
          { code: 'tree', name: 'Girth', kind: 'number', value: 1.25 },
        ],
        notes: ['cracked', 'kerb'],
        measured: { local: 1_400_000_000, zone: -60 },
        gps: { pdop: 1.84, gdop: 2.1, hdop: 0.96, vdop: 1.5, rms: 0.012, satellites: 17, observed: 5.2 },
        photographs: ['IMG_0001.jpg'],
      }),
    ],
    [20, field(20, { attributes: [{ code: 'tree', name: 'Kind', kind: 'list', value: 'Beech', item: 1 }], attributesByName: true, setOut: { north: 0.01, east: -0.02, height: 0.003, line: null } })],
  ]),
  notes: new Map([
    [JOB_RECORD, ['rain after noon']],
    [5, ['set up twice']],
  ]),
  unreadAttributes: 0,
};

const of = (more: Partial<JobReportOf> = {}): JobReportOf => ({
  job: 'Street.job',
  drawing: 'Made up',
  crs: 'EPSG:31370',
  made: '2026-12-22 10:00',
  field: jobField,
  points: [row('1', 10), row('2', 20), row('3', null, { code: 'kerb', height: null })],
  survey: {
    stationPlaces: [{ record: 5, name: 'S1', kind: 'nail', instrumentHeight: 1.512, miss: 0.004 } as StationPlace],
    prisms: [],
  },
  corrections: [{ kind: 'instrumentHeight', station: 5, height: 1.6 }],
  ...more,
});

describe('the report of a job', () => {
  it('heads with the job, its system and its own notes (D47)', () => {
    const report = jobReport(of(), { t, say, scale, angle: 'deg' });
    expect(report.title).toBe('app.jobReportTitle Street.job');
    expect(report.facts).toEqual([
      ['app.fieldJob', 'Street.job'],
      ['app.jobReportDrawing', 'Made up'],
      ['app.jobReportSystem', 'EPSG:31370'],
      ['app.jobReportPoints', '3'],
      ['app.jobReportZone', 'UTC+01:00'],
      ['app.jobReportMade', '2026-12-22 10:00'],
      ['app.fieldNotes', 'rain after noon'],
    ]);
  });

  it('has the stations with their notes, the corrections that are on, and every point of the job as the drawing has it', () => {
    const { tables } = jobReport(of(), { t, say, scale, angle: 'deg' });
    expect(tables.map(({ title }) => title)).toEqual(['app.jobCorrectionsStations', 'app.jobReportCorrections', 'app.jobReportPoints', 'app.fieldGps', 'app.fieldSetOut', 'app.jobReportCode tree']);
    expect(tables[0].rows).toEqual([['S1', 'app.jobCorrectionsKindNail', metres(1.512, true), metres(0.004, true), 'set up twice']]);
    // As the corrections window words it.
    expect(tables[1].rows).toEqual([['app.jobCorrectionsEntryInstrumentHeight S1', metres(1.6)]]);
    const [first, , third] = tables[2].rows;
    expect(first).toEqual(['1', 'tree', formatDrawingLength(150000.5, scale), formatDrawingLength(170000.25, scale), formatDrawingLength(12.5, scale), expect.any(String), 'cracked · kerb', '1']);
    // A point the job didn't give: in the table all the same, without field data.
    expect(third).toEqual(['3', 'kerb', formatDrawingLength(150000.5, scale), formatDrawingLength(170000.25, scale), '', '', '', '']);
  });

  it('gives GPS, setting out and the attributes a table each, a column per value, and marks attributes taken by name (D45)', () => {
    const { tables, remarks } = jobReport(of(), { t, say, scale, angle: 'deg' });
    const gps = tables.find(({ title }) => title === 'app.fieldGps')!;
    expect(gps.columns.map(({ label }) => label)).toEqual(['app.propPointNumber', 'app.fieldPdop', 'app.fieldHdop', 'app.fieldVdop', 'app.fieldRms', 'app.fieldSatellites', 'app.fieldObserved']);
    expect(gps.rows).toEqual([['1', '1.8', '1.0', '1.5', expect.any(String), '17', '5 s']]);
    expect(tables.find(({ title }) => title === 'app.fieldSetOut')!.rows.map(([number]) => number)).toEqual(['2']);
    const tree = tables.find(({ title }) => title === 'app.jobReportCode tree')!;
    expect(tree.columns.map(({ label }) => label)).toEqual(['app.propPointNumber', 'Kind', 'Girth']);
    expect(tree.rows).toEqual([
      ['1', 'Oak', '1.25'],
      ['2 *', 'Beech', ''],
    ]);
    expect(remarks).toEqual(['* app.fieldAttributesByName']);
  });

  it('leaves out a column that no row fills: no photographs, no notes of a station', () => {
    const bare: JobField = { points: new Map([[20, field(20, { measured: { local: 1_400_000_000, zone: -60 } })]]), notes: new Map(), unreadAttributes: 0 };
    const { tables } = jobReport(of({ field: bare, points: [row('2', 20)] }), { t, say, scale, angle: 'deg' });
    const labels = (title: string): string[] => tables.find((table) => table.title === title)!.columns.map(({ label }) => label);
    expect(labels('app.jobCorrectionsStations')).toEqual(['app.jobCorrectionsStation', 'app.jobCorrectionsKind', 'app.jobCorrectionsInstrumentHeight', 'app.jobReportMiss']);
    expect(labels('app.jobReportPoints')).toEqual(['app.propPointNumber', 'app.pointsCode', 'app.pointsX', 'app.pointsY', 'app.propPointHeight', 'app.pointsMeasured']);
    expect(tables.find((table) => table.title === 'app.jobReportPoints')!.rows[0]).toHaveLength(6);
  });

  it('leaves out what a JobXML doesn’t have: its stations, and corrections', () => {
    const { tables } = jobReport(of({ survey: null, corrections: [] }), { t, say, scale, angle: 'deg' });
    expect(tables.map(({ title }) => title)).not.toContain('app.jobCorrectionsStations');
    expect(tables.map(({ title }) => title)).not.toContain('app.jobReportCorrections');
  });
});
