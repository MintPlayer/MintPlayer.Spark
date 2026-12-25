import { translation, rotationAbout } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { autoInput } from './pcb-autoroute';
import { barredAt, bareLayers } from './pcb-barriers';
import { drive, typed } from './command-drive.testing';
import type { CommandSession } from './command-session';
import { PartMove, viasInPads } from './pcb-move';
import { movedTracks, pieceAt, trackPieces } from './pcb-pieces';
import { dragCommand, routeCommand, RouteMode, routerOf, viaCommand, viaPlace, type RouteBoard } from './pcb-route';

// Where copper may not be, and what keeps a track joined (docs/mercator_pcb_quality_PRD.md Q-D6 to Q-D8, Q-D12 to Q-D16).

const TOP = 1;
const BOTTOM = 2;
const BOTH = 3;

const pad = (id: number, net: number, x: number, y: number, over: Partial<RouteBoard['pads'][number]> = {}): RouteBoard['pads'][number] => ({ id, net, x, y, w: 1.6, h: 1.6, round: true, polygon: [], layers: BOTH, ...over });
const track = (id: number, net: number, points: number[], layer = 0): RouteBoard['tracks'][number] => ({ id, handle: `T${id}`, layer, net, width: 0.25, points });
const via = (id: number, net: number, x: number, y: number): RouteBoard['vias'][number] => ({ id, net, x, y, diameter: 0.6, from: 0, to: 1 });

const read = (over: RouteBoard) => (session: CommandSession): void => expect(session.submit(over)).toBe(true);
const opOf = (change: unknown): Record<string, unknown> => (change as { op: Record<string, unknown> }).op;

/** A board of 40 by 30 mm with a cut-out, a keep-out, a mounting hole and a header pin that is not plated, its part on the top. */
const board = (over: Partial<RouteBoard> = {}): RouteBoard => ({
  copperCount: 2,
  layer: 0,
  tracks: [],
  vias: [],
  pads: [pad(1, 0, 5, 25, { layers: 0, drill: 3, plated: false }), pad(2, 7, 10, 10, { layers: BOTTOM, drill: 1, plated: false })],
  nets: [{ id: 7, width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3, name: 'GND' }],
  rules: { width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 },
  outlines: [
    [0, 0, 40, 0, 40, 30, 0, 30],
    [30, 10, 35, 10, 35, 15, 30, 15],
  ],
  keepOuts: [{ points: [20, 20, 26, 20, 26, 26, 20, 26], layers: BOTH, noTracks: false, noVias: true }],
  edgeClearance: 0.3,
  holeClearance: 0.2,
  ...over,
});

describe('a place for copper', () => {
  const asVia = (x: number, y: number) => barredAt(board(), [x, y], 0.3, BOTH, { drill: 0.3 });
  const asTrack = (x: number, y: number, layer: number) => barredAt(board(), [x, y], 0.125, layer, 'track');

  it('says why a via cannot be there', () => {
    expect(asVia(50, 10)).toBe('outside');
    expect(asVia(32, 12)).toBe('outside');
    expect(asVia(0.5, 15)).toBe('edge');
    expect(asVia(29.6, 12)).toBe('edge');
    expect(asVia(23, 23)).toBe('keepOut');
    expect(asVia(5, 24.5)).toBe('componentHole');
    expect(asVia(6.8, 25)).toBe('hole');
    expect(asVia(10.3, 10)).toBe('componentHole');
    expect(asVia(15, 5)).toBeNull();
  });

  it("refuses a via in a plated component's hole too", () => {
    const plated = board({ pads: [pad(2, 7, 10, 10, { drill: 1, plated: true })] });
    expect(barredAt(plated, [10, 10], 0.3, BOTH, { drill: 0.3 })).toBe('componentHole');
  });

  it("says that a pad is soldered on the other side, and lets a track reach it there", () => {
    expect(asTrack(10.2, 10, TOP)).toBe('bodySide');
    expect(asTrack(10.2, 10, BOTTOM)).toBeNull();
    expect(asTrack(23, 23, TOP)).toBeNull(); // the keep-out forbids vias alone
  });

  it('knows the layers on which a hole is bare', () => {
    expect(bareLayers(pad(1, 0, 0, 0, { layers: 0, drill: 3, plated: false }), 2)).toBe(BOTH);
    expect(bareLayers(pad(1, 0, 0, 0, { layers: BOTTOM, drill: 1, plated: false }), 4)).toBe(13);
    expect(bareLayers(pad(1, 0, 0, 0, { drill: 1, plated: true }), 2)).toBe(0);
    expect(bareLayers(pad(1, 0, 0, 0, { layers: TOP }), 2)).toBe(0);
  });
});

