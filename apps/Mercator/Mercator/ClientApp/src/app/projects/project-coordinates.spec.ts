import { signal } from '@angular/core';
import { transformPoint } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import type { WorkerSpace } from '../viewer/space/worker-space';
import { boxOf, hasCoordinates, leftOf, originFrom, originIn, placeByCoordinates } from './project-coordinates';

// Drawings at their own coordinates in a project's 3D (docs/mercator_3d_views_PRD.md D27).

type Cell = readonly [x: number, y: number, height: number | null];
const drawing = (cells: readonly Cell[], { crs = 'EPSG:31370', unit = 1000 } = {}) => {
  const read: number[] = [];
  const space = {
    cells: cells.map(([x, y], id) => ({ id, box: [x - 5, y - 5, x + 5, y + 5] })),
    read: async (ids: readonly number[]) => {
      read.push(...ids);
      return ids.map((id) => ({ heights: cells[id][2] === null ? new Float32Array() : Float32Array.of(cells[id][2]) }));
    },
  } as unknown as WorkerSpace;
  return { space, crs, unit, layers: [], jobs: signal([]), read };
};
const STREET: readonly Cell[] = [[152_000, 168_000, 41.2], [152_100, 168_000, 40.7], [152_200, 168_050, 44]];

describe('a drawing with coordinates', () => {
  it('has them where its system is used, whatever it says of itself, and whatever strays there are', () => {
    expect(hasCoordinates(drawing(STREET))).toBe(true);
    expect(hasCoordinates(drawing([...STREET, [0, 0, null]]))).toBe(true);
    // An enclosure of 10 cm says Lambert 72 too, and so does one drawn in millimetres at 152000.
    expect(hasCoordinates(drawing([[50, 30, 0]], { unit: 1 }))).toBe(false);
    expect(hasCoordinates(drawing(STREET, { unit: 1 }))).toBe(false);
    expect([hasCoordinates(drawing(STREET, { crs: 'EPSG:3812' })), hasCoordinates(drawing(STREET, { crs: 'EPSG:28992' })), hasCoordinates(drawing([]))]).toEqual([false, false, false]);
  });

  it('gives the project its point at 0: its middle and the ground there, in whole metres', async () => {
    const street = drawing([...STREET, [0, 0, 0.5]]);
    expect(await originFrom(street)).toEqual({ crs: 'EPSG:31370', x: 152_100, y: 168_000, z: 41 });
    // Nothing has a height: a few cells are tried, not all of a large drawing.
    const flat = drawing(Array.from({ length: 40 }, (_, i) => [152_000 + i, 168_000, null]));
    expect((await originFrom(flat)).z).toBe(0);
    expect(flat.read.length).toBe(12);
  });

  it('stands at them from that point, with its heights larger from the height at 0', () => {
    const place = placeByCoordinates({ crs: 'EPSG:31370', x: 152_100, y: 168_000, z: 40 }, 1000, 5);
    expect(transformPoint(place, [152_101, 167_998, 42])).toEqual([1000, -2000, 10_000]);
    // One in millimetres comes out at the same place.
    const inMm = placeByCoordinates({ crs: 'EPSG:31370', x: 152_100, y: 168_000, z: 40 }, 1, 5);
    expect(transformPoint(inMm, [152_101_000, 167_998_000, 42_000])).toEqual([1000, -2000, 10_000]);
  });

  it('has a box in millimetres', () => {
    expect(boxOf(drawing(STREET))).toEqual([151_995_000, 167_995_000, 152_205_000, 168_055_000]);
    expect(boxOf(drawing([]))).toBeNull();
    // How far it goes to the left of the point at 0, without the stray.
    expect(leftOf(drawing([...STREET, [0, 0, null]]), { crs: 'EPSG:31370', x: 152_100, y: 168_000, z: 40 })).toBe(-105_000);
  });
});

it('keeps the same point of the ground when a project is shown in another system', () => {
  const { crs, x, y, z } = originIn('EPSG:3812', { crs: 'EPSG:31370', x: 152_100, y: 168_000, z: 40 });
  // Lambert 2008 was laid 500 km east and north of Lambert 72, a few metres apart.
  expect([crs, z, Math.round((x - 652_100) / 100), Math.round((y - 668_000) / 100)]).toEqual(['EPSG:3812', 40, 0, 0]);
});
