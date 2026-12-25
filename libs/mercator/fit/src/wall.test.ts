import { describe, expect, it } from 'vitest';
import { randomOf } from './find';
import { wallAlong } from './wall';

/** Points of walls that are given as a function from along to beside, 3 mm of noise, with a door from 4 to 5 m. */
function walls(...faces: ((x: number) => number)[]): { x: number[]; y: number[] } {
  const next = randomOf(11);
  const [x, y]: [number[], number[]] = [[], []];
  for (const face of faces) {
    for (let i = 0; i < 1500; i++) {
      const at = 10 * next();
      if (at > 4 && at < 5) continue;
      x.push(at);
      y.push(face(at) + 0.006 * (next() - 0.5));
    }
  }
  return { x, y };
}

describe('wallAlong', () => {
  it.each([[0.03, 0.04], [-0.05, -0.02], [0, 0.08]])('finds the nearer face of a wall that is turned %d from the line', (turn, beside) => {
    const face = (x: number): number => beside + Math.tan(turn) * (x - 5);
    const found = wallAlong(walls(face, (x) => face(x) + 0.3), 10)!;
    expect(Math.abs(found.turn - turn)).toBeLessThan(0.0002);
    expect(Math.abs(found.beside - beside)).toBeLessThan(0.0005);
  });

  it('finds no wall where the line only crosses some', () => {
    const next = randomOf(5);
    const [x, y]: [number[], number[]] = [[], []];
    for (const at of [1, 1.3, 5, 9]) for (let i = 0; i < 300; i++) [x[x.length], y[y.length]] = [at + 0.003 * next(), 0.6 * (next() - 0.5)];
    expect(wallAlong({ x, y }, 10)).toBeNull();
    expect(wallAlong({ x: [], y: [] }, 10)).toBeNull();
  });
});
