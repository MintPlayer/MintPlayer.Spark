import { describe, expect, it } from 'vitest';
import type { PcbBoardView } from '../annotate/annotation.protocol';
import type { SketchView } from '../sketch-view';
import { boardPaths, PcbBoardOverlay, shownMarkPath, SHOWN_MARK_RADIUS } from './pcb-board-overlay';

const boardView = (over: Partial<PcbBoardView> = {}): PcbBoardView => ({
  board: 3,
  owner: 'A1',
  copperCount: 2,
  ratsnest: [0, 0, 1, 1],
  ratsnestNets: [3],
  fills: [],
  outlined: true,
  openEnds: [],
  beside: false,
  parts: [],
  pads: [],
  fillTiles: { below: [], active: [] },
  unfitted: [],
  ...over,
});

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
    const view = boardView({
      fills: [
        { copper: 0, net: 1, loops: [[0, 0, 1, 0, 1, 1]] },
        { copper: 1, net: 1, loops: [[0, 0, 1, 0, 1, 1]] },
      ],
      openEnds: [[5, 6]],
    });
    const paths = boardPaths(view);
    expect(paths.polygons).toBe(2);
    expect(paths.links).toBe(1);
    // One ring round the outline's loose end (command UI PRD D37).
    expect(paths.open).toMatch(/^M3\.5 6A/);
    expect(paths).not.toHaveProperty('fills');
  });

  // docs/mercator_multi_board_PRD.md D2, D7: several boards at once, each in a pane of its own.
  const pane = (owner: string): SketchView => ({ layout: { owner } }) as unknown as SketchView;

  it('draws each board on its own pane, and forgets one that is gone', () => {
    const overlay = new PcbBoardOverlay();
    overlay.viewArrived(boardView());
    overlay.viewArrived(boardView({ board: 5, owner: 'B2', ratsnest: [] }));
    overlay.viewArrived(null);
    expect([overlay.paths(pane('A1'))?.links, overlay.paths(pane('B2'))?.links, overlay.paths(pane('C3'))]).toEqual([1, 0, null]);
    expect(overlay.viewOf('B2')?.board).toBe(5);
    overlay.keepOnly(new Set(['A1']));
    expect([overlay.viewOf('A1')?.board, overlay.viewOf('B2'), overlay.paths(pane('B2'))]).toEqual([3, null, null]);
  });

  it('lights a net on every board and sheet it is on', () => {
    const overlay = new PcbBoardOverlay();
    const marks = (owner: string) => ({ owner, segments: [0, 0, 5, 0], dots: [5, 0, 1] });
    overlay.hover.set({ boards: [marks('A1'), marks('B2')], sheets: [marks('1F')], parts: [], nets: ['SDA'], about: null });
    expect(['A1', 'B2', '1F', 'C3'].map((owner) => overlay.paths(pane(owner))?.marks)).toEqual([2, 2, 2, undefined]);
    overlay.hover.set(null);
    expect(overlay.paths(pane('A1'))).toBeNull();
  });

  it('frames the parts of each board on a sheet in the board’s colour', () => {
    const overlay = new PcbBoardOverlay(() => [
      { owner: '1F', color: '#1f77b4', boxes: [[0, 0, 4, 2], [10, 0, 14, 2]] },
      { owner: '1F', color: '#e07b00', boxes: [[20, 0, 24, 2]] },
    ]);
    expect(overlay.paths(pane('1F'))!.parts).toEqual([
      { color: '#1f77b4', d: 'M0 0H4V2H0ZM10 0H14V2H10Z', count: 2 },
      { color: '#e07b00', d: 'M20 0H24V2H20Z', count: 1 },
    ]);
    expect(overlay.paths(pane('A1'))).toBeNull();
  });
});
