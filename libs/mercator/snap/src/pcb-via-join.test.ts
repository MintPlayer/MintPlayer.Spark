import { describe, expect, it } from 'vitest';
import { drive, typed } from './command-drive.testing';
import type { CommandSession } from './command-session';
import { barredAt, barredMessage } from './pcb-barriers';
import { autoInput } from './pcb-autoroute';
import { routeCommand, routerOf, viaCommand, type RouteBoard } from './pcb-route';
import { cutBack, otherSidePad, viaBeforePad } from './pcb-via-join';

// A track to a pad that is soldered on the other side: a via before it, and the last bit there (docs/mercator_pcb_capabilities_PRD.md C-D16 to C-D18),
// and a via under a part, for a maker who can't have one there (C-D20, C-D21).

const [TOP, BOTTOM, BOTH] = [1, 2, 3];

const read = (over: RouteBoard) => (session: CommandSession): void => expect(session.submit(over)).toBe(true);
const opOf = (change: unknown): Record<string, unknown> => (change as { op: Record<string, unknown> }).op;

/** A header pin at (10, 10), soldered on the bottom, on a board of 40 by 30 mm. */
const board = (over: Partial<RouteBoard> = {}): RouteBoard => ({
  copperCount: 2,
  layer: 0,
  tracks: [{ id: 3, handle: 'T3', layer: 0, net: 7, width: 0.25, points: [20, 5, 25, 5] }],
  vias: [],
  pads: [{ id: 2, net: 7, x: 10, y: 10, w: 1.6, h: 1.6, round: true, polygon: [], layers: BOTTOM, drill: 1, plated: false }],
  nets: [{ id: 7, width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3, name: 'GND' }],
  rules: { width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 },
  outlines: [[0, 0, 40, 0, 40, 30, 0, 30]],
  keepOuts: [],
  edgeClearance: 0.3,
  holeClearance: 0.2,
  ...over,
});
const joinOf = (on: RouteBoard) => viaBeforePad({ board: on, router: routerOf(on, 0.2), id: 100, net: 7, width: 0.25, from: [20, 5], layer: 0, pad: on.pads[0], diameter: 0.6, drill: 0.3 });

describe('a via before a pad of the other side', () => {
  it('is near the pad, off its hole, with both bits of the track', () => {
    const join = joinOf(board())!;
    const away = Math.hypot(join.at[0] - 10, join.at[1] - 10);
    // Half the pin's hole, the distance to it, and half the via.
    expect(away).toBeGreaterThanOrEqual(1);
    expect(away).toBeLessThan(3);
    expect([join.span, join.layer]).toEqual([[0, 1], 1]);
    expect([join.second.endX, join.second.endY]).toEqual([10, 10]);
  });

  it('is not there on a board with one layer of copper, nor where nothing fits', () => {
    expect(joinOf(board({ copperCount: 1 }))).toBeNull();
    const fenced = { points: [0, 0, 40, 0, 40, 30, 0, 30], layers: BOTH, noTracks: false, noVias: true };
    expect(joinOf(board({ keepOuts: [fenced] }))).toBeNull();
  });

  it('is wanted at a pad whose copper is on the other side alone', () => {
    const on = board();
    expect(otherSidePad(on, [10.2, 10], 0)?.id).toBe(2);
    expect(otherSidePad(on, [10.2, 10], 1)).toBeNull();
    expect(otherSidePad(on, [15, 10], 0)).toBeNull();
    expect(otherSidePad(board({ pads: [{ ...on.pads[0], layers: BOTH, plated: true }] }), [10, 10], 0)).toBeNull();
  });
});

describe('ROUTE to that pad', () => {
  it('puts the via and both bits with one click', async () => {
    const on = board();
    const { modified, said } = await drive(routeCommand, [read(on), typed('20,5'), typed('10,10'), read(on), typed('')]);
    expect(said).not.toContain('pcbBarredBodySideVia');
    expect(modified).toHaveLength(1);
    const op = opOf(modified[0].change) as { tracks: { copper: number }[]; vias: unknown[] };
    expect([op.tracks.map(({ copper }) => copper).sort(), op.vias.length]).toEqual([[0, 1], 1]);
  });

  it('says what helps when there is no way: a via, plating, or the other side of the board', () => {
    expect(barredMessage(board(), 'bodySide')).toBe('pcbBarredBodySideVia');
    expect(barredMessage(board({ copperCount: 1 }), 'bodySide')).toBe('pcbBarredBodySideOneLayer');
    expect(barredMessage(board(), 'edge')).toBe('pcbBarredEdge');
  });
});

describe('a via under a part', () => {
  const barred = board({ viaBarred: [{ points: [15, 15, 25, 15, 25, 25, 15, 25], layers: TOP }] });

  it('is refused with its whole copper, on a side that it reaches; a track may pass', () => {
    expect(barredAt(barred, [20, 20], 0.3, BOTH, { drill: 0.3 })).toBe('underPart');
    expect(barredAt(barred, [14.8, 20], 0.3, BOTH, { drill: 0.3 })).toBe('underPart');
    expect(barredAt(barred, [14.6, 20], 0.3, BOTH, { drill: 0.3 })).toBeNull();
    expect(barredAt(barred, [20, 20], 0.3, BOTTOM, { drill: 0.3 })).toBeNull();
    expect(barredAt(barred, [20, 20], 0.125, TOP, 'track')).toBeNull();
  });

  it('is refused by VIA, and kept out of by the autorouter', async () => {
    const { said, modified } = await drive(viaCommand, [read(barred), typed('20,20'), read(barred), typed('')]);
    expect([said.includes('pcbBarredUnderPart'), modified.length]).toEqual([true, 0]);
    const input = autoInput(barred, []);
    expect(input.keepouts.filter(({ noVias, noTracks }) => noVias && !noTracks)).toHaveLength(1);
  });
});

describe('the end of a track taken back', () => {
  it('leaves what is before it, over its corners', () => {
    expect(cutBack([0, 0, 10, 0, 10, 4], 1)).toEqual({ at: [10, 3], kept: [0, 0, 10, 0, 10, 3] });
    expect(cutBack([0, 0, 10, 0, 10, 4], 6)).toEqual({ at: [8, 0], kept: [0, 0, 8, 0] });
    expect(cutBack([0, 0, 10, 0, 10, 4], 14)).toBeNull();
  });
});
