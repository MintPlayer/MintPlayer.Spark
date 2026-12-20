import { SCALE, type PourPolygon } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import type { BoardModel } from './pcb-board-items';
import { ratsnestConnections, viaSpot } from './pcb-probe';

// Followups PRD D5, S5 (#882): an SMD pad reaches its net's pour on the other layer through a via the worker finds a spot for, and a
// ratsnest line no connection stands for is counted, never dropped.

const square = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
const pour = (flat: readonly number[]): PourPolygon => ({ outer: Array.from({ length: flat.length / 2 }, (_, k) => ({ x: flat[2 * k] * SCALE, y: flat[2 * k + 1] * SCALE })), holes: [] });
const rules = { clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 };

/** A two-layer board: what `ratsnestConnections` reads of it (pads, tracks, vias and pours), the rest empty. */
function board(pads: { id: number; net: number; x: number; y: number; layers?: number }[], zones: { id: number; net: number; layer: number }[], copper: Partial<Record<'tracks' | 'vias', unknown[]>> = {}): BoardModel {
  return {
    copperCount: 2,
    tracks: [],
    vias: [],
    ...copper,
    pads: pads.map((pad) => ({ layers: 1, ...pad, w: 1, h: 1, round: false, polygon: square(pad.x - 0.5, pad.y - 0.5, pad.x + 0.5, pad.y + 0.5) })),
    zones,
    keepOuts: [],
    teardrops: [],
    areas: [],
    outlines: [],
    silk: [],
    courtyards: [],
    footprints: [],
    handleOf: new Map(),
    cellOf: new Map(),
  } as unknown as BoardModel;
}

describe('a via into a pour (D5)', () => {
  const fill = [[square(0, 0, 20, 10)]];
  const none = { pads: [], tracks: [], vias: [] };

  it('stands beside the pad, its disc in the fill', () => {
    const at = viaSpot({ x: 5, y: 5, w: 1, h: 1 }, fill, none, rules);
    expect(at).not.toBeNull();
    const [x, y] = at!;
    // The nearest ring: the pad's reach, the clearance and the via's radius.
    expect(Math.hypot(x - 5, y - 5)).toBeCloseTo(Math.SQRT1_2 + 0.2 + 0.3, 2);
  });

  it("keeps clear of the other nets' copper on every layer", () => {
    const wall = { pads: [], vias: [], tracks: [{ width: 0.25, points: [6.3, 0, 6.3, 10] }] };
    const [x] = viaSpot({ x: 5, y: 5, w: 1, h: 1 }, fill, wall, rules)!;
    expect(Math.abs(6.3 - x)).toBeGreaterThanOrEqual(0.125 + 0.2 + 0.3 - 1e-9);
  });

  it('finds none when the fill has no room for the via', () => {
    expect(viaSpot({ x: 5, y: 5, w: 1, h: 1 }, [[square(20, 0, 20.4, 10)]], none, rules)).toBeNull();
  });

  it('joins each SMD pad to the pour on the other layer through its own spot', () => {
    const model = board([{ id: 1, net: 1, x: 5, y: 5 }, { id: 2, net: 1, x: 15, y: 5 }], [{ id: 9, net: 1, layer: 1 }]);
    const { connections, left } = ratsnestConnections(model, new Map([['9', [pour(square(0, 0, 20, 10))]]]), () => rules);
    expect(left).toEqual([]);
    expect(connections.map((c) => c.fromPad).sort()).toEqual([1, 2]);
    expect(connections.every((c) => c.via !== undefined && c.via.diameter === 0.6)).toBe(true);
    expect(new Set(connections.map((c) => c.toPad)).size).toBe(2);
  });

  // docs/mercator_pcb_quality_PRD.md Q-D31: a pad that is soldered on the other side than the track that comes to it.
  it('begins and ends at a loose track or via, where that is what a line joins', () => {
    const pads = [{ id: 1, net: 1, x: 5, y: 5 }, { id: 2, net: 1, x: 15, y: 5, layers: 2 }];
    const track = { id: 7, net: 1, layer: 0, width: 0.25, points: [5, 5, 10, 5, 15, 5] };
    const byTrack = ratsnestConnections(board(pads, [], { tracks: [track] }), new Map(), () => rules);
    expect(byTrack.left).toEqual([]);
    expect(byTrack.connections).toHaveLength(1);
    const [{ fromPad, toPad, spots }] = byTrack.connections;
    expect(spots).toHaveLength(1);
    expect(spots![0]).toMatchObject({ y: 5, size: 0.25, layers: 1 });
    expect([fromPad, toPad].sort((a, b) => a - b)).toEqual([2, spots![0].id]);

    const via = { id: 8, net: 1, x: 10, y: 8, diameter: 0.6, drill: 0.3, from: 0, to: 1 };
    const byVia = ratsnestConnections(board([pads[0]], [], { vias: [via] }), new Map(), () => rules);
    expect(byVia.connections[0].spots).toEqual([{ id: expect.any(Number), x: 10, y: 8, size: 0.6, layers: 3 }]);
  });

  it('counts a line to a pour with no room for a via as left, never drops it', () => {
    const model = board([{ id: 1, net: 1, x: 5, y: 5 }], [{ id: 9, net: 1, layer: 1 }]);
    const { connections, left } = ratsnestConnections(model, new Map([['9', [pour(square(30, 0, 30.4, 10))]]]), () => rules);
    expect(connections).toEqual([]);
    expect(left).toEqual([1]);
  });
});