describe('VIA', () => {
  it('refuses what is no place for a via, with the reason', async () => {
    for (const [at, message] of [
      ['50,10', 'pcbBarredOutside'],
      ['23,23', 'pcbBarredKeepOut'],
      ['10,10', 'pcbBarredComponentHole'],
    ]) {
      const { said, modified } = await drive(viaCommand, [read(board()), typed(at), read(board()), typed('')]);
      expect(said).toEqual([message]);
      expect(modified).toHaveLength(0);
    }
  });

  it('places one anywhere else, also close to the edge of a keep-out for tracks', () => {
    const tracksOnly = board({ keepOuts: [{ points: [20, 20, 26, 20, 26, 26, 20, 26], layers: BOTH, noTracks: true, noVias: false }] });
    expect(viaPlace(tracksOnly, [23, 23]).fits).toBe(true);
    expect(viaPlace(tracksOnly, [20.1, 23]).fits).toBe(true);
    expect(viaPlace(board(), [15, 5])).toMatchObject({ fits: true, barred: null });
  });
});

describe('a route', () => {
  it("goes round a cut-out, a keep-out for tracks and a mounting hole, and not over the board's edge", () => {
    const barred = board({ keepOuts: [{ points: [20, 20, 26, 20, 26, 26, 20, 26], layers: BOTH, noTracks: true, noVias: false }] });
    const router = routerOf(barred, 0.2);
    for (const [from, to] of [
      [[28, 12], [38, 12]],
      [[18, 23], [28, 23]],
      [[2, 25], [10, 25]],
    ]) {
      expect(router.propose(100, TOP, 9, 0.25, from[0], from[1], to[0], to[1], RouteMode.Highlight, 0).ok).toBe(false);
      const walked = router.propose(100, TOP, 9, 0.25, from[0], from[1], to[0], to[1], RouteMode.Walkaround, 0);
      expect(walked.ok).toBe(true);
      expect(walked.complete).toBe(true);
    }
    const off = router.propose(100, TOP, 9, 0.25, 38, 25, 45, 25, RouteMode.Walkaround, 0);
    expect(off.ok && off.complete).toBe(false);
  });

  it('keeps the distance of the rules to the edge, and no more', () => {
    const router = routerOf(board(), 0.2);
    // Half the width and 0.3 mm: 0.425 mm from the edge.
    expect(router.propose(100, TOP, 9, 0.25, 10, 0.43, 20, 0.43, RouteMode.Highlight, 0).ok).toBe(true);
    expect(router.propose(100, TOP, 9, 0.25, 10, 0.42, 20, 0.42, RouteMode.Highlight, 0).ok).toBe(false);
  });

  it('ends at a pad that is not plated on its soldering side, and says why not on the other when no via fits', async () => {
    const top = board({ tracks: [track(3, 7, [20, 5, 25, 5])], keepOuts: [{ points: [0, 0, 40, 0, 40, 30, 0, 30], layers: BOTH, noTracks: false, noVias: true }] });
    const refused = await drive(routeCommand, [read(top), typed('20,5'), typed('10,10'), typed(''), read(top), typed('')]);
    expect(refused.said).toContain('pcbBarredBodySideVia');
    expect(refused.modified).toHaveLength(0);
    const bottom = board({ layer: 1, tracks: [track(3, 7, [20, 5, 25, 5], 1)] });
    const { modified } = await drive(routeCommand, [read(bottom), typed('20,5'), typed('10,10'), read(bottom), typed('')]);
    expect(modified).toHaveLength(1);
    expect((opOf(modified[0].change)['tracks'] as { copper: number; points: number[] }[])[0]).toMatchObject({ copper: 1 });
  });
});

