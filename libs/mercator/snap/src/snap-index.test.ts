import { syntheticSurvey, type Entity } from '@mintplayer/mercator-core';
import { benchSnap } from './bench';
import { SnapIndex, type SnapKind } from './snap-index';

const X = 150_000;
const Y = 170_000;
const only = (...kinds: SnapKind[]) => ({ kinds: new Set(kinds) });

function drawing(): SnapIndex {
  const entities: [string, Entity][] = [
    // Two lines crossing at (X+5, Y), away from both their midpoints (X+6, Y) and (X+5, Y-1).
    ['0000000000000001', { type: 'line', layer: '0', a: [X, Y], b: [X + 12, Y] }],
    ['0000000000000002', { type: 'line', layer: '0', a: [X + 5, Y - 5], b: [X + 5, Y + 3] }],
    ['0000000000000003', { type: 'circle', layer: '0', center: [X + 20, Y], radius: 2 }],
    ['0000000000000004', { type: 'arc', layer: '0', center: [X + 30, Y], radius: 3, start: 0, end: Math.PI / 2 }],
    ['0000000000000005', { type: 'point', layer: 'PUNTEN', at: [X + 40, Y, 12.3], number: '101' }],
    [
      '0000000000000006',
      { type: 'polyline', layer: '0', vertices: Array.from({ length: 100 }, (_, i) => [X + i, Y + 50 + (i % 2), 0] as const) },
    ],
  ];
  return new SnapIndex(entities);
}

describe('object snaps', () => {
  const index = drawing();

  it('snaps to ends, middles and intersections of lines at Lambert magnitudes', () => {
    expect(index.snap([X + 0.03, Y + 0.02], 0.1)).toMatchObject({ kind: 'endpoint', point: [X, Y], ids: ['0000000000000001'] });
    expect(index.snap([X + 6.03, Y + 0.02], 0.1)).toMatchObject({ kind: 'midpoint', point: [X + 6, Y] });
    expect(index.snap([X + 5.04, Y + 0.03], 0.1)).toMatchObject({ kind: 'intersection', point: [X + 5, Y] });
    expect(index.snap([X + 5.04, Y + 0.03], 0.1, only('midpoint', 'endpoint'))).toBeNull();
  });

  it('snaps to centres from the curve and to quadrants on the arc only', () => {
    expect(index.snap([X + 22.05, Y + 0.3], 0.1, only('center'))).toMatchObject({ kind: 'center', point: [X + 20, Y] });
    const quadrant = index.snap([X + 30.02, Y + 3.01], 0.1, only('quadrant'))!;
    expect(quadrant.point[0]).toBeCloseTo(X + 30, 9);
    expect(quadrant.point[1]).toBeCloseTo(Y + 3, 9);
    // (X+27, Y) is the 180° quadrant, which the quarter arc doesn't reach.
    expect(index.snap([X + 27.01, Y], 0.1, only('quadrant'))).toBeNull();
  });

  it('snaps perpendicular and tangent from the previous point', () => {
    const perpendicular = index.snap([X + 7.02, Y + 0.05], 0.1, { kinds: new Set(['perpendicular']), from: [X + 7, Y + 3] })!;
    expect(perpendicular.point[0]).toBeCloseTo(X + 7, 9);
    expect(perpendicular.point[1]).toBeCloseTo(Y, 9);
    // From (X+20, Y+4) the tangents touch the circle of radius 2 at 30° above the horizontal.
    const tangent = index.snap([X + 21.75, Y + 1.05], 0.1, { kinds: new Set(['tangent']), from: [X + 20, Y + 4] })!;
    expect(tangent.point[0]).toBeCloseTo(X + 20 + Math.sqrt(3), 9);
    expect(tangent.point[1]).toBeCloseTo(Y + 1, 9);
  });

  it('snaps to survey points and falls back to the nearest point on a curve', () => {
    expect(index.snap([X + 40.05, Y], 0.1)).toMatchObject({ kind: 'node', point: [X + 40, Y] });
    const nearest = index.snap([X + 22.05, Y], 0.1, only('nearest'))!;
    expect(nearest.point[0]).toBeCloseTo(X + 22, 9);
  });

  it('finds the vertices of a long polyline through its runs', () => {
    expect(index.snap([X + 77.02, Y + 51.01], 0.1, only('endpoint'))?.point).toEqual([X + 77, Y + 51]);
  });

  it('picks the closest entity within the tolerance', () => {
    expect(index.pick([X + 5.05, Y + 3], 0.1)).toBe('0000000000000002');
    expect(index.pick([X + 18.05, Y], 0.1)).toBe('0000000000000003');
    expect(index.pick([X + 100, Y + 100], 0.1)).toBeNull();
  });
});

describe('edits', () => {
  it('moves, adds and deletes through the overlay, and compacts to the same answers', () => {
    const index = drawing();
    index.upsert('0000000000000001', { type: 'line', layer: '0', a: [X, Y + 1], b: [X + 10, Y + 1] });
    index.upsert('00000000000000aa', { type: 'point', layer: '0', at: [X + 60, Y] });
    index.delete('0000000000000005');
    const check = () => {
      expect(index.snap([X + 0.03, Y + 0.02], 0.1, only('endpoint'))).toBeNull();
      expect(index.snap([X + 0.03, Y + 1.02], 0.1, only('endpoint'))?.ids).toEqual(['0000000000000001']);
      expect(index.snap([X + 60.01, Y], 0.1)?.ids).toEqual(['00000000000000aa']);
      expect(index.snap([X + 40.01, Y], 0.1)).toBeNull();
    };
    check();
    expect(index.overlaySize).toBeGreaterThan(0);
    index.compact();
    expect(index.overlaySize).toBe(0);
    check();
  });
});

describe('S2 benchmark', () => {
  it('runs on a small drawing', () => {
    const result = benchSnap(syntheticSurvey(5_000), 500);
    expect(result.hits).toBeGreaterThan(result.queries * 0.9);
  });

  // MERCATOR_BENCH=1 runs S2 at 1M entities and prints the numbers for PRD §5.1.
  it.runIf(process.env['MERCATOR_BENCH'] === '1')('measures a 1M-entity drawing', () => {
    for (const count of [100_000, 1_000_000]) {
      const result = benchSnap(syntheticSurvey(count));
      console.log(`S2 ${count}: ${JSON.stringify(result)}`);
    }
  }, 600_000);
});
