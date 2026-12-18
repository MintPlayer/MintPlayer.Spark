import { describe, expect, it } from 'vitest';
import { drive, typed } from './command-drive.testing';
import { holeCommand } from './pcb-board-commands';
import type { CommandSession } from './command-session';
import { dragCommand, routeCommand, routerOf, routeStart, RouteMode, trackOutline, trackSegmentAt, viaCommand, viaPlace, type RouteBoard } from './pcb-route';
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

  it("starts at a track's end, along it or at a via, and not on empty board", () => {
    expect(routeStart(board(), [10.1, 10])).toEqual({ x: 10, y: 10, net: 2, layer: 0, pad: 0 });
    expect(routeStart(board(), [4, 5.1])).toEqual({ x: 4, y: 5, net: 2, layer: 0, pad: 0 });
    const vias = [{ id: 8, net: 2, x: 30, y: 30, diameter: 0.6, from: 0, to: 1 }];
    expect(routeStart(board({ vias, layer: 1 }), [30.1, 30])).toEqual({ x: 30, y: 30, net: 2, layer: 1, pad: 0 });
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

const opOf = (change: unknown): Record<string, unknown> => (change as { op: Record<string, unknown> }).op;

/** Two pads nobody wired, each a net of its own, and a third that is on GND. */
const loose = (over: Partial<RouteBoard> = {}): RouteBoard => {
  const rules = { width: 0.3, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 };
  const pad = (id: number, net: number, x: number, layers = 1) => ({ id, net, x, y: 0, w: 1, h: 1, round: true, polygon: [], layers });
  return board({
    tracks: [],
    pads: [pad(1, 11, 0, 3), pad(2, 12, 10), pad(3, 13, 20), pad(4, 13, 30)],
    nets: [
      { id: 11, name: 'Net-(R1-1)', free: true, ...rules },
      { id: 12, name: 'Net-(R2-1)', free: true, ...rules },
      { id: 13, name: 'GND', free: false, ...rules },
    ],
    layerNames: ['Copper, top', 'Copper, bottom'],
    ...over,
  });
};

describe('a track between pads (command UI PRD D39-D42, D48)', () => {
  const read = (over: Partial<RouteBoard> = {}) => (s: CommandSession) => expect(s.submit(loose(over))).toBe(true);
  const ops = async (steps: Parameters<typeof drive>[1]) => (await drive(routeCommand, steps)).modified.map(({ change }) => opOf(change));

  it('joins two pads that nobody wired, for the schematic to follow', async () => {
    const [op] = await ops([read(), typed('0,0'), typed('10,0'), read(), typed('')]);
    expect(op).toMatchObject({ op: 'route', net: 0, joins: [11, 12], vias: [] });
    expect((op['tracks'] as { points: number[] }[])[0].points).toEqual([0, 0, 10, 0]);
  });

  it('gives a loose pad the net it reaches, from either end', async () => {
    expect((await ops([read(), typed('10,0'), typed('20,0'), read(), typed('')]))[0]).toMatchObject({ net: 13, joins: [12, 13] });
    expect((await ops([read(), typed('20,0'), typed('10,0'), read(), typed('')]))[0]).toMatchObject({ net: 13, joins: [13, 12] });
  });

  it('asks nothing of the schematic for pads that are one net already', async () => {
    const [op] = await ops([read(), typed('20,0'), typed('30,0'), read(), typed('')]);
    expect(op).toMatchObject({ net: 13 });
    expect(op).not.toHaveProperty('joins');
  });

  it('does not touch another net: the track stops before it', async () => {
    const other = { pads: loose().pads.map((pad) => (pad.id === 1 ? { ...pad, net: 14 } : pad)), nets: [...loose().nets, { ...loose().nets[2], id: 14, name: 'VCC' }] };
    const made = await ops([read(other), typed('0,0'), typed('20,0'), typed(''), read(other), typed('')]);
    for (const op of made) expect(op).toMatchObject({ net: 14 });
    for (const op of made) expect(op).not.toHaveProperty('joins');
  });

  it('starts on the empty board, and takes the net of the pad it reaches', async () => {
    const [op] = await ops([read(), typed('20,-8'), typed('20,0'), read(), typed('')]);
    expect(op).toMatchObject({ net: 13, tracks: [{ copper: 0 }] });
    expect(op).not.toHaveProperty('joins');
  });

  it('starts and ends in the middle of a pad, and takes a click beside a thin track of its net (D52)', async () => {
    const [op] = await ops([read(), typed('0.3,0.2'), typed('9.7,-0.2'), read(), typed('')]);
    expect((op['tracks'] as { points: number[] }[])[0].points.filter((_, i, all) => i < 2 || i >= all.length - 2)).toEqual([0, 0, 10, 0]);
    const own = { tracks: [{ id: 7, handle: 'T', layer: 0, net: 13, width: 0.2, points: [15, -5, 25, -5] }] };
    const [onto] = await ops([read(own), typed('20,0'), typed('20,-4.8'), read(own), typed('')]);
    expect((onto['tracks'] as { points: number[] }[])[0].points.slice(-2)).toEqual([20, -5]);
  });

  it('asks for its points without object snap, so a pad is no set of corners', async () => {
    const raw: unknown[] = [];
    const look = (s: CommandSession) => void raw.push([s.request?.prompt, s.request?.raw]);
    await drive(routeCommand, [read(), look, typed('0,0'), look, typed(''), read(), typed('')]);
    await drive(viaCommand, [read(), look, typed('')]);
    expect(raw).toEqual([
      ['pcbRouteStart', true],
      ['pcbRouteNextFree', true],
      ['pcbViaAt', true],
    ]);
  });

  it('offers only the vias the board can have (D50)', async () => {
    const aliases = async (over: Partial<RouteBoard>): Promise<string> => {
      let found = '';
      const look = (s: CommandSession) => void (found = (s.request?.options ?? []).map(({ alias }) => alias).join(''));
      await drive(routeCommand, [read(over), typed('0,0'), look, typed(''), read(over), typed('')]);
      return found;
    };
    expect(await aliases({ copperCount: 1 })).toBe('HWS/I');
    expect(await aliases({})).toBe('HWS/IV');
    expect(await aliases({ copperCount: 4 })).toBe('HWS/IVBM');
  });

  it('takes the width typed from there on', async () => {
    const [op] = await ops([read(), typed('20,0'), typed('20,-5'), typed('I'), typed('0.8'), typed('20,-9'), typed(''), read(), typed('')]);
    expect((op['tracks'] as { width: number }[]).map(({ width }) => width)).toEqual([0.3, 0.8]);
  });

  it('goes on on a copper layer chosen in the list: at once from a pad on both, through a via once there is a track', async () => {
    const bottom = (s: CommandSession) => expect(s.chooseCopper(1)).toBe(true);
    const onBoth = await ops([read(), typed('0,0'), bottom, typed('0,-5'), typed(''), read(), typed('')]);
    expect(onBoth[0]).toMatchObject({ vias: [], tracks: [{ copper: 1 }] });
    const [op] = await ops([read(), typed('20,0'), typed('20,-5'), bottom, typed('20,-9'), typed(''), read(), typed('')]);
    expect(op).toMatchObject({ vias: [{ at: [20, -5], from: 0, to: 1 }], tracks: [{ copper: 0 }, { copper: 1 }] });
    // Nothing drawn yet, and the pad is on the top alone: the next click is the via's place.
    const [next] = await ops([read(), typed('20,0'), bottom, typed('20,-5'), typed('20,-9'), typed(''), read(), typed('')]);
    expect(next).toMatchObject({ vias: [{ at: [20, -5] }], tracks: [{ copper: 0 }, { copper: 1 }] });
  });

  it('says the net, the layer and the width while it runs', async () => {
    const seen: unknown[] = [];
    const look = (s: CommandSession) => void seen.push([s.request?.prompt, s.request?.fills, s.request?.copper]);
    await drive(routeCommand, [read(), typed('20,0'), look, typed(''), read(), typed('0,0'), look, typed(''), read(), typed('')]);
    expect(seen).toEqual([
      ['pcbRouteNext', ['GND', 'Copper, top', '0.3'], 0],
      ['pcbRouteNextFree', ['Copper, top', '0.3'], 0],
    ]);
  });
});

describe('VIA (D41)', () => {
  it('takes the net and the middle of the track under it, and keeps clear of other nets', () => {
    expect(viaPlace(board(), [4, 5.1])).toMatchObject({ at: [4, 5], net: 2, fits: true });
    expect(viaPlace(board(), [4, 5.4])).toMatchObject({ net: 0, fits: false });
    expect(viaPlace(board(), [40, 40])).toMatchObject({ net: 0, fits: true });
  });

  it('places one at each click, through the whole board', async () => {
    const read = (s: CommandSession) => expect(s.submit(board())).toBe(true);
    const { modified } = await drive(viaCommand, [read, typed('4,5'), read, typed('4,5.4'), read, typed('40,40'), read, typed('')]);
    expect(modified.map(({ change }) => opOf(change))).toMatchObject([
      { net: 2, vias: [{ at: [4, 5], diameter: 0.6, from: 0, to: 1 }] },
      { net: 0, vias: [{ at: [40, 40] }] },
    ]);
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
