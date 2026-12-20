import { PcbZone } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { joinsPoursOnly, ripupHandles } from './pcb-board-edits';

// Followups PRD D7 (#884): RIPUP takes the board's tracks and vias, all of them, of the picked items' nets, or the picked ones; the
// zones only name a net, and are never taken.
describe('RIPUP', () => {
  const routing = [
    { handle: 'T1', net: 1 },
    { handle: 'T2', net: 2 },
    { handle: 'V1', net: 1 },
    { handle: 'T3', net: 0 },
  ];
  const zones = [{ handle: 'Z1', net: 2 }];
  const netted = [...routing, ...zones];

  it('takes every track and via for All', () => {
    expect(ripupHandles(routing, netted, 'all', new Set())).toEqual(['T1', 'T2', 'V1', 'T3']);
  });

  it('takes the picked tracks and vias, never a picked zone', () => {
    expect(ripupHandles(routing, netted, 'picked', new Set(['T2', 'V1', 'Z1']))).toEqual(['T2', 'V1']);
  });

  it('takes the nets of the picked items, a zone naming its net too, and no net for an item on none', () => {
    expect(ripupHandles(routing, netted, 'nets', new Set(['V1']))).toEqual(['T1', 'V1']);
    expect(ripupHandles(routing, netted, 'nets', new Set(['Z1']))).toEqual(['T2']);
    expect(ripupHandles(routing, netted, 'nets', new Set(['T3']))).toEqual([]);
  });
});

// docs/mercator_pcb_quality_PRD.md Q-D9.
describe('a via that only joins pours', () => {
  const zone = (net: number, layer: number) => ({ id: 1, handle: 'Z', net, layer, outline: [[0, 0], [10, 0], [10, 10], [0, 10]] as [number, number][], zone: new PcbZone() });
  const via = { net: 1, x: 5, y: 5, diameter: 0.6, from: 0, to: 1 };
  const track = (net: number, layer: number, points: number[]) => ({ net, layer, width: 0.25, points });

  it('is one in a pour of its net that no track reaches', () => {
    expect(joinsPoursOnly({ zones: [zone(1, 0)] }, [], via)).toBe(true);
    expect(joinsPoursOnly({ zones: [zone(1, 0)] }, [track(1, 1, [5, 5, 8, 5])], via)).toBe(false);
    // A track of another net, and one on its own net elsewhere, do not reach it.
    expect(joinsPoursOnly({ zones: [zone(1, 0)] }, [track(2, 1, [5, 5, 8, 5]), track(1, 1, [8, 8, 9, 9])], via)).toBe(true);
  });

  it('is not one outside every pour of its net', () => {
    expect(joinsPoursOnly({ zones: [] }, [], via)).toBe(false);
    expect(joinsPoursOnly({ zones: [zone(2, 0)] }, [], via)).toBe(false);
    expect(joinsPoursOnly({ zones: [zone(1, 0)] }, [], { ...via, x: 20 })).toBe(false);
  });
});
