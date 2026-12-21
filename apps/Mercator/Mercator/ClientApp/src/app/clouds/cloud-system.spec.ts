import type { CloudCrs, CloudPart, FoundFile } from '@mintplayer/mercator-cloud';
import { describe, expect, it } from 'vitest';
import { systemOf } from './cloud-system';

// Where the coordinates of a cloud belong (docs/mercator_point_clouds_PRD.md D9).

const part = (more: Partial<CloudPart> = {}): CloudPart => ({
  kind: 'las',
  name: null,
  points: 10,
  scale: [0.001, 0.001, 0.001],
  offset: [152_000, 168_000, 0],
  box: { min: [0, 0, 0], max: [10_000, 10_000, 1000] },
  has: { brightness: true, kind: true, colors: false },
  crs: null,
  pieces: 1,
  how: null,
  ...more,
});
const files = (...parts: CloudPart[]): FoundFile[] => parts.map((one, i) => ({ name: `${i}.las`, file: { size: 1, read: async () => new Uint8Array() }, parts: [one] }));
const crs = (more: Partial<CloudCrs>): CloudCrs => ({ epsg: null, verticalEpsg: null, wkt: null, unit: null, ...more });
/** As Trimble Business Center writes Lambert 2008: without its code. */
const WKT = 'PROJCS["Lambert",GEOGCS["x",UNIT["Degree",0.0174]],PROJECTION["Lambert_Conformal_Conic_2SP"],PARAMETER["false_easting",649328],PARAMETER["false_northing",665262],UNIT["Meter",1]]';

describe('systemOf', () => {
  it('takes what the file says, by its code or by where the middle of the projection is', () => {
    expect(systemOf({ files: files(part({ crs: crs({ epsg: 31370 }) })), notes: [] })).toEqual({ crs: 'EPSG:31370', unit: 1, from: 'file' });
    expect(systemOf({ files: files(part({ crs: crs({ wkt: WKT }) })), notes: [] })).toEqual({ crs: 'EPSG:3812', unit: 1, from: 'file' });
    // One that Mercator doesn't know is still what the file says.
    expect(systemOf({ files: files(part({ crs: crs({ epsg: 28992 }) })), notes: [] })).toEqual({ crs: 'EPSG:28992', unit: 1, from: 'file' });
  });

  it('takes what the note beside it says when the file says nothing', () => {
    expect(systemOf({ files: files(part()), notes: [{ unit: 1, wkt: WKT }] })).toEqual({ crs: 'EPSG:3812', unit: 1, from: 'note' });
  });

  it('else sees where the points lie, in metres', () => {
    expect(systemOf({ files: files(part()), notes: [{ unit: 1, wkt: null }] })).toEqual({ crs: 'EPSG:31370', unit: 1, from: 'place' });
    // A list has no box, but it is counted from one of its points.
    expect(systemOf({ files: files(part({ kind: 'text', box: null, offset: [652_000, 668_000, 0] })), notes: [] }).crs).toBe('EPSG:3812');
    const inMillimetres = part({ offset: [152_000_000, 168_000_000, 0], scale: [1, 1, 1] });
    expect(systemOf({ files: files(inMillimetres), notes: [{ unit: 0.001, wkt: null }] })).toEqual({ crs: 'EPSG:31370', unit: 0.001, from: 'place' });
    expect(systemOf({ files: files(part({ offset: [0, 0, 0] })), notes: [] })).toEqual({ crs: null, unit: 1, from: null });
  });

  it('takes the unit from the files, also when they name no system', () => {
    const feet = systemOf({ files: files(part({ crs: crs({ unit: 0.3048 }), offset: [0, 0, 0] })), notes: [{ unit: 1, wkt: null }] });
    expect(feet).toEqual({ crs: null, unit: 0.3048, from: null });
    // The text is about the system itself, so it goes before the number beside it.
    expect(systemOf({ files: files(part({ crs: crs({ wkt: WKT, unit: 0.3048 }) })), notes: [] })).toEqual({ crs: 'EPSG:3812', unit: 1, from: 'file' });
  });

  it('believes nobody when the files say different things', () => {
    const two = files(part({ crs: crs({ epsg: 31370 }), offset: [0, 0, 0] }), part({ crs: crs({ epsg: 3812 }), offset: [0, 0, 0] }));
    expect(systemOf({ files: two, notes: [] })).toEqual({ crs: null, unit: 1, from: null });
  });
});
