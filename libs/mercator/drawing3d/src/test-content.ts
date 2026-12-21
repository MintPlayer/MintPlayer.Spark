import type { Mat4, Vec3 } from '@mintplayer/mercator-view3d';
import type { SpaceContent } from './content';

// Made-up content for the tests.

/** One line of a unit long, from `at` to the east, at a height, on layer 1 of a block on layer 2. */
export const contentOf = (at: Vec3, height: number): SpaceContent => ({
  origin: at,
  bounds: { min: [at[0], at[1], height], max: [at[0] + 1, at[1], height] },
  layers: [{ layer: 1, top: 2, lines: { positions: Float32Array.of(0, 0, height - at[2], 1, 0, height - at[2]), colors: Uint8Array.of(10, 20, 30, 10, 20, 30) } }],
  heights: Float32Array.of(height, height),
  solids: 0,
  trimmed: false,
});

/** How much a place stretches each axis, where nothing is turned. */
export const basisOfScale = (m: Mat4): number[] => [m[0], m[5], m[10]];

/** Until everything that was promised has come. */
export const waiting = (): Promise<void> => new Promise((done) => setTimeout(done));
