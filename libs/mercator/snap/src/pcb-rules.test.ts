import { PcbNetClass, PcbRules } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { makerDiffers, makerIsStale, makerOf, nearestVia, netSizes, raisedSizes, sizeLimits, sizesOf, startSizes, takeMaker, viaCanBeMade, type PcbMakerFacts, type PcbSizes } from './pcb-rules';

// Who makes a board, and what that does to its sizes (docs/mercator_pcb_quality_PRD.md Q-D1, Q-D21c to Q-D21f).

const sizes = (clearance: number, trackWidth: number, viaDiameter: number, viaDrill: number): PcbSizes => ({ clearance, trackWidth, viaDiameter, viaDrill });

/** Rivets: two holes, a wide ring, and no plating. */
const RIVETS: PcbMakerFacts = {
  ...makerOf(new PcbRules()),
  id: 'pcbmakers/rivets',
  name: 'Rivets',
  checked: '2026-12-01',
  minimums: { ...makerOf(new PcbRules()).minimums, minClearance: 0.3, minTrackWidth: 0.4, minViaDrill: 0.6, minViaAnnularRing: 0.5 },
  viaDrills: [0.6, 1],
  start: sizes(0.4, 0.6, 3, 1),
};
/** Any hole from 0.2 mm, plated. */
const FAB: PcbMakerFacts = {
  ...RIVETS,
  id: 'pcbmakers/fab',
  name: 'Fab',
  minimums: { ...RIVETS.minimums, minClearance: 0.1, minTrackWidth: 0.1, minViaDrill: 0.2, minViaAnnularRing: 0.1 },
  viaDrills: [],
  platesHoles: true,
  start: sizes(0.2, 0.25, 0.6, 0.3),
};

describe('the maker of a board', () => {
  it('leaves their numbers on the board, and the sizes only when they are given', () => {
    const rules = new PcbRules();
    const before = sizesOf(rules);
    takeMaker(rules, FAB);
    expect(makerOf(rules)).toEqual({ ...FAB, start: undefined });
    expect(sizesOf(rules)).toEqual(before);
    takeMaker(rules, RIVETS, RIVETS.start);
    expect([sizesOf(rules), makerOf(rules).platesHoles, makerOf(rules).viaDrills]).toEqual([RIVETS.start, false, [0.6, 1]]);
  });

  it('has newer numbers when one of them is another; the sizes to draw with are no matter of theirs', () => {
    expect(makerDiffers(RIVETS, { ...RIVETS, name: 'Other', checked: '2026-12-19' })).toBe(false);
    expect(makerDiffers(RIVETS, { ...RIVETS, minimums: { ...RIVETS.minimums, copperToHole: 1 } })).toBe(true);
    expect(makerDiffers(RIVETS, { ...RIVETS, platesHoles: true })).toBe(true);
    expect(makerDiffers(RIVETS, { ...RIVETS, viasUnderParts: false })).toBe(true);
    expect(makerDiffers(RIVETS, { ...RIVETS, viaDrills: [0.6, 1.2] })).toBe(true);
    expect(makerDiffers(RIVETS, { ...RIVETS, viaDrills: [0.6] })).toBe(true);
    expect(makerDiffers(RIVETS, { ...RIVETS, maxCopper: 2 })).toBe(true);
  });

  it('asks to be checked again after a year', () => {
    const today = new Date('2026-12-19T10:00:00Z');
    expect(['2025-12-18', '2025-12-20', '', 'last year'].map((checked) => makerIsStale(checked, today))).toEqual([true, false, false, false]);
  });
});

describe('a via the maker can make', () => {
  it('has one of their holes, and their ring of copper round it', () => {
    expect(viaCanBeMade(RIVETS, 1.6, 0.6)).toBe(true);
    expect(viaCanBeMade(RIVETS, 1.5, 0.6)).toBe(false);
    expect(viaCanBeMade(RIVETS, 3, 0.8)).toBe(false);
    expect(viaCanBeMade(FAB, 0.4, 0.2)).toBe(true);
    expect(viaCanBeMade(FAB, 0.4, 0.15)).toBe(false);
  });

  it('is the nearest of their holes, with copper as wide as it was or wider', () => {
    expect(nearestVia(RIVETS, 0.6, 0.3)).toEqual({ diameter: 1.6, drill: 0.6 });
    expect(nearestVia(RIVETS, 3, 0.95)).toEqual({ diameter: 3, drill: 1 });
    // As far from the one as from the other: the larger.
    expect(nearestVia(RIVETS, 3, 0.8)).toEqual({ diameter: 3, drill: 1 });
    expect(nearestVia(FAB, 0.3, 0.1)).toEqual({ diameter: 0.4, drill: 0.2 });
    expect(nearestVia(FAB, 0.8, 0.4)).toEqual({ diameter: 0.8, drill: 0.4 });
  });
});

