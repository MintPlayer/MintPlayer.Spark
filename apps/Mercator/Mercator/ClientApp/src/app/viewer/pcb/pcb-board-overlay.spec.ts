import { describe, expect, it } from 'vitest';
import type { PcbBoardView } from '../annotate/annotation.protocol';
import { boardPaths, shownMarkPath, SHOWN_MARK_RADIUS } from './pcb-board-overlay';

describe('the board overlay', () => {
  it('marks a shown check with a ring and a cross through its place (followups PRD D19, #881)', () => {
    const d = shownMarkPath(10, 20);
    const reach = SHOWN_MARK_RADIUS * 1.6;
    // The cross: two runs through the place, past the ring.
    expect(d).toContain(`M${10 - reach} 20L${10 + reach} 20`);
    expect(d).toContain(`M10 ${20 - reach}L10 ${20 + reach}`);
    // The ring: two arcs of the radius, round the place.
    expect(d.match(/A1\.5 1\.5/g)).toHaveLength(2);
  });

  it('leaves the fills to the renderer but still counts their polygons (followups PRD D20, #894)', () => {
    const view: PcbBoardView = {
      copperCount: 2,
      ratsnest: [0, 0, 1, 1],
      ratsnestNets: [3],
      fills: [
        { copper: 0, net: 1, loops: [[0, 0, 1, 0, 1, 1]] },
        { copper: 1, net: 1, loops: [[0, 0, 1, 0, 1, 1]] },
      ],
      outlined: true,
      openEnds: [[5, 6]],
      parts: [],
      pads: [],
      fillTiles: { below: [], active: [] },
      unfitted: [],
    };
    const paths = boardPaths(view);
    expect(paths.polygons).toBe(2);
    expect(paths.links).toBe(1);
    // One ring round the outline's loose end (command UI PRD D37).
    expect(paths.open).toMatch(/^M3\.5 6A/);
    expect(paths).not.toHaveProperty('fills');
  });
});
