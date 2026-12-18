import { describe, expect, it } from 'vitest';
import { drive, typed } from './command-drive.testing';
import { holeCommand } from './pcb-board-commands';
import type { CommandSession } from './command-session';
import { dragCommand, routeCommand, routerOf, routeStart, RouteMode, trackOutline, trackSegmentAt, type RouteBoard } from './pcb-route';
import { BOARD_GRID, BOARD_GRIDS, boardGridLabel, boardGridOf } from './pcb-grid';
import { FAB_PRESETS, PCB_RULE_NAMES, presetIsStale } from './pcb-rules';

// ROUTE and DRAG's helpers (docs/mercator_pcb_PRD.md §5.6 B5): where a route starts, which segment a pick names, and the router's
// world built from the board the worker read.

const board = (over: Partial<RouteBoard> = {}): RouteBoard => ({
  copperCount: 2,
  layer: 0,
  tracks: [{ id: 3, handle: 'A3', layer: 0, net: 2, width: 0.25, points: [0, 5, 10, 5, 10, 10] }],
  vias: [],
  pads: [
    { id: 1, net: 1, x: 0, y: 0, w: 1.6, h: 1.6, round: true, polygon: [], layers: 3 },
    { id: 2, net: 1, x: 20, y: 0, w: 1, h: 1, round: false, polygon: [19.5, -0.5, 20.5, -0.5, 20.5, 0.5, 19.5, 0.5], layers: 1 },
  ],
  nets: [{ id: 1, width: 0.3, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 }],
  rules: { width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 },
  ...over,
});

describe('ROUTE', () => {
  it('starts at the centre of the pad clicked, on the current layer when the pad is on it', () => {
    expect(routeStart(board(), [0.3, 0.2])).toEqual({ x: 0, y: 0, net: 1, layer: 0, pad: 1 });
    expect(routeStart(board({ layer: 1 }), [0.3, 0.2])?.layer).toBe(1);
    // A surface pad on the top only: the top, whatever layer is current.
    expect(routeStart(board({ layer: 1 }), [20.2, 0.1])).toEqual({ x: 20, y: 0, net: 1, layer: 0, pad: 2 });
  });

  it("starts at a track's end, and not on empty board", () => {
    expect(routeStart(board(), [10.1, 10])).toEqual({ x: 10, y: 10, net: 2, layer: 0, pad: 0 });
    expect(routeStart(board(), [5, 20])).toBeNull();
  });

  it('draws a run as a capsule as wide as the track', () => {
    const [capsule] = trackOutline([0, 0, 10, 0], 0.5);
    expect(capsule).toEqual({
      kind: 'polyline',
      vertices: [
        [0, -0.25, 0],
        [10, -0.25, 1],
        [10, 0.25, 0],
        [0, 0.25, 1],
      ],
      closed: true,
    });
  });

  it('walks a head round a track of another net, and leaves the board as it was until it is committed', () => {
    const router = routerOf(board(), 0.2);
    // From the pad at (0, 0) straight up through the track at y = 5: the walk goes round its end.
    const result = router.propose(100, 1, 1, 0.3, 0, 0, 0, 8, RouteMode.Walkaround, 0);
    expect(result.ok).toBe(true);
    expect(result.lines[0].points.length).toBeGreaterThan(4);
    expect(router.trackPoints(100)).toEqual([]);
    const blocked = router.propose(101, 1, 1, 0.3, 0, 0, 0, 8, RouteMode.Highlight, 0);
    expect(blocked.ok).toBe(false);
    expect(blocked.collisions).toContain(3);
  });
});

describe('copper that was drawn (command UI PRD D35)', () => {
  it('is in the way along its whole length, and is never shoved', () => {
    const router = routerOf(board({ tracks: [{ ...board().tracks[0], fixed: true }] }), 0.2);
    // The track's first run is y = 5 from x 0 to 10, its last x = 10 from y 5 to 10.
    for (const [from, to] of [[[5, 0], [5, 8]], [[5, 8], [14, 8]]]) {
      const hit = router.propose(100, 1, 1, 0.3, from[0], from[1], to[0], to[1], RouteMode.Highlight, 0);
      expect(hit.collisions).toEqual([3]);
    }
    const shoved = router.propose(100, 1, 1, 0.3, 5, 0, 5, 4.8, RouteMode.Shove, 0);
    expect(shoved.lines.filter(({ id }) => id === 3)).toEqual([]);
  });
});

describe('the fab presets (D13)', () => {
  it('fills every minimum, and asks for a new check after a year', () => {
    for (const preset of FAB_PRESETS) expect(Object.keys(preset.minimums).sort()).toEqual([...PCB_RULE_NAMES].sort());
    expect(presetIsStale('2026-12-17', new Date(Date.UTC(2027, 11, 17)))).toBe(false);
    expect(presetIsStale('2026-12-17', new Date(Date.UTC(2027, 11, 19)))).toBe(true);
    expect(presetIsStale('', new Date())).toBe(false);
  });

  it('offers the board\'s grids, 50 mil first (D10)', () => {
    expect(BOARD_GRID).toEqual({ mm: 1.27, unit: 'mil', value: 50 });
    expect(BOARD_GRIDS.map(boardGridLabel)).toEqual(['50 mil', '25 mil', '10 mil', '5 mil', '1 mil', '0.1 mm', '0.05 mm']);
    expect(boardGridOf(0.254)?.value).toBe(10);
    expect(boardGridOf(0.3)).toBeNull();
  });
});

describe('DRAG', () => {
  it('names the segment under a pick, within the track', () => {
    expect(trackSegmentAt(board(), [5, 5.1])).toMatchObject({ segment: 0, track: { id: 3 } });
    expect(trackSegmentAt(board(), [10.1, 7])).toMatchObject({ segment: 1 });
    expect(trackSegmentAt(board(), [5, 7])).toBeNull();
  });
});

// The commands as the page drives them (§5.6 B5, B8). The hand check found Enter could not end ROUTE: its start prompt took no Enter.
describe('ROUTE, DRAG and HOLE at their prompts', () => {
  const read = (s: CommandSession) => expect(s.submit(board())).toBe(true);

  it('routes, asks where the next route starts with the board read again, and ends on Enter there', async () => {
    const { modified } = await drive(routeCommand, [read, typed('0.2,0.1'), typed('0,-3'), typed(''), read, typed('')]);
    expect(modified.map((m) => m.name)).toEqual(['pcbRoute']);
    expect(modified[0].change).toMatchObject({ kind: 'pcb', op: { op: 'route', net: 1, tracks: [{ copper: 0, width: 0.3 }] } });
  });

  it('ends DRAG on Enter at its pick, and HOLE on Enter after its holes', async () => {
    expect((await drive(dragCommand, [read, typed('')])).modified).toEqual([]);
    const { modified } = await drive(holeCommand, [typed(''), typed('5,5'), typed('')]);
    expect(modified.map((m) => m.change)).toEqual([{ kind: 'pcb', op: { op: 'hole', at: [5, 5], drill: 3.2 } }]);
  });
});