describe('a track in pieces', () => {
  const joined = (): RouteBoard => board({ pads: [], keepOuts: [], tracks: [track(3, 7, [10, 5, 30, 5]), track(4, 7, [25, 5, 25, 9]), track(5, 8, [10, 4, 30, 4])], vias: [via(6, 7, 18, 5)] });

  it('is divided at each via and at each end of another track of its net', () => {
    const pieces = trackPieces(joined()).get(3)!;
    expect(pieces.map(({ points }) => [...points])).toEqual([
      [10, 5, 18, 5],
      [18, 5, 25, 5],
      [25, 5, 30, 5],
    ]);
    expect(pieces[0].id).toBe(3);
    expect(trackPieces(joined()).get(5)).toHaveLength(1);
  });

  it('is whole again in a change, with the piece that moved', () => {
    const made = joined();
    const { piece } = pieceAt(made, made.tracks[0], [20, 5]);
    expect(movedTracks(made, new Map([[piece.id, [18, 5, 19, 6, 24, 6, 25, 5]]]))).toEqual([{ handle: 'T3', points: [10, 5, 18, 5, 19, 6, 24, 6, 25, 5, 30, 5] }]);
  });

  it('keeps its via when it is dragged', async () => {
    const { modified } = await drive(dragCommand, [read(joined()), typed('14,5'), typed('14,8')]);
    const moved = (opOf(modified[0].change)['moved'] as { points: number[] }[]).map(({ points }) => points);
    const own = moved.find((points) => points[0] === 10 && points[1] === 5)!;
    const corners = Array.from({ length: own.length / 2 }, (_, i) => [own[i * 2], own[i * 2 + 1]]);
    expect(corners).toContainEqual([18, 5]);
    expect(corners.some(([, y]) => y > 5.5)).toBe(true);
  });
});

describe("a part's own vias", () => {
  const thermal = (): RouteBoard =>
    board({
      keepOuts: [],
      pads: [pad(2, 7, 10, 10, { w: 3, h: 3, round: false, polygon: [8.5, 8.5, 11.5, 8.5, 11.5, 11.5, 8.5, 11.5], layers: TOP, handle: 'U1' })],
      vias: [via(6, 7, 10, 10), via(8, 7, 20, 20), via(9, 8, 11, 11)],
      tracks: [track(3, 7, [10, 10, 20, 20], 1)],
      parts: [{ handle: 'U1', name: 'U1', x: 10, y: 10, box: [8, 8, 12, 12] }],
    });

  it('are those of its net that stand in its pads', () => {
    const { pads, vias } = thermal();
    expect(viasInPads(pads, vias).map(({ id }) => id)).toEqual([6]);
  });

  it('go with it, and a track on the other side follows them', () => {
    const move = new PartMove(thermal(), new Set(['U1']));
    const moved = move.at(translation(5, 0));
    expect(moved.vias).toEqual([{ x: 15, y: 10, diameter: 0.6 }]);
    expect(moved.lost).toEqual([]);
    const points = moved.tracks[0].points;
    expect([points[0], points[1]]).toEqual([15, 10]);
    expect(points.slice(-2)).toEqual([20, 20]);
    const turned = move.at(rotationAbout([8, 10], Math.PI / 2)).vias[0];
    expect([turned.x, turned.y].map((value) => Math.round(value * 1e6) / 1e6)).toEqual([8, 12]);
  });
});

describe("AUTOROUTE's input", () => {
  it('has each bare hole as an obstacle of no net, on the layers without copper', () => {
    const input = autoInput(board(), []);
    const holes = input.pads.filter(({ net, id }) => net === 0 && id < 0).map(({ id, layers, size }) => ({ id, layers, size }));
    expect(holes).toEqual([
      { id: -1, layers: BOTH, size: 3 },
      { id: -2, layers: TOP, size: 1 },
    ]);
  });
});
