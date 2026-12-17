import { describe, expect, it } from 'vitest';
import { copperLayerNames, mmToOunces, ouncesToMm, stackPlan, type CopperLayerFacts } from './pcb-stack';

const layer = (handle: string, name: string, copper: number, used = false): CopperLayerFacts => ({ handle, name, copper, used });

describe('the board stack (PCB PRD §5.6 B1, D9)', () => {
  it('names the presets top to bottom', () => {
    expect(copperLayerNames(1)).toEqual(['F.Cu']);
    expect(copperLayerNames(2)).toEqual(['F.Cu', 'B.Cu']);
    expect(copperLayerNames(4)).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
    expect(copperLayerNames(6)).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'In3.Cu', 'In4.Cu', 'B.Cu']);
  });

  it('adds the inner layers of a 4-layer board and moves the bottom layer to the last place', () => {
    const plan = stackPlan([layer('A', 'F.Cu', 0), layer('B', 'B.Cu', 1)], 4);
    expect(plan.add).toEqual([
      { name: 'In1.Cu', copper: 1 },
      { name: 'In2.Cu', copper: 2 },
    ]);
    expect(plan.renumber).toEqual([{ handle: 'B', copper: 3 }]);
    expect(plan.remove).toEqual([]);
    expect(plan.stack).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
  });

  it('takes empty inner layers away and keeps one that holds something, in its place', () => {
    const plan = stackPlan([layer('A', 'F.Cu', 0), layer('C', 'In1.Cu', 1), layer('D', 'In2.Cu', 2, true), layer('B', 'B.Cu', 3)], 2);
    expect(plan.remove).toEqual(['C']);
    expect(plan.kept).toEqual(['In2.Cu']);
    expect(plan.stack).toEqual(['F.Cu', 'In2.Cu', 'B.Cu']);
    expect(plan.renumber).toEqual([{ handle: 'D', copper: 1 }, { handle: 'B', copper: 2 }]);
  });

  it('makes a 1-layer board of a 2-layer one, unless the bottom holds something', () => {
    expect(stackPlan([layer('A', 'F.Cu', 0), layer('B', 'B.Cu', 1)], 1).remove).toEqual(['B']);
    const kept = stackPlan([layer('A', 'F.Cu', 0), layer('B', 'B.Cu', 1, true)], 1);
    expect(kept.remove).toEqual([]);
    expect(kept.stack).toEqual(['F.Cu', 'B.Cu']);
  });

  it('changes nothing for the preset a board has', () => {
    const plan = stackPlan([layer('A', 'F.Cu', 0), layer('B', 'B.Cu', 1)], 2);
    expect([plan.add, plan.renumber, plan.remove, plan.kept]).toEqual([[], [], [], []]);
  });

  it('turns copper weights into thicknesses and back', () => {
    expect(ouncesToMm(1)).toBe(0.035);
    expect(mmToOunces(0.07)).toBe(2);
    expect(mmToOunces(0)).toBe(1);
  });
});
