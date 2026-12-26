import { describe, expect, it } from 'vitest';
import { cutPlanes, staysAfter } from './cut';
import type { Vec3 } from './math';
import { fromStrip, movedOn, stripBounds, stripBox, stripFrame, stripOf, turnedAlong, turnedRound, type BoxCut } from './strip';

// A strip through a point cloud (docs/mercator_3d_views_PRD.md D43).

const EAST = { from: [100, 50], to: [110, 50], front: 0.1, back: 0.3, low: 2, high: 5 } as const;
const near = (a: readonly number[], b: readonly number[]): void => b.forEach((one, i) => expect(a[i]).toBeCloseTo(one, 9));

describe('turnedAlong', () => {
  it('puts the middle of a strip on the wall, and only turns it when nothing is said about that', () => {
    // Along y, so beyond it is towards smaller x.
    const box = stripBox({ from: [10, 0], to: [10, 8], front: 0.5, back: 0.5, low: 0, high: 3 });
    const on = turnedAlong(box, 0.1, 0.25);
    expect(on.turn).toBeCloseTo(Math.PI / 2 + 0.1, 12);
    [9.75, 4, 1.5].forEach((value, axis) => expect(on.center[axis]).toBeCloseTo(value, 12));
    expect(turnedAlong(box, 0.1).center).toEqual(box.center);
  });
});

describe('stripBox', () => {
  it('keeps what is so far before and so far behind the line, and nothing else', () => {
    const planes = cutPlanes([stripBox(EAST)]);
    const stays = (y: number, x = 105, z = 3) => staysAfter(planes, [x, y, z]);
    // Looked at from the south, so what is before the line has a smaller y.
    expect([49.89, 49.91, 50, 50.29, 50.31].map((y) => stays(y))).toEqual([false, true, true, true, false]);
    expect([stays(50, 99.9), stays(50, 110.1), stays(50, 105, 1.9), stays(50, 105, 5.1)]).toEqual([false, false, false, false]);
  });

  it('leaves the other side where it is when one side is moved', () => {
    const wider = stripFrame(stripBox({ ...EAST, back: 1 }));
    near(wider.origin, stripFrame(stripBox(EAST)).origin);
    expect(wider.depth).toBeCloseTo(1.1, 9);
  });
});

describe('stripFrame', () => {
  it('has the first point of the line at the left and the height upwards, whichever way the line goes', () => {
    for (const [to, front] of [[[10, 0], [0, -1]], [[0, 10], [1, 0]], [[-10, 0], [0, 1]]] as const) {
      const frame = stripFrame(stripBox({ from: [0, 0], to, front: 1, back: 1, low: 0, high: 4 }));
      near(frame.origin, [front[0], front[1], 0]);
      near(frame.right, [to[0] / 10, to[1] / 10, 0]);
      near(frame.up, [0, 0, 1]);
      near(fromStrip(frame, 3, 2, 1), [(3 * to[0]) / 10, (3 * to[1]) / 10, 2]);
    }
  });

  it('looks down on a level one, with the plan the right way round', () => {
    const frame = stripFrame({ kind: 'box', center: [10, 20, 1], size: [4, 6, 0.06], turn: 0 }, true);
    near(frame.origin, [8, 17, 1.03]);
    near([frame.width, frame.height, frame.depth], [4, 6, 0.06]);
    near(fromStrip(frame, 1, 2, 0.03), [9, 19, 1]);
  });

  it('is the same strip in the mirror from the other side', () => {
    const [box, turned] = [stripBox(EAST), turnedRound(stripBox(EAST))];
    const [a, b] = [stripFrame(box), stripFrame(turned)];
    const at: Vec3 = fromStrip(a, 2, 1, 0.1);
    near(fromStrip(b, b.width - 2, 1, b.depth - 0.1), at);
    near(turnedRound(turned).center, box.center);
    expect(Math.cos(turnedRound(turned).turn - box.turn)).toBeCloseTo(1, 9);
  });

  it('steps on, away from who looks', () => {
    near(movedOn(stripBox(EAST), 0.4).center, [105, 50.5, 3.5]);
    near(movedOn(stripBox(EAST), 0.4, true).center, [105, 50.1, 3.9]);
  });

  it('is through the thinnest side of any box, and round the same place', () => {
    const box: BoxCut = { kind: 'box', center: [1, 2, 3], size: [0.06, 10, 4], turn: 0 };
    const { box: strip, level } = stripOf(box);
    expect([level, strip.size]).toEqual([false, [10, 0.06, 4]]);
    const { min, max } = stripBounds(stripFrame(strip));
    near([...min, ...max], [0.97, -3, 1, 1.03, 7, 5]);
    expect([stripOf({ ...box, size: [5, 10, 0.06] }).level, stripOf({ ...box, size: [10, 0.06, 4] }).box.turn]).toEqual([true, 0]);
  });

  it('stays the kind that it was drawn as, however thick it is made', () => {
    const upright: BoxCut = { ...stripBox(EAST), size: [10, 12, 3] };
    expect(stripOf(upright)).toEqual({ box: upright, level: false });
    const level: BoxCut = { ...upright, size: [10, 8, 30], level: true };
    expect(stripOf(level)).toEqual({ box: level, level: true });
  });
});
