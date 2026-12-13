import { groundDistance, type Vec2 } from '@mintplayer/mercator-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { GroundDistances, meanHeight } from './ground-distance';
import { heightsAt } from './heights-at';

// The distance on the ground beside the drawn one (docs/mercator_surveying_PRD.md D28).

describe('heightsAt', () => {
  const point = (x: number, y: number, height: number | null, owner = '1F') => ({ owner, x, y, height });

  it('gives the height of the point at each place, on this layout only', () => {
    const points = [point(1, 1, 12.5), point(2, 2, null), point(3, 3, 99, '2A'), point(4, 4, 8)];
    expect(heightsAt(points, '1F', [[1, 1 + 1e-9], [2, 2], [3, 3], [5, 5]])).toEqual([12.5, null, null, null]);
  });

  it('answers the same place twice', () => {
    expect(heightsAt([point(1, 1, 7)], '1F', [[1, 1], [1, 1]])).toEqual([7, 7]);
  });
});

describe('GroundDistances', () => {
  const from: Vec2 = [150_000, 170_000];
  const to: Vec2 = [150_100, 170_000];
  let heights: (number | null)[];
  let asked: number;
  let crs: string;
  let owner: string | null;
  let unit: number;
  let ground: GroundDistances;

  beforeEach(() => {
    heights = [null, null];
    asked = 0;
    crs = 'EPSG:31370';
    owner = '1F';
    unit = 1;
    ground = new GroundDistances({
      crs: () => crs,
      owner: () => owner,
      metresPerUnit: () => unit,
      send: (request) => {
        asked++;
        queueMicrotask(() => ground.receive({ type: 'heightsFound', seq: request.seq, heights }));
      },
    });
  });

  it('takes the mean of the points at both ends, or the one that has a height', async () => {
    heights = [100, 200];
    expect(await ground.between(from, to)).toEqual({ metres: groundDistance(crs, from, to, 150), height: 150, known: true });
    heights = [null, 80];
    expect(await ground.between(from, to)).toMatchObject({ height: 80, known: true });
    expect(meanHeight([])).toBeNull();
  });

  it('says that no height is known, and takes sea level', async () => {
    expect(await ground.between(from, to)).toEqual({ metres: groundDistance(crs, from, to, 0), height: 0, known: false });
  });

  it('counts in metres whatever the drawing unit', async () => {
    unit = 0.001;
    heights = [100_000, 100_000];
    const inMillimetres = await ground.between([from[0] * 1000, from[1] * 1000], [to[0] * 1000, to[1] * 1000]);
    expect(inMillimetres!.height).toBeCloseTo(100, 9);
    expect(inMillimetres!.metres).toBeCloseTo(groundDistance(crs, from, to, 100)!, 6);
  });

  it('says nothing on paper, in another system or for no distance, and asks for no heights then', async () => {
    expect(await ground.between(from, from)).toBeNull();
    owner = null;
    expect(await ground.between(from, to)).toBeNull();
    owner = '1F';
    crs = 'EPSG:28992';
    expect(await ground.between(from, to)).toBeNull();
    expect(asked).toBe(0);
  });

  it('shows the last measured distance alone, and asks once for it', async () => {
    ground.show({ from, to });
    ground.show({ from: [...from], to: [...to] });
    const other: Vec2 = [150_000, 170_050];
    ground.show({ from, to: other });
    await new Promise((resolve) => setTimeout(resolve));
    expect(asked).toBe(2);
    expect(ground.shown()!.metres).toBeCloseTo(50, 1);
    ground.show(null);
    expect(ground.shown()).toBeNull();
  });
});