describe('the sizes of a board', () => {
  it('start with what the maker says, or with what was drawn with last as far as they can make it', () => {
    expect(startSizes(RIVETS, null)).toEqual(RIVETS.start);
    expect(startSizes(RIVETS, sizes(0.5, 0.8, 2.4, 0.6))).toEqual(sizes(0.5, 0.8, 2.4, 0.6));
    // The track's width is too small for them and the via is not, so the via is kept.
    expect(startSizes(RIVETS, sizes(0.5, 0.2, 2.4, 0.6))).toEqual(sizes(0.5, 0.6, 2.4, 0.6));
    expect(startSizes(RIVETS, sizes(0.1, 0.8, 2.4, 0.7))).toEqual(sizes(0.4, 0.8, 3, 1));
  });

  it('are raised to what the maker can make, and never made smaller', () => {
    expect(raisedSizes(sizes(0.2, 0.25, 0.6, 0.3), RIVETS)).toEqual(sizes(0.3, 0.4, 1.6, 0.6));
    expect(raisedSizes(sizes(0.5, 2, 3, 1), RIVETS)).toEqual(sizes(0.5, 2, 3, 1));
  });

  it('say what the maker wants of those they cannot make', () => {
    expect(sizeLimits(RIVETS, RIVETS.start)).toEqual({});
    expect(sizeLimits(RIVETS, sizes(0.2, 0.2, 1.5, 0.8))).toEqual({ clearance: { atLeast: 0.3 }, trackWidth: { atLeast: 0.4 }, viaDiameter: { atLeast: 1.8 }, viaDrill: { oneOf: [0.6, 1] } });
    expect(sizeLimits(FAB, sizes(0.2, 0.2, 0.5, 0.1))).toEqual({ viaDrill: { atLeast: 0.2 } });
  });

  it("are the net's class's when it has one, and the board's when it has none", () => {
    const rules = Object.assign(new PcbRules(), sizes(0.4, 0.6, 3, 1));
    const classes = [Object.assign(new PcbNetClass(), { id: 0, ...sizes(9, 9, 9, 9) }), Object.assign(new PcbNetClass(), { id: 2, ...sizes(0.5, 2, 3, 1) })];
    takeMaker(rules, FAB);
    expect(sizesOf(netSizes(rules, classes, 2))).toEqual(sizes(0.5, 2, 3, 1));
    // Class 0 is the board itself, whatever a file says of it; a class that is gone is none.
    expect(sizesOf(netSizes(rules, classes, 0))).toEqual(sizes(0.4, 0.6, 3, 1));
    expect(sizesOf(netSizes(rules, classes, 7))).toEqual(sizes(0.4, 0.6, 3, 1));
  });

  it("are wishes: what the maker can't make is what they can, and the class itself stays (docs/mercator_pcb_capabilities_PRD.md C-D12)", () => {
    const rules = Object.assign(new PcbRules(), sizes(0.2, 0.25, 0.6, 0.3));
    const thin = Object.assign(new PcbNetClass(), { id: 1, ...sizes(0.1, 0.2, 0.5, 0.25) });
    takeMaker(rules, RIVETS);
    expect(sizesOf(netSizes(rules, [thin], 1))).toEqual(sizes(0.3, 0.4, 1.6, 0.6));
    expect(sizesOf(netSizes(rules, [thin], 0))).toEqual(sizes(0.3, 0.4, 1.6, 0.6));
    expect([sizesOf(thin), sizesOf(rules)]).toEqual([sizes(0.1, 0.2, 0.5, 0.25), sizes(0.2, 0.25, 0.6, 0.3)]);
  });
});
