import { describe, expect, it } from 'vitest';
import { randomOf } from './find';
import type { Place } from './fit';
import { findInTurns } from './run';
import { fitStroke } from './stroke';
import { columnsOf } from './testing';

// One line or arc along a stroke, and the search that lets others have a turn (docs/mercator_3d_views_PRD.md D45, D48).

const wall = (at: number, random: () => number): Place[] => Array.from({ length: 800 }, () => [random() * 4, at + (random() - 0.5) * 0.006]);

describe('fitStroke', () => {
  it('lays a line through the points along a crooked stroke, as long as the stroke, and not through what stands beside it', () => {
    const random = randomOf(4);
    const plant = Array.from({ length: 60 }, (): Place => [1 + random() * 0.3, 1.01 + random() * 0.04]);
    const fitted = fitStroke(columnsOf([...wall(1, random), ...wall(1.2, random), ...plant]), { from: [0.5, 1.03], to: [3.5, 0.98] }, 0.05)!;
    expect(fitted.kind).toBe('line');
    expect([fitted.from[0], fitted.to[0]].sort()).toEqual([expect.closeTo(0.5, 1), expect.closeTo(3.5, 1)]);
    for (const [, y] of [fitted.from, fitted.to]) expect(Math.abs(y - 1)).toBeLessThan(0.002);
    expect(fitted.rms).toBeLessThan(0.003);
    expect(fitted.doubtful).toBe(false);
  });

  it.each([
    ['one way', [2, 0], [0, 2]],
    ['the other way', [0, 2], [2, 0]],
  ] as const)('lays an arc through the points when the stroke goes through a third place, drawn %s', (_, from, to) => {
    const random = randomOf(8);
    const bay = Array.from({ length: 900 }, (): Place => {
      const [turn, r] = [random() * 2 * Math.PI, 2 + (random() - 0.5) * 0.006];
      return [r * Math.cos(turn), r * Math.sin(turn)];
    });
    const { arc, length, doubtful } = fitStroke(columnsOf(bay), { from, to, through: [1.43, 1.4] }, 0.05)!;
    expect([arc!.center[0], arc!.center[1], arc!.radius]).toEqual([expect.closeTo(0, 2), expect.closeTo(0, 2), expect.closeTo(2, 2)]);
    expect(length).toBeCloseTo(Math.PI, 1);
    expect(doubtful).toBe(false);
  });

  it('lays a line halfway the strip through a roof that slopes through it', () => {
    const random = randomOf(9);
    const depth = Array.from({ length: 3000 }, () => random() * 0.06);
    const roof = { x: depth.map(() => random() * 3), y: depth.map((far) => far - 0.03 + (random() - 0.5) * 0.004), depth };
    const fitted = fitStroke(roof, { from: [0.2, 0.02], to: [2.8, -0.01] }, 0.05)!;
    for (const [, y] of [fitted.from, fitted.to]) expect(Math.abs(y)).toBeLessThan(0.003);
    expect(fitted.rms).toBeLessThan(0.004);
    expect(fitted.doubtful).toBe(false);
  });

  it('finds nothing where there are no points, and no arc through three places on a line', () => {
    const points = columnsOf(wall(1, randomOf(4)));
    expect(fitStroke(points, { from: [0, 2], to: [3, 2] }, 0.05)).toBeNull();
    expect(fitStroke(points, { from: [0, 1], to: [3, 1], through: [2, 1] }, 0.05)).toBeNull();
    expect(fitStroke(points, { from: [1, 1], to: [1, 1] }, 0.05)).toBeNull();
  });
});

describe('findInTurns', () => {
  it('finds the same, and gives what it has when it is stopped', async () => {
    const points = columnsOf([...wall(1, randomOf(4)), ...wall(2, randomOf(5))]);
    expect(await findInTurns(points, () => undefined).result).toHaveLength(2);
    const run = findInTurns(points, () => undefined);
    run.stop();
    expect(await run.result).toEqual([]);
  });
});
