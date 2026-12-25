import { lookAt, mat4Identity, transformPoint, vec3Length, vec3Sub, type Cut, type SceneNode, type Vec3 } from '@mintplayer/mercator-view3d';
import { beforeEach, describe, expect, it } from 'vitest';
import { cutMark } from './cut-marks';
import { cutOf, inMeasure, inScene, keptCut, MILLIMETRES, NO_CUTS, rememberCuts, rememberedCuts, SceneCuts, unitName } from './scene-cuts';

// The cuts of a 3D window (docs/mercator_3d_views_PRD.md D34): which there are, how they are kept, and how they read.

const LEVEL: Cut = { kind: 'plane', at: [1, 2, 40_000], normal: [0, 0, 1] };
const SLICE: Cut = { kind: 'slice', at: [1, 2, 3], normal: [1, 0, 0], thickness: 5 };
const BLOCK: Cut = { kind: 'box', center: [1, 2, 3], size: [10, 20, 30], turn: 0.5 };

describe('SceneCuts', () => {
  let cuts: SceneCuts;
  beforeEach(() => (cuts = new SceneCuts()));

  it('has the last one that came in hand, and changes and removes that one', () => {
    cuts.waiting.set(true);
    cuts.add(LEVEL);
    cuts.add(SLICE);
    expect([cuts.waiting(), cuts.chosen(), cuts.cut()]).toEqual([false, 1, SLICE]);
    cuts.choose(0);
    cuts.change({ ...LEVEL, at: [0, 0, 5] });
    expect(cuts.all()).toEqual([{ ...LEVEL, at: [0, 0, 5] }, SLICE]);
    cuts.remove();
    expect([cuts.all(), cuts.cut()]).toEqual([[SLICE], SLICE]);
    cuts.remove();
    expect([cuts.all(), cuts.chosen(), cuts.cut()]).toEqual([[], -1, null]);
  });

  it('puts one down when it is chosen again', () => {
    cuts.add(LEVEL);
    cuts.choose(0);
    expect([cuts.cut(), cuts.active()]).toEqual([null, [LEVEL]]);
    cuts.choose(0);
    expect(cuts.cut()).toBe(LEVEL);
  });

  it('can be off for a moment, until one is chosen or comes', () => {
    cuts.add(LEVEL);
    cuts.off.set(true);
    expect([cuts.active(), cuts.all()]).toEqual([[], [LEVEL]]);
    cuts.add(SLICE);
    expect(cuts.active()).toHaveLength(2);
  });

  it('keeps the one in hand, and what is off, when the camera that is shown is changed', () => {
    cuts.show([LEVEL, SLICE]);
    cuts.choose(1);
    const all = cuts.all();
    // Another name: the camera comes back from the store with cuts that are equal.
    cuts.follow([{ ...LEVEL }, { ...SLICE }]);
    expect([cuts.all() === all, cuts.chosen()]).toEqual([true, 1]);
    cuts.follow([LEVEL, { ...SLICE, thickness: 8 }]);
    expect(cuts.cut()).toMatchObject({ thickness: 8 });
    cuts.off.set(true);
    cuts.follow([LEVEL]);
    expect([cuts.off(), cuts.chosen(), cuts.active()]).toEqual([true, -1, []]);
    // Another camera brings its own, and shows them.
    cuts.show([SLICE]);
    expect([cuts.off(), cuts.active()]).toEqual([false, [SLICE]]);
    cuts.show([LEVEL], true);
    expect([cuts.off(), cuts.all()]).toEqual([true, [LEVEL]]);
  });

  it('goes along with the section that a cut is, and is a loose cut when that is gone', () => {
    const section = { id: 's1', name: 'A', board: null, drawing: false, cut: keptCut(LEVEL) };
    cuts.add(SLICE);
    cuts.add(LEVEL, 's1');
    expect([cuts.section(), cuts.sections()]).toEqual(['s1', [null, 's1']]);
    const all = cuts.all();
    // As the server answers it: with every field.
    cuts.settle([{ ...section, cut: { ...section.cut, thickness: null, size: null, turn: null } }]);
    expect(cuts.all()).toBe(all);
    cuts.settle([{ ...section, cut: { ...section.cut, at: { x: 0, y: 0, z: 77 } } }]);
    expect([cuts.cut(), cuts.chosen()]).toEqual([{ ...LEVEL, at: [0, 0, 77] }, 1]);
    cuts.settle([]);
    expect([cuts.sections(), cuts.all().length]).toEqual([[null, null], 2]);
    cuts.link('s2');
    cuts.choose(0);
    cuts.leave('s2');
    expect([cuts.all(), cuts.chosen()]).toEqual([[SLICE], 0]);
  });

  it('takes no more than a picture can be cut by', () => {
    cuts.add(BLOCK);
    cuts.add(BLOCK);
    expect([cuts.room('plane'), cuts.room('box')]).toEqual([false, false]);
    cuts.add(LEVEL);
    expect(cuts.all()).toEqual([BLOCK, BLOCK]);
  });
});

