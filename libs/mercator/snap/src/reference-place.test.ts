import { describe, expect, it } from 'vitest';
import { besideOthers } from './reference-place';

describe('where a new reference goes', () => {
  it('stays at the origin with nothing there, and beside what is there already', () => {
    expect(besideOthers([0, 0, 50, 30], [], 10)).toEqual([0, 0]);
    expect(besideOthers([0, 0, 50, 30], [[60, 0, 80, 30]], 10)).toEqual([0, 0]);
    expect(besideOthers([0, 0, 50, 30], [[0, 0, 100, 60]], 10)).toEqual([110, 0]);
  });

  it('goes past every other, and a box that starts elsewhere counts from its own left', () => {
    expect(besideOthers([5, 0, 55, 30], [[0, 0, 50, 30], [60, 0, 110, 30]], 10)).toEqual([115, 0]);
  });
});
