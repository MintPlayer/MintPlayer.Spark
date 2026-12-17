import { Autorouter } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import { autoInput, pourVias } from './pcb-advanced-commands';
import type { RatsnestConnection, RouteBoard } from './pcb-route';

// Followups PRD D5 (#882): AUTOROUTE routes an SMD pad to the via spot the worker found in its net's pour on the other layer, and places
// the via through every layer once that connection is made.

const square = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
const rules = { width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 };

const board: RouteBoard = {
  copperCount: 2,
  layer: 0,
  tracks: [],
  vias: [],
  pads: [
    { id: 1, net: 1, x: 5, y: 10, w: 1, h: 1, round: false, polygon: square(4.5, 9.5, 5.5, 10.5), layers: 1 },
    // Another net's pad on the top, beside the way.
    { id: 2, net: 2, x: 7, y: 12, w: 1, h: 1, round: false, polygon: square(6.5, 11.5, 7.5, 12.5), layers: 1 },
  ],
  nets: [{ id: 1, ...rules }, { id: 2, ...rules }],
  rules,
  outlines: [square(0, 0, 30, 20)],
};

const toPour: RatsnestConnection = { net: 1, fromPad: 1, toPad: 1_500_000_000, via: { x: 8, y: 10, diameter: 0.6, drill: 0.3 } };

describe('AUTOROUTE into a pour (D5)', () => {
  it('routes the pad to its via spot, and places the via through every layer', () => {
    const router = new Autorouter();
    router.start(autoInput(board, [toPour]));
    while (router.step()) {
      // Runs to the end.
    }
    const result = router.result();
    expect(result.unrouted.map((u) => u.reason)).toEqual([]);
    expect(result.routed).toBe(1);
    // One end at the pad, the other at the via's spot, whichever way the router went.
    const ends = result.tracks.filter((t) => t.net === 1).flatMap((t) => [`${t.points[0]},${t.points[1]}`, `${t.points[t.points.length - 2]},${t.points[t.points.length - 1]}`]);
    expect(ends).toEqual(expect.arrayContaining(['5,10', '8,10']));
    expect(pourVias(2, [toPour], result)).toEqual([{ at: [8, 10], diameter: 0.6, drill: 0.3, from: 0, to: 1, net: 1 }]);
  });

  it('places no via for a connection the router left', () => {
    expect(pourVias(2, [toPour, { net: 2, fromPad: 2, toPad: 3 }], { unrouted: [{ fromPad: 1, toPad: 1_500_000_000 }] })).toEqual([]);
  });
});
