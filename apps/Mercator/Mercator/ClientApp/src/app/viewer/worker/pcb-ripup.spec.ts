import { describe, expect, it } from 'vitest';
import { ripupHandles } from './pcb-board-edits';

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
