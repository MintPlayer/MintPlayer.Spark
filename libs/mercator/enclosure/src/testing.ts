import { BoardStand } from '@mintplayer/mercator-cad';
import { facingOut, type BoardBody, type PartPrism } from './boards';
import type { StandingBoard } from './poses';
import { boxOf, edgesOf, type Ring } from './rings';

// What the tests of this library build their boards with.

export const rect = (x0: number, y0: number, x1: number, y1: number): Ring => [x0, y0, x1, y0, x1, y1, x0, y1];

/** A rectangular board with an M3 hole in each corner. `inside` are the connectors that go into another board. */
export function plate(width: number, height: number, parts: readonly PartPrism[] = [], inside: readonly string[] = []): BoardBody {
  const outline = rect(0, 0, width, height);
  const edges = edgesOf(outline);
  return {
    outlines: [outline],
    thickness: 1.6,
    holes: [[4, 4], [width - 4, 4], [width - 4, height - 4], [4, height - 4]].map(([x, y]) => ({ x, y, diameter: 3.2 })),
    parts,
    connectors: parts
      .filter(({ designator, lead }) => designator.startsWith('J') && lead !== true)
      .map(({ designator, ring, z0, z1 }) => ({ designator, box: boxOf([ring])!, z0, z1, inside: inside.includes(designator), faces: facingOut(edges, boxOf([ring])!) })),
  };
}

export const part = (designator: string, ring: Ring, z0: number, z1: number): PartPrism => ({ designator, ring, z0, z1 });

export const stands = (board: number, body: BoardBody, placed: StandingBoard['placed'], more: Partial<StandingBoard> = {}): StandingBoard => ({
  design: 'drawings/a',
  board,
  body,
  placed,
  height: 0,
  stand: BoardStand.Flat,
  apart: false,
  ...more,
});
