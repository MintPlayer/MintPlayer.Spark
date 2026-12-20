import { describe, expect, it } from 'vitest';
import { copperFor, copperLayerNames, mmToOunces, oneLayerOnBottom, ouncesToMm, partGoesBelow, stackPlan, type CopperLayerFacts } from './pcb-stack';

const layer = (handle: string, name: string, copper: number, used = false): CopperLayerFacts => ({ handle, name, copper, used });

describe('the board stack (PCB PRD §5.6 B1, D9)', () => {
  it('names the presets top to bottom', () => {
    expect(copperLayerNames(1)).toEqual(['F.Cu']);
    expect(copperLayerNames(1, true)).toEqual(['B.Cu']);
    expect(copperLayerNames(2, true)).toEqual(['F.Cu', 'B.Cu']);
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

  it('proposes the side of one copper layer by the parts (docs/mercator_pcb_quality_PRD.md Q-D21)', () => {
    const [leaded, surface] = [(bottom: boolean) => ({ bottom, leads: true }), (bottom: boolean) => ({ bottom, leads: false })];
    expect(oneLayerOnBottom([])).toBe(true);
    // The leads of a part on the top are soldered on the bottom, also when surface parts stand beside it.
    expect(oneLayerOnBottom([leaded(false), surface(false)])).toBe(true);
    expect(oneLayerOnBottom([leaded(true)])).toBe(false);
    expect(oneLayerOnBottom([surface(false), surface(false)])).toBe(false);
    expect(oneLayerOnBottom([surface(true)])).toBe(true);
  });

  it('puts a part where its pads reach the one copper layer (docs/mercator_pcb_quality_PRD.md Q-D23)', () => {
    const surface = { leads: false, plated: false };
    const lead = { leads: true, plated: false };
    const [onTop, onBottom] = [false, true];
    // More than one layer: the top, whatever it is.
    expect([partGoesBelow(null, [surface]), partGoesBelow(null, [lead])]).toEqual([false, false]);
    expect([partGoesBelow(onBottom, [surface, surface]), partGoesBelow(onTop, [surface, surface])]).toEqual([true, false]);
    // Leads are soldered on the side they come out of.
    expect([partGoesBelow(onBottom, [lead, lead]), partGoesBelow(onTop, [lead, lead])]).toEqual([false, true]);
    // A socket with two pegs is a surface part; plated holes have copper on both sides, and ask for neither.
    expect([partGoesBelow(onBottom, [surface, surface, surface, lead]), partGoesBelow(onTop, [surface, surface, lead])]).toEqual([true, false]);
    expect([partGoesBelow(onBottom, [{ ...lead, plated: true }]), partGoesBelow(onTop, [{ ...lead, plated: true }]), partGoesBelow(onBottom, [])]).toEqual([false, false, false]);
  });

  it('keeps a side that has something on it, when one layer is asked for', () => {
    const two = (top: boolean, bottom: boolean) => [layer('A', 'F.Cu', 0, top), layer('B', 'B.Cu', 1, bottom)];
    expect(copperFor(two(false, true), false, { copper: 1, copperBottom: true })).toEqual({ count: 1, bottom: true, kept: [] });
    expect(copperFor(two(true, true), false, { copper: 1, copperBottom: true })).toEqual({ count: 2, bottom: false, kept: ['F.Cu'] });
    expect(copperFor(two(true, false), false, { copper: 1, copperBottom: false })).toEqual({ count: 1, bottom: false, kept: [] });
    // A board with one layer on its bottom that wants it on the top: what is there stays.
    expect(copperFor([layer('B', 'B.Cu', 0, true)], true, { copper: 1, copperBottom: false })).toEqual({ count: 2, bottom: false, kept: ['B.Cu'] });
    expect(copperFor([layer('B', 'B.Cu', 0, true)], true, { copper: 2, copperBottom: false })).toEqual({ count: 2, bottom: false, kept: [] });
  });

  it('keeps the inner layers down to the deepest with something on it', () => {
    const four = [layer('A', 'F.Cu', 0, true), layer('C', 'In1.Cu', 1), layer('D', 'In2.Cu', 2, true), layer('B', 'B.Cu', 3)];
    expect(copperFor(four, false, { copper: 2, copperBottom: false })).toEqual({ count: 4, bottom: false, kept: ['In2.Cu'] });
    expect(copperFor(four, false, { copper: 4, copperBottom: false })).toEqual({ count: 4, bottom: false, kept: [] });
  });

  it('turns copper weights into thicknesses and back', () => {
    expect(ouncesToMm(1)).toBe(0.035);
    expect(mmToOunces(0.07)).toBe(2);
    expect(mmToOunces(0)).toBe(1);
  });
});
