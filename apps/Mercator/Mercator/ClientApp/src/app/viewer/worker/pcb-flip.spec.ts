import { Insert, PcbRules, TextMirrorFlag, type Similarity } from '@mintplayer/mercator-cad';
import { makerOf, sizesOf } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrangeFacts } from './pcb-arrange';
import { pcbTrayChoice } from './pcb-board';
import { copiesOf } from './pcb-board-edits';
import type { BoardPadItem } from './pcb-board-items';
import { CHAIN, EAGLE_HEAD, EAGLE_TAIL, FOUR_PADS, LEADED, OpenDesign, withFourPads } from './pcb-design-test-kit';

// A part on the bottom of the board (docs/mercator_pcb_quality_PRD.md §4.4): turned over with every pad where a mirror puts it, its texts readable
// from below however it came there, and the side a part goes on of itself.

const [TOP, BOTTOM, THROUGH] = [1, 2, 3];
const turned = (degrees: number): Similarity => {
  const a = (degrees * Math.PI) / 180;
  return [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
};
const put = ([a, b, c, d, e, f]: Similarity, [x, y]: readonly [number, number]): [number, number] => [a * x + c * y + e, b * x + d * y + f];
const written = ([x, y]: readonly [number, number]): string => [x, y].map((value) => (Math.round(value * 1000) / 1000 + 0).toFixed(3)).join();

/** A pad by its corners, so that its place, its size and its turn all count; a round one by its centre and its size. */
interface Shown {
  readonly number: string;
  readonly layers: number;
  readonly corners: readonly (readonly [number, number])[];
  readonly round: number;
}
function shownOf({ number, layers, x, y, w, h, rotation, round }: BoardPadItem): Shown {
  const placed: Similarity = [...turned(rotation).slice(0, 4), x, y] as unknown as Similarity;
  const corners = round ? [[0, 0] as const] : ([[-w, -h], [w, -h], [w, h], [-w, h]] as const).map(([dx, dy]) => [dx / 2, dy / 2] as const);
  return { number, layers, corners: corners.map((corner) => put(placed, corner)), round: round ? w : 0 };
}
/** The same pads where `matrix` puts them, for comparing. */
const moved = (pads: readonly Shown[], matrix: Similarity = [1, 0, 0, 1, 0, 0]) => pads.map(({ corners, round, ...pad }) => ({ ...pad, round, corners: corners.map((corner) => written(put(matrix, corner))).sort() }));
/** The sides turned over: a pad of a lead is on both, and stays there. */
const over = (pads: readonly Shown[]): Shown[] => pads.map((pad) => ({ ...pad, layers: pad.layers === THROUGH ? THROUGH : pad.layers === TOP ? BOTTOM : TOP }));

async function padsOf(open: OpenDesign): Promise<Shown[]> {
  return (await open.read('')).pads.filter(({ designator }) => designator === 'R1').map(shownOf);
}

/** R1 alone on the board, with its four different pads, turned by so many degrees at (30, 20). The board's maker plates the hole of the fourth. */
async function placed(degrees: number, bottom = false): Promise<{ open: OpenDesign; handle: string }> {
  const open = new OpenDesign(withFourPads(CHAIN));
  const [part] = await open.ids('R1');
  const maker = { ...makerOf(new PcbRules()), id: 'pcbmakers/plates', name: 'Plates', platesHoles: true };
  await open.change({ op: 'maker', boards: [{ board: open.board('').id, maker }] });
  await open.change({ op: 'placeBoard', part, at: [30, 20], rotation: (degrees * Math.PI) / 180, bottom });
  return { open, handle: (await open.read('')).footprints[0].handle };
}

afterEach(() => vi.unstubAllGlobals());

describe('a part turned over', () => {
  it.each([0, 90, 30])('by FLIP has each pad where a mirror about its own upright axis puts it, at %i°; twice is as it was', async (degrees) => {
    const { open, handle } = await placed(degrees);
    const before = await padsOf(open);
    expect(before.map(({ number, layers }) => [number, layers])).toEqual([['1', TOP], ['2', TOP], ['3', TOP], ['4', THROUGH]]);
    await open.change({ op: 'flip', handles: [handle] }, '', [handle]);
    expect(moved(await padsOf(open))).toEqual(moved(over(before), [-1, 0, 0, 1, 60, 0]));
    expect((await open.read('')).footprints[0].part.bottom).toBe(true);
    await open.change({ op: 'flip', handles: [handle] }, '', [handle]);
    expect(moved(await padsOf(open))).toEqual(moved(before));
  });

  // A mirror about the upright axis and one about the level axis, which is the first with half a turn, each shifted.
  it.each<[degrees: number, matrix: Similarity]>([
    [0, [-1, 0, 0, 1, 75, 5]],
    [90, [-1, 0, 0, 1, 75, 5]],
    [0, [1, 0, 0, -1, 5, 45]],
    [90, [1, 0, 0, -1, 5, 45]],
    [30, [0, 1, 1, 0, 0, 0]],
  ])('by a move that mirrors has each pad where the move puts it, at %i° with %j', async (degrees, matrix) => {
    const { open, handle } = await placed(degrees);
    const before = await padsOf(open);
    await open.change({ op: 'moveParts', parts: [handle], matrix, tracks: [], lost: [] });
    expect(moved(await padsOf(open))).toEqual(moved(over(before), matrix));
  });

  it.each([0, 90])('is the same as one placed on the bottom, at %i°', async (degrees) => {
    const { open } = await placed(degrees, true);
    // The footprint as it is drawn, mirrored about its upright axis, then turned, then put at its place.
    const [a, b, c, d] = turned(degrees);
    const { number, x, y } = FOUR_PADS[0];
    const centre = put([-a, -b, c, d, 30, 20], [x, y]);
    const first = (await open.read('')).pads.find((pad) => pad.designator === 'R1' && pad.number === number)!;
    expect(written([first.x, first.y])).toBe(written(centre));
    const flipped = await placed(-degrees);
    await flipped.open.change({ op: 'flip', handles: [flipped.handle] }, '', [flipped.handle]);
    expect(moved(await padsOf(open))).toEqual(moved(await padsOf(flipped.open)));
  });

  it('comes in mirrored from an EAGLE board, a quarter turn too', async () => {
    const pads = FOUR_PADS.map(({ xml }) => xml).join('');
    const board = `${EAGLE_HEAD}<board><plain></plain><libraries><library name="rcl"><packages><package name="FOUR">${pads}</package></packages></library></libraries>
<elements><element name="R1" library="rcl" package="FOUR" value="" x="30" y="20" rot="MR90"/></elements><signals></signals></board>${EAGLE_TAIL}`;
    const read = await padsOf(new OpenDesign('', board));
    const { open } = await placed(90, true);
    expect(moved(read)).toEqual(moved(await padsOf(open)));
  });
});

describe('the name of a part on the bottom', () => {
  const half = Math.PI;
  /** Every way a part comes on the bottom, half round at (30, 20). */
  const ways: Readonly<Record<string, (open: OpenDesign) => Promise<unknown>>> = {
    'placed from the parts that wait': async (open) => open.change({ op: 'placeBoard', part: (await open.ids('R1'))[0], at: [30, 20], rotation: half, bottom: true }),
    'arranged there': async (open) => open.change({ op: 'arrange', place: [{ part: (await open.ids('R1'))[0], at: [30, 20], rotation: half, bottom: true }], move: [] }),
    'placed on the board first': (open) => open.change({ op: 'placeFirst', libraryId: '', component: open.design.components[0].id, at: [30, 20], rotation: half, bottom: true }),
    'turned over': async (open) => {
      await ways['placed on the top'](open);
      const [{ handle }] = (await open.read('')).footprints;
      await open.change({ op: 'flip', handles: [handle] }, '', [handle]);
    },
    'moved there': async (open) => {
      await ways['placed on the top'](open);
      const [{ handle }] = (await open.read('')).footprints;
      await open.change({ op: 'moveParts', parts: [handle], matrix: [-1, 0, 0, 1, 60, 0], tracks: [], lost: [] });
    },
    'turned over by Place all': async (open) => {
      await ways['placed on the top'](open);
      const [{ handle }] = (await open.read('')).footprints;
      await open.change({ op: 'arrange', place: [], move: [{ handle, matrix: [-1, 0, 0, 1, 60, 0] }] });
    },
    'placed on the top': async (open) => open.change({ op: 'placeBoard', part: (await open.ids('R1'))[0], at: [30, 20], rotation: half, bottom: false }),
  };

  it.each(Object.keys(ways).map((way) => [way, way !== 'placed on the top'] as const))('is upright and reads from its own side: %s', async (way, bottom) => {
    const open = new OpenDesign(CHAIN);
    await ways[way](open);
    const { footprints, cellOf } = await open.read('');
    expect(footprints.map(({ part, x, y }) => [part.bottom, x, y])).toEqual([[bottom, 30, 20]]);
    const [{ entity }] = await copiesOf(open.host, footprints.map(({ handle }) => ({ handle, cell: cellOf.get(handle) ?? null })));
    const name = (entity as Insert).attributes.find(({ tagName }) => tagName === 'DESIGNATOR')!;
    expect(name.value).toMatch(/^R\d$/);
    expect(Math.round(((((name.rotation * 180) / Math.PI) % 360) + 360) % 360)).toBe(0);
    expect(name.mirror & TextMirrorFlag.Backward).toBe(bottom ? TextMirrorFlag.Backward : 0);
    // Half round, what is drawn above the part is below it.
    expect(name.alignmentPoint.y).toBeLessThan(19);
  });
});

describe('the side a part goes on of itself', () => {
  const copper = (bottom: boolean | null) => ({ copper: bottom === null ? 2 : 1, copperBottom: bottom === true, thickness: 1.6, finish: '', weights: [] });
  async function withCopper(schematic: string, bottom: boolean | null): Promise<OpenDesign> {
    const open = new OpenDesign(schematic, '', false);
    await open.change({ op: 'stack', setup: copper(bottom) });
    return open;
  }
  const partsOf = async (open: OpenDesign, selected: readonly string[] = []) => (await arrangeFacts(open.host, open.document, open.design, open.board(''), selected)).parts;

  it.each([
    ['surface parts', CHAIN, null, false],
    ['surface parts', CHAIN, true, true],
    ['surface parts', CHAIN, false, false],
    ['parts with leads', LEADED, null, false],
    ['parts with leads', LEADED, true, false],
    ['parts with leads', LEADED, false, true],
  ])('is where their pads reach the copper: %s, with copper on the bottom alone: %s %s', async (_what, schematic, copperBottom, below) => {
    const open = await withCopper(schematic, copperBottom);
    const parts = await partsOf(open);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map(({ bottom }) => bottom === true)).toEqual(parts.map(() => below));
    // Seen from above, the first pad of a part on the bottom is on the other side of it.
    expect(parts.map(({ pads: [first] }) => first.x > 0)).toEqual(parts.map(() => below));
    expect((await pcbTrayChoice(open.host, open.board(''), null))?.bottom === true).toBe(below);
  });

  it('is the side it is on, for a part of the board, and what stands on the other side alone is told apart', async () => {
    const open = await withCopper(CHAIN, null);
    const [r1, r2, r3] = await open.ids('R1', 'R2', 'R3');
    await open.change({ op: 'arrange', place: [r1, r2, r3].map((part, at) => ({ part, at: [20 * (at + 1), 20] as const, rotation: 0, bottom: at === 1 })), move: [] });
    const handleOf = async (designator: string) => (await open.read('')).footprints.find(({ part }) => part.designator === designator)!.handle;
    const [below] = await partsOf(open, [await handleOf('R2')]);
    expect([below.bottom, below.through]).toEqual([true, false]);
    const { fixed } = await arrangeFacts(open.host, open.document, open.design, open.board(''), [await handleOf('R1')]);
    expect(fixed.map(({ side }) => side)).toEqual(['bottom', 'top']);
  });

  it('is turned by Place all for the parts that are on the board, each with its pads where the move puts them', async () => {
    const { open, handle } = await placed(90);
    const before = await padsOf(open);
    await open.change({ op: 'arrange', place: [], move: [{ handle, matrix: [-1, 0, 0, 1, 70, 3] }] });
    expect(moved(await padsOf(open))).toEqual(moved(over(before), [-1, 0, 0, 1, 70, 3]));
    await open.undo();
    expect(moved(await padsOf(open))).toEqual(moved(before));
  });
});
