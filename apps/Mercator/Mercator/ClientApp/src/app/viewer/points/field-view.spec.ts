import { formatLength } from '@mintplayer/mercator-core';
import type { PointField } from '@mintplayer/mercator-formats';
import { describe, expect, it } from 'vitest';
import { fieldTimeText, fieldView, NO_VALUE } from './field-view';

// docs/mercator_field_notes_PRD.md D45 to D51: what Properties shows of a point's field data. Made-up values only.

const since1980 = (utc: number): number => (utc - Date.UTC(1980, 0, 1)) / 1000;

const point = (more: Partial<PointField> = {}): PointField => ({
  record: 120,
  attributes: [],
  attributesByName: false,
  notes: [],
  measured: null,
  gps: null,
  setOut: null,
  photographs: [],
  ...more,
});

describe('a field time', () => {
  it('is the controller’s local time with its zone, which is UTC less the local time (D46)', () => {
    const local = since1980(Date.UTC(2026, 2, 14, 10, 32, 5));
    expect(fieldTimeText({ local, zone: -60 })).toBe('2026-03-14 10:32:05 UTC+01:00');
    expect(fieldTimeText({ local: local + 0.75, zone: 0 })).toBe('2026-03-14 10:32:05 UTC+00:00');
    expect(fieldTimeText({ local, zone: 300 })).toBe('2026-03-14 10:32:05 UTC-05:00');
    expect(fieldTimeText({ local, zone: -330 })).toBe('2026-03-14 10:32:05 UTC+05:30');
  });
});

describe('the field data of a point', () => {
  it('shows its attributes, a photograph’s only among the photographs, and one not filled in as a dash (D45)', () => {
    const shown = fieldView(
      {
        job: 'Street.job',
        point: point({
          attributes: [
            { code: 'TREE', name: 'Kind', kind: 'list', value: 'Oak', item: 2 },
            { code: 'TREE', name: 'Girth', kind: 'number', value: 1.25 },
            { code: 'TREE', name: 'Remark', kind: 'text', value: null },
            { code: 'TREE', name: 'Picture', kind: 'photo', value: null },
          ],
          attributesByName: true,
          notes: ['Behind the fence'],
          photographs: ['IMG_0001.jpg', 'IMG_0002.jpg'],
          measured: { local: since1980(Date.UTC(2026, 2, 14, 10, 32, 5)), zone: -60 },
        }),
        photographs: new Map([['img_0001.jpg', '/api/files/1']]),
      },
      'm',
    );
    expect(shown.job).toBe('Street.job');
    expect(shown.measured).toBe('2026-03-14 10:32:05 UTC+01:00');
    expect(shown.attributes).toEqual([
      { code: 'TREE', name: 'Kind', value: 'Oak' },
      { code: 'TREE', name: 'Girth', value: '1.25' },
      { code: 'TREE', name: 'Remark', value: NO_VALUE },
    ]);
    expect(shown.attributesByName).toBe(true);
    expect(shown.notes).toEqual(['Behind the fence']);
    // One was given along with the job and is kept (D50); the other is only named.
    expect(shown.photographs).toEqual([
      { name: 'IMG_0001.jpg', url: '/api/files/1' },
      { name: 'IMG_0002.jpg', url: null },
    ]);
    expect([shown.gps, shown.setOut]).toEqual([[], []]);
  });

  it('gives GPS quality as the receiver gave it, a figure it didn’t give as a dash (D48)', () => {
    const shown = fieldView({ job: 'a.job', point: point({ gps: { pdop: 1.84, gdop: 2.1, hdop: 0.96, vdop: null, rms: 0.0123, satellites: 17, observed: 5.2 } }) }, 'm');
    expect(shown.gps).toEqual([
      { label: 'app.fieldPdop', value: '1.8' },
      { label: 'app.fieldHdop', value: '1.0' },
      { label: 'app.fieldVdop', value: NO_VALUE },
      { label: 'app.fieldRms', value: formatLength(0.0123, 'm', { suffix: true }) },
      { label: 'app.fieldSatellites', value: '17' },
      { label: 'app.fieldObserved', value: '5 s' },
    ]);
  });

  it('gives the set-out differences in the user’s unit, the line’s only when it was set out on one (D49)', () => {
    const off = { north: 0.004, east: -0.012, height: null };
    expect(fieldView({ job: 'a.job', point: point({ setOut: { ...off, line: null } }) }, 'cm').setOut).toEqual([
      { label: 'app.fieldNorth', value: formatLength(0.004, 'cm', { suffix: true }) },
      { label: 'app.fieldEast', value: formatLength(-0.012, 'cm', { suffix: true }) },
      { label: 'app.fieldHeight', value: NO_VALUE },
    ]);
    const line = { name: 'Kerb', station: 12.5, length: 40, sideways: 0.003, height: -0.002 };
    expect(fieldView({ job: 'a.job', point: point({ setOut: { ...off, line } }) }, 'm').setOut.map(({ label }) => label)).toEqual([
      'app.fieldNorth',
      'app.fieldEast',
      'app.fieldHeight',
      'app.fieldLine',
      'app.fieldStation',
      'app.fieldSideways',
      'app.fieldLineHeight',
    ]);
  });
});
