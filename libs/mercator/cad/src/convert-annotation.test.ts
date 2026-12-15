import { describe, expect, it } from 'vitest';
import { convertEntity, Leader, MultiLeader, MultiLeaderLeaderLine, MultiLeaderLeaderRoot, XYZ, type PointFunction } from './index';

// A coordinate conversion of a LEADER and a MULTILEADER (annotation PRD D28, D29): every point goes to its image, every direction
// and every angle turns by the map's rotation where the shape stands, and a size (a text's height, an arrow's) stays: a conversion
// is a change of grid, and its scale factor is parts per million.

const angle = Math.atan2(0.6, 0.8);
// A similarity: scale 2 would show a size that scaled, so the map is a pure turn and a shift (scale 1).
const map: PointFunction = (p) => [0.8 * p[0] - 0.6 * p[1] + 100, 0.6 * p[0] + 0.8 * p[1] - 50];
const image = (x: number, y: number): readonly [number, number] => map([x, y]);
const near = (point: XYZ, expected: readonly [number, number]): void => {
  expect(point.x).toBeCloseTo(expected[0], 9);
  expect(point.y).toBeCloseTo(expected[1], 9);
};

describe('a LEADER through a conversion', () => {
  it('moves its vertices and turns its directions, and keeps the text height', () => {
    const leader = new Leader();
    leader.vertices = [new XYZ(1, 1, 0), new XYZ(5, 3, 0)];
    leader.horizontalDirection = new XYZ(1, 0, 0);
    leader.annotationOffset = new XYZ(2, 0, 0);
    leader.textHeight = 2.5;
    convertEntity(leader, map);
    near(leader.vertices[0], image(1, 1));
    near(leader.vertices[1], image(5, 3));
    expect(leader.horizontalDirection.x).toBeCloseTo(0.8, 9);
    expect(leader.horizontalDirection.y).toBeCloseTo(0.6, 9);
    expect(leader.annotationOffset.x).toBeCloseTo(1.6, 9);
    expect(leader.textHeight).toBe(2.5);
  });
});

describe('a MULTILEADER through a conversion', () => {
  const made = (): MultiLeader => {
    const entity = new MultiLeader();
    const data = entity.contextData;
    const root = new MultiLeaderLeaderRoot();
    const line = new MultiLeaderLeaderLine();
    line.points = [new XYZ(0, 0, 0)];
    root.lines = [line];
    root.connectionPoint = new XYZ(20, 6, 0);
    root.direction = new XYZ(1, 0, 0);
    root.landingDistance = 3;
    data.leaderRoots = [root];
    data.basePoint = new XYZ(20, 6, 0);
    data.contentBasePoint = new XYZ(24, 7.6, 0);
    data.textLocation = new XYZ(24, 7.6, 0);
    data.baseDirection = new XYZ(1, 0, 0);
    data.textHeight = 2.5;
    data.arrowheadSize = 2.5;
    data.landingGap = 1;
    data.textRotation = 0.1;
    data.blockContentRotation = 0.2;
    return entity;
  };

  it('moves the tip, the landing and the text place together', () => {
    const entity = made();
    convertEntity(entity, map);
    const data = entity.contextData;
    near(data.leaderRoots[0].lines[0].points[0], image(0, 0));
    near(data.leaderRoots[0].connectionPoint, image(20, 6));
    near(data.textLocation, image(24, 7.6));
    near(data.basePoint, image(20, 6));
  });

  it('turns its directions and the angle of its text and its block by the map\'s rotation', () => {
    const entity = made();
    convertEntity(entity, map);
    const data = entity.contextData;
    expect(data.leaderRoots[0].direction.y).toBeCloseTo(0.6, 9);
    expect(data.baseDirection.y).toBeCloseTo(0.6, 9);
    expect(data.textRotation).toBeCloseTo(0.1 + angle, 9);
    expect(data.blockContentRotation).toBeCloseTo(0.2 + angle, 9);
  });

  it('keeps the sizes: the text height, the arrow, the gap and the landing', () => {
    const entity = made();
    convertEntity(entity, map);
    const data = entity.contextData;
    expect([data.textHeight, data.arrowheadSize, data.landingGap, data.leaderRoots[0].landingDistance]).toEqual([2.5, 2.5, 1, 3]);
  });
});
