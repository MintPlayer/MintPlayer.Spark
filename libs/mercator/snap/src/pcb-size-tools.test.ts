import { PcbRules } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { drive, typed } from './command-drive.testing';
import type { CommandSession } from './command-session';
import type { RouteBoard } from './pcb-route';
import { makerOf, type PcbMakerLimits } from './pcb-rules';
import { trackSizeCommand, viaSizeCommand } from './pcb-size-tools';

// TRACKSIZE and VIASIZE (docs/mercator_pcb_quality_PRD.md Q-D21e): the size is asked, kept, and drawn with at once.

const RIVETS: PcbMakerLimits = { minimums: { ...makerOf(new PcbRules()).minimums, minTrackWidth: 0.4, minViaDrill: 0.6, minViaAnnularRing: 0.5 }, viaDrills: [0.6, 1] };

const board = (over: Partial<RouteBoard> = {}): RouteBoard => ({
  copperCount: 2,
  layer: 0,
  tracks: [],
  vias: [],
  pads: [],
  nets: [],
  rules: { width: 0.6, clearance: 0.4, viaDiameter: 3, viaDrill: 1 },
  ...over,
});
const read = (over: Partial<RouteBoard> = {}) => (s: CommandSession) => expect(s.submit(board(over))).toBe(true);
const opOf = (change: unknown): Record<string, unknown> => (change as { op: Record<string, unknown> }).op;
/** What the command asks, with what Enter answers. */
const asks = (seen: unknown[]) => (s: CommandSession) => void seen.push([s.request?.prompt, (s.request as { default?: number } | null)?.default, s.request?.fills?.[0]]);

describe('TRACKSIZE', () => {
  it('keeps the width, and routes', async () => {
    const seen: unknown[] = [];
    const { modified } = await drive(trackSizeCommand, [read(), asks(seen), typed('0.8'), read({ rules: { ...board().rules, width: 0.8 } }), asks(seen), typed('')]);
    expect(seen).toEqual([
      ['pcbTrackSize', 0.6, undefined],
      ['pcbRouteStart', undefined, undefined],
    ]);
    expect(modified.map(({ name, change }) => [name, opOf(change)])).toEqual([['pcbTrackSize', { op: 'sizes', sizes: { trackWidth: 0.8 } }]]);
  });

  it('asks again for a width the maker cannot make, and says why', async () => {
    const { modified, said } = await drive(trackSizeCommand, [read({ maker: RIVETS }), typed('0.2'), typed('0.4'), read(), typed('')]);
    expect(said).toEqual(['pcbSizeAtLeast:0.4']);
    expect(modified.map(({ change }) => opOf(change))).toEqual([{ op: 'sizes', sizes: { trackWidth: 0.4 } }]);
  });
});

describe('VIASIZE', () => {
  it('asks the hole and then the copper, keeps both, and places vias of that size', async () => {
    const seen: unknown[] = [];
    const chosen = { rules: { ...board().rules, viaDiameter: 1.8, viaDrill: 0.8 } };
    const { modified } = await drive(viaSizeCommand, [read(), asks(seen), typed('0.8'), asks(seen), typed('1.8'), read(chosen), typed('5,5'), read(chosen), typed('')]);
    expect(seen).toEqual([
      ['pcbViaDrill', 1, undefined],
      ['pcbViaSize', 3, undefined],
    ]);
    expect(modified.map(({ change }) => opOf(change))).toMatchObject([
      { op: 'sizes', sizes: { viaDiameter: 1.8, viaDrill: 0.8 } },
      { op: 'route', vias: [{ at: [5, 5], diameter: 1.8, drill: 0.8 }] },
    ]);
  });

  it("names the maker's holes, takes no other, and asks for a ring of copper they can make", async () => {
    const seen: unknown[] = [];
    const small = { maker: RIVETS, rules: { ...board().rules, viaDiameter: 0.6, viaDrill: 0.3 } };
    const { modified, said } = await drive(viaSizeCommand, [read(small), asks(seen), typed('0.8'), typed(''), asks(seen), typed('1.2'), typed(''), read(small), typed('')]);
    expect(seen).toEqual([
      ['pcbViaDrillOf', 0.6, '0.6, 1'],
      ['pcbViaSize', 1.6, undefined],
    ]);
    expect(said).toEqual(['pcbSizeOneOf:0.6, 1', 'pcbSizeAtLeast:1.6']);
    expect(modified.map(({ change }) => opOf(change))).toEqual([{ op: 'sizes', sizes: { viaDiameter: 1.6, viaDrill: 0.6 } }]);
  });
});
