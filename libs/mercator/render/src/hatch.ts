import earcut from 'earcut';

/**
 * Triangulates a fill: `loops` are flat x, y pairs in world coordinates, the first the boundary and the others holes.
 * The coordinates come back relative to `origin`, so they fit a Float32 without losing the millimetres (D10).
 */
export function triangulateFill(loops: readonly (readonly number[])[], origin: readonly [number, number]): { coords: number[]; triangles: number[] } {
  const coords: number[] = [];
  const holes: number[] = [];
  loops.forEach((loop, l) => {
    if (l > 0) holes.push(coords.length / 2);
    for (let i = 0; i < loop.length; i += 2) coords.push(loop[i] - origin[0], loop[i + 1] - origin[1]);
  });
  return { coords, triangles: earcut(coords, holes.length ? holes : undefined, 2) };
}
