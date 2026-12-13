import { METRIC_SCALE, WORLD_UCS, type LengthScale, type Ucs } from '@mintplayer/mercator-core';
import type { FilePoint } from '@mintplayer/mercator-formats';
import { describe, expect, it } from 'vitest';
import { isDrawingFile, placementFor, placementNote, placementsIn, placePoints, strayed, systemOf } from './points-file';

// What an import of survey points asks of a file (docs/mercator_surveying_PRD.md D8 to D10).

const L72 = 'EPSG:31370';
const L2008 = 'EPSG:3812';
const METRES = METRIC_SCALE;
const MILLIMETRES: LengthScale = { unit: 'mm', metresPerDrawingUnit: 0.001 };
const point = (x: number, y: number, more: Partial<FilePoint> = {}): FilePoint => ({ line: 1, number: '1', x, y, z: null, code: '', quality: null, ...more });
const facade: Ucs = { name: 'Facade', origin: [100, 200], angle: 0 };

describe('isDrawingFile', () => {
  it('goes by the name, or by the first bytes of a file without one that says it', () => {
    expect(isDrawingFile('Plan.DWG', '')).toBe(true);
    expect(isDrawingFile('plan', 'AC1032\0\0')).toBe(true);
    expect(isDrawingFile('plan', '  0\r\nSECTION\r\n  2\r\nHEADER')).toBe(true);
    expect(isDrawingFile('points.csv', '1,2,3')).toBe(false);
    expect(isDrawingFile('points', '1001\t150000.1\t170000.2')).toBe(false);
  });
});

describe('the system of a file', () => {
  it('is the one the job names, else the one its points lie in', () => {
    const job = { points: [], references: [], without: [], projection: { falseEasting: 150_000, falseNorthing: 5_400_088 } };
    expect(systemOf([point(1, 1)], job)).toBe(L72);
    expect(systemOf([point(1, 1)], { ...job, projection: null })).toBeNull();
    expect(systemOf([point(650_000, 670_000)], null)).toBe(L2008);
  });
});

describe('where the points go', () => {
  it('offers the active system when it is not the World, and the other Lambert', () => {
    expect(placementsIn(L72, WORLD_UCS)).toEqual(['drawing', L2008]);
    expect(placementsIn(L72, facade)).toEqual(['drawing', 'ucs', L2008]);
    expect(placementsIn('', WORLD_UCS)).toEqual(['drawing']);
  });

  it('starts from what the points are: the drawing\'s, to be converted, or of the active system', () => {
    expect(placementFor(L72, L72, facade)).toBe('drawing');
    expect(placementFor(L2008, L72, WORLD_UCS)).toBe(L2008);
    expect(placementFor(null, L72, facade)).toBe('ucs');
    expect(placementFor(null, L72, WORLD_UCS)).toBe('drawing');
    // Nothing can be converted to a system we don't know.
    expect(placementFor(L2008, '', WORLD_UCS)).toBe('drawing');
  });

  it('warns of points of another system that are left as they are', () => {
    expect(placementNote('drawing', L72, L72)).toBeNull();
    expect(placementNote('drawing', L2008, L72)).toBe('otherSystem');
    expect(placementNote('drawing', null, L72)).toBe('noSystem');
    expect(placementNote(L2008, L2008, L72)).toBe('converted');
    expect(placementNote('ucs', null, L72)).toBeNull();
    expect(placementNote('drawing', null, '')).toBeNull();
  });

  it('brings metres to the drawing\'s unit, the height too, and the quality stays in metres', () => {
    const quality = { fixed: true, horizontal: 0.01, vertical: 0.02 };
    const { points } = placePoints([point(1.5, 2, { z: 3, code: 'gb', quality })], 'drawing', '', WORLD_UCS, MILLIMETRES);
    expect(points).toEqual([{ number: '1', code: 'gb', height: 3000, x: 1500, y: 2000, quality }]);
  });

  it('puts local coordinates in the active system', () => {
    expect(placePoints([point(1, 2)], 'ucs', '', facade, METRES).points[0]).toMatchObject({ x: 101, y: 202, height: null });
  });

  it('converts each point by itself, and says which had no grid', () => {
    const { points, approximate } = placePoints([point(649_328, 665_262), point(700_000, 600_000)], L2008, L72, WORLD_UCS, METRES);
    // The middle meridian of Lambert 2008 lies 672 m west of Lambert 72's.
    expect(points[0].x).toBeCloseTo(149_328, -1);
    expect(points[0].y).toBeCloseTo(165_262, -2);
    // The grid isn't loaded here: the host refuses to come this far without it.
    expect(approximate).toBe(2);
  });
});

describe('strayed', () => {
  const drawn = [150_000, 170_000, 150_500, 170_500] as const;

  it('is silent near what is drawn, in an empty drawing, and without points', () => {
    expect(strayed([point(151_000, 171_000)], drawn, METRES)).toBeNull();
    expect(strayed([point(1, 1)], null, METRES)).toBeNull();
    expect(strayed([], drawn, METRES)).toBeNull();
  });

  it('says how far, and whether X and Y are the other way round', () => {
    expect(strayed([point(170_100, 150_100)], drawn, METRES)?.exchanged).toBe(true);
    const far = strayed([point(50_000, 170_200)], drawn, METRES);
    expect(far).toEqual({ metres: 100_000, exchanged: false });
  });
});
