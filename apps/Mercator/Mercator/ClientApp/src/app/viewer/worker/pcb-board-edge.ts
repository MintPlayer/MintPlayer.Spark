import type { BoardModel } from './pcb-board-items';

/** The area of a closed polygon of x, y pairs. */
function area(points: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const j = (i + 2) % points.length;
    sum += points[i] * points[j + 1] - points[j] * points[i + 1];
  }
  return Math.abs(sum / 2);
}

/** A board's edge first, which is the outline of the largest area, and then its cut-outs; empty without an edge. */
export const edgeAndCutouts = ({ outlines }: Pick<BoardModel, 'outlines'>): number[][] => [...outlines].sort((a, b) => area(b.points) - area(a.points)).map(({ points }) => [...points]);
