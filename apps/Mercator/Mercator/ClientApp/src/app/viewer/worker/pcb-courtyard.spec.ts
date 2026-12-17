import { describe, expect, it } from 'vitest';
import { courtyardAroundPads, insidePolygon, type CourtyardPad } from './pcb-courtyard';

const yard = { id: 1, points: [-2, -1, 2, -1, 2, 1, -2, 1] };
const pad = (number: string, x: number, over: Partial<CourtyardPad> = {}): CourtyardPad => ({ id: 10, number, x, y: 0, w: 1, h: 1, round: false, polygon: [], ...over });

describe('the courtyard around the pads (#896)', () => {
  it('finds a point in a polygon, on its edge too', () => {
    expect(insidePolygon(yard.points, 0, 0)).toBe(true);
    expect(insidePolygon(yard.points, 2, 0)).toBe(true);
    expect(insidePolygon(yard.points, 2.1, 0)).toBe(false);
  });

  it('is quiet when the courtyard encloses every pad', () => {
    expect(courtyardAroundPads([pad('1', -1), pad('2', 1)], [yard])).toEqual([]);
  });

  it('names a pad that sticks out', () => {
    const found = courtyardAroundPads([pad('1', -1), pad('2', 1.8)], [yard]);
    expect(found.map((finding) => [finding.code, finding.args])).toEqual([['padOutsideCourtyard', ['2']]]);
  });

  it('reads a round pad by its extremes and a polygon pad by its corners', () => {
    expect(courtyardAroundPads([pad('1', 1.6, { round: true, w: 1 })], [yard])).toHaveLength(1);
    expect(courtyardAroundPads([pad('1', 0, { polygon: [-1, -0.5, 3, -0.5, 3, 0.5, -1, 0.5] })], [yard])).toHaveLength(1);
  });

  it('reports a missing courtyard once, and none for a footprint without pads', () => {
    expect(courtyardAroundPads([pad('1', 0), pad('2', 1)], []).map((finding) => finding.code)).toEqual(['courtyardMissing']);
    expect(courtyardAroundPads([], [])).toEqual([]);
  });
});
