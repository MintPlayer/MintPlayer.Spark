import { arcSegment, type Segment, type Vec2 } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { findRegion, loopArea, type PlaneSource } from './plane-region';

// The region search of the Plane command (styles PRD D7, D33): a click inside an enclosed area finds its boundary among
// the curves near it, cut at their crossings.

const X = 150_000;
const Y = 170_000;

const line = (id: string, x0: number, y0: number, x1: number, y1: number): PlaneSource => ({
  id,
  segments: [{ a: [X + x0, Y + y0], b: [X + x1, Y + y1], bulge: 0 }],
  closed: false,
});

/** A closed rectangle as one polyline source. */
const box = (id: string, x0: number, y0: number, x1: number, y1: number): PlaneSource => ({
  id,
  segments: [
    { a: [X + x0, Y + y0], b: [X + x1, Y + y0], bulge: 0 },
    { a: [X + x1, Y + y0], b: [X + x1, Y + y1], bulge: 0 },
    { a: [X + x1, Y + y1], b: [X + x0, Y + y1], bulge: 0 },
    { a: [X + x0, Y + y1], b: [X + x0, Y + y0], bulge: 0 },
  ],
  closed: true,
});

const circle = (id: string, cx: number, cy: number, r: number): PlaneSource => ({
  id,
  segments: [arcSegment([X + cx, Y + cy], r, 0, Math.PI), arcSegment([X + cx, Y + cy], r, Math.PI, Math.PI)],
  closed: true,
});

const at = (x: number, y: number): Vec2 => [X + x, Y + y];
const sourcesOf = (draft: { loops: readonly { pieces: readonly { source: string }[] }[] }, loop = 0): string[] => [...new Set(draft.loops[loop].pieces.map((p) => p.source))].sort();
const area = (draft: { loops: readonly { pieces: readonly { segment: Segment }[] }[] }, loop = 0): number => loopArea(draft.loops[loop].pieces.map((p) => p.segment));

describe('findRegion', () => {
  it('finds the rectangle four lines enclose, cut at their crossings, whose ends overshoot', () => {
    const lines = [line('b', -2, 0, 12, 0), line('r', 10, -2, 10, 8), line('t', 12, 6, -2, 6), line('l', 0, 8, 0, -2)];
    const draft = findRegion(lines, at(5, 3), false)!;
    expect(sourcesOf(draft)).toEqual(['b', 'l', 'r', 't']);
    expect(Math.abs(area(draft))).toBeCloseTo(60, 6);
    expect(draft.loops).toHaveLength(1);
    expect(draft.seeds).toHaveLength(1);
  });

  it('finds one cell of a grid of crossing lines', () => {
    const lines = [line('h0', 0, 0, 20, 0), line('h1', 0, 10, 20, 10), line('v0', 0, 0, 0, 10), line('v1', 10, -5, 10, 15), line('v2', 20, 0, 20, 10)];
    const draft = findRegion(lines, at(15, 5), false)!;
    expect(sourcesOf(draft)).toEqual(['h0', 'h1', 'v1', 'v2']);
    expect(Math.abs(area(draft))).toBeCloseTo(100, 6);
  });

  it('answers null for a click outside every enclosed area, and for an area left open', () => {
    const lines = [line('b', 0, 0, 10, 0), line('r', 10, 0, 10, 10), line('t', 10, 10, 0, 10)];
    expect(findRegion(lines, at(5, 5), false)).toBeNull();
    const closed = [...lines, line('l', 0, 10, 0, 0)];
    expect(findRegion(closed, at(20, 5), false)).toBeNull();
  });

  it('finds the area a circle and a line enclose, through arcs', () => {
    const draft = findRegion([circle('c', 0, 0, 5), line('k', -10, 0, 10, 0)], at(0, 2), false)!;
    expect(sourcesOf(draft)).toEqual(['c', 'k']);
    expect(Math.abs(area(draft))).toBeCloseTo((Math.PI * 25) / 2, 6);
  });

  it('keeps off a dangling line inside the area', () => {
    const lines = [box('outer', 0, 0, 10, 10), line('spike', 5, 0, 5, 6)];
    const draft = findRegion(lines, at(2, 5), false)!;
    expect(sourcesOf(draft)).toEqual(['outer']);
    expect(Math.abs(area(draft))).toBeCloseTo(100, 6);
  });

  it('fills over an island unless islands are asked for, which then become loops of their own', () => {
    const sources = [box('outer', 0, 0, 20, 20), circle('hole', 10, 10, 3), box('far', 40, 0, 50, 10)];
    const plain = findRegion(sources, at(2, 2), false)!;
    expect(plain.loops).toHaveLength(1);
    expect(sourcesOf(plain)).toEqual(['outer']);
    const withIslands = findRegion(sources, at(2, 2), true)!;
    expect(withIslands.loops).toHaveLength(2);
    expect(sourcesOf(withIslands, 1)).toEqual(['hole']);
    expect(withIslands.seeds).toHaveLength(2);
    // The island's seed is inside the island.
    expect(Math.hypot(withIslands.seeds[1][0] - (X + 10), withIslands.seeds[1][1] - (Y + 10))).toBeLessThan(3);
  });

  it('a click inside an island finds the island, not the area around it', () => {
    const sources = [box('outer', 0, 0, 20, 20), circle('hole', 10, 10, 3)];
    const draft = findRegion(sources, at(10, 10), false)!;
    expect(sourcesOf(draft)).toEqual(['hole']);
  });

  it('only counts the islands inside the area', () => {
    const sources = [box('outer', 0, 0, 20, 20), box('island', 5, 5, 15, 15), box('nested', 8, 8, 12, 12)];
    const draft = findRegion(sources, at(2, 2), true)!;
    expect(draft.loops).toHaveLength(2);
    expect(sourcesOf(draft, 1)).toEqual(['island']);
  });
});