describe('a cut that is kept', () => {
  beforeEach(() => localStorage.clear());

  it('comes back as it was', () => {
    for (const cut of [LEVEL, SLICE, BLOCK]) expect(cutOf(JSON.parse(JSON.stringify(keptCut(cut))))).toEqual(cut);
  });

  it('is remembered for its own window, and forgotten with the last one', () => {
    const [first, second] = [{ cuts: [LEVEL, SLICE], off: true }, { cuts: [BLOCK], off: false }];
    rememberCuts('board/a/1', first);
    rememberCuts('board/a/2', second);
    expect([rememberedCuts('board/a/1'), rememberedCuts('board/a/2'), rememberedCuts('board/a/3')]).toEqual([first, second, NO_CUTS]);
    rememberCuts('board/a/3', { ...first, sections: [null, 's1'] });
    expect(rememberedCuts('board/a/3')).toEqual({ ...first, sections: [null, 's1'] });
    rememberCuts('board/a/1', NO_CUTS);
    expect([rememberedCuts('board/a/1'), rememberedCuts('board/a/2')]).toEqual([NO_CUTS, second]);
  });

  it('is remembered for the last windows only', () => {
    for (let i = 0; i < 40; i++) rememberCuts(`drawing/${i}`, { cuts: [LEVEL], off: false });
    expect([rememberedCuts('drawing/5').cuts, rememberedCuts('drawing/39').cuts]).toEqual([[], [LEVEL]]);
  });

  it('leaves the scene whole when it can not be read', () => {
    const [[key]] = Object.entries(localStorage).length === 0 ? (rememberCuts('a', { cuts: [LEVEL], off: false }), Object.entries(localStorage)) : Object.entries(localStorage);
    for (const kept of ['nonsense', '{}', '[["a", [{ "kind": "cone" }]]]', '[["a", [{ "kind": "plane", "at": { "x": 1, "y": 2, "z": null } }]]]', '[null]']) {
      localStorage.setItem(key, kept);
      expect(rememberedCuts('a'), kept).toEqual(NO_CUTS);
    }
  });
});

describe('how a cut reads', () => {
  it('is in the units of the window, from its own 0, and back', () => {
    const metres = { unit: 1000, origin: [150_000, 170_000, 12] as Vec3 };
    expect(inMeasure(LEVEL, metres)).toMatchObject({ at: [150_000.001, 170_000.002, 52] });
    expect(inMeasure(BLOCK, metres)).toMatchObject({ size: [0.01, 0.02, 0.03], turn: 0.5 });
    for (const cut of [LEVEL, SLICE, BLOCK]) {
      expect(inMeasure(cut, MILLIMETRES)).toEqual(cut);
      const back = keptCut(inScene(inMeasure(cut, metres), metres));
      for (const axis of ['x', 'y', 'z'] as const) expect(back.at[axis]).toBeCloseTo(keptCut(cut).at[axis], 5);
    }
    expect([unitName(metres), unitName(MILLIMETRES), unitName({ ...metres, unit: 7 })]).toEqual(['m', 'mm', '']);
  });
});

describe('the chosen cut in the picture', () => {
  const look = lookAt([0, -100, 0], [0, 0, 0], [0, 0, 1], { kind: 'parallel', halfHeight: 50 });
  const shown = { min: [-10, -10, -10] as Vec3, max: [10, 10, 10] as Vec3 };
  const halfOf = (handle: SceneNode): number => vec3Length(vec3Sub(transformPoint(handle.matrix, [1, 0, 0]), transformPoint(handle.matrix, [0, 0, 0])));

  it('has a block for each way that it can be moved, of one size on the screen', () => {
    for (const [cut, blocks] of [[LEVEL, 1], [SLICE, 2], [BLOCK, 6]] as const) {
      const mark = cutMark(cut, shown);
      mark.sized(look, 100, 7);
      expect(mark.grips.size).toBe(blocks);
      for (const handle of mark.grips.keys()) expect(halfOf(handle)).toBeCloseTo(7);
    }
  });

  it('keeps the block of a thin slice\'s side clear of the one in its middle', () => {
    // One that isn't in hand has nothing to take hold of.
    expect(cutMark(SLICE, shown, { grips: false }).grips.size).toBe(0);
    const mark = cutMark({ ...SLICE, thickness: 0.01 }, shown);
    mark.sized(look, 100, 7);
    const [middle, side] = [...mark.grips.keys()].map((handle) => transformPoint(handle.matrix, [0, 0, 0]));
    expect(vec3Length(vec3Sub(side, middle))).toBeGreaterThan(2 * 7);
    expect(mark.node.matrix).not.toEqual(mat4Identity());
  });
});
