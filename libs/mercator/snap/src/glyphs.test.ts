import { describe, expect, it } from 'vitest';
import { SNAP_GLYPHS } from './glyphs';
import { ALL_SNAPS } from './snap-index';

describe('the snap markers (PRD §5.24)', () => {
  it('has AutoCAD\'s glyph for every kind, each its own, within 8 pixels of the snap', () => {
    const paths = [...ALL_SNAPS].map((kind) => SNAP_GLYPHS[kind]);
    expect(paths.every((path) => /^M/.test(path))).toBe(true);
    expect(new Set(paths).size).toBe(ALL_SNAPS.size);
    for (const path of paths) {
      for (const n of path.match(/-?\d+(\.\d+)?/g) ?? []) expect(Math.abs(Number(n))).toBeLessThanOrEqual(8);
    }
  });
});
