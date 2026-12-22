import { describe, expect, it } from 'vitest';
import { firstOfSlot, movedPoints, type PointBlock } from './points';

describe('the points of several parts in one block', () => {
  it('finds where a slot begins', () => {
    const slots = Uint8Array.from([0, 0, 1, 3, 3, 3]);
    expect([0, 1, 2, 3, 4].map((slot) => firstOfSlot(slots, slot, 6))).toEqual([0, 2, 3, 3, 6]);
    expect([firstOfSlot(undefined, 0, 6), firstOfSlot(undefined, 1, 6)]).toEqual([0, 6]);
  });

  it('moves each slot by its own move (docs/mercator_field_scans_PRD.md D23)', () => {
    const block: PointBlock = { origin: [0, 0, 0], positions: Float32Array.from([1, 2, 3, 1, 2, 3]), slots: Uint8Array.from([0, 1]), parts: [4, 9] };
    // The first 10 along x, the second a quarter turn about z.
    const moves = Float32Array.from([1, 0, 0, 10, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]);
    expect([...movedPoints(block, moves).positions]).toEqual([11, 2, 3, -2, 1, 3]);
    expect(movedPoints(block, undefined)).toBe(block);
  });
});
