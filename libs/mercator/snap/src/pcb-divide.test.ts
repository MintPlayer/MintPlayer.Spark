import { ON_NO_BOARD, PcbImplementation, PcbPartBoard, PcbSheetBoard } from '@mintplayer/mercator-cad';
import type { Circuit } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import { divideCopper, PartBoards, type DividedBoard } from './pcb-divide';

// The parts of a design over the boards of an implementation, and the copper when some leave (docs/mercator_multi_board_PRD.md D3, D8, D48).

const MAIN = 10;
const DISPLAY = 20;

describe('where a part is', () => {
  /** Parts 1 to 3 are one block and 4 and 5 another; 9 (a decoupling capacitor, say) goes with 4. */
  const blocks = [[1, 2, 3], [4, 5, 9]];
  const circuit = { follows: new Map([[9, 4]]), blockOf: (part: number) => blocks.find((block) => block.includes(part)) ?? [part] } as unknown as Circuit;
  const implementation = (boards: number[], own: Record<number, number> = {}, sheets: Record<string, number> = {}): PcbImplementation =>
    Object.assign(new PcbImplementation(), {
      id: 1,
      boards,
      parts: Object.entries(own).map(([part, board]) => Object.assign(new PcbPartBoard(), { part: Number(part), board })),
      sheets: Object.entries(sheets).map(([sheet, board]) => Object.assign(new PcbSheetBoard(), { sheet, board })),
    });
  const onSheets = (of: Record<number, string[]>): ReadonlyMap<number, ReadonlySet<string>> => new Map(Object.entries(of).map(([part, sheets]) => [Number(part), new Set(sheets)]));
  const where = (given: PcbImplementation, sheets: Record<number, string[]> = {}, stands: Record<number, number> = {}) => {
    const boards = new PartBoards(given, circuit, onSheets(sheets), new Map(Object.entries(stands).map(([part, board]) => [Number(part), board])));
    return (...parts: number[]) => parts.map((part) => boards.of(part));
  };

  it('is the only board there is, unless it was taken off it', () => {
    expect(where(implementation([MAIN]))(1, 4, 9)).toEqual([MAIN, MAIN, MAIN]);
    expect(where(implementation([MAIN], { 4: ON_NO_BOARD }))(1, 4, 9)).toEqual([MAIN, ON_NO_BOARD, ON_NO_BOARD]);
  });

  it('is where it stands, whatever was chosen, and the rest of its block goes there', () => {
    const at = where(implementation([MAIN, DISPLAY], { 2: MAIN }), {}, { 2: DISPLAY });
    expect(at(1, 2, 3)).toEqual([DISPLAY, DISPLAY, DISPLAY]);
    // Nobody chose for the other block.
    expect(at(4, 5, 9)).toEqual([null, null, null]);
  });

  it('is its block’s board as long as the block is on one', () => {
    expect(where(implementation([MAIN, DISPLAY], { 1: MAIN, 2: DISPLAY }))(1, 2, 3)).toEqual([MAIN, DISPLAY, null]);
    // What follows a part is no reason for the part to go anywhere, but goes where the part goes.
    expect(where(implementation([MAIN, DISPLAY], { 9: DISPLAY }))(4, 5, 9)).toEqual([null, null, DISPLAY]);
    expect(where(implementation([MAIN, DISPLAY], { 4: DISPLAY }))(5, 9)).toEqual([DISPLAY, DISPLAY]);
  });

  it('is its sheets’ board when all of its block’s sheets say the same', () => {
    const sheets = { Power: MAIN, Screen: DISPLAY };
    expect(where(implementation([MAIN, DISPLAY], {}, sheets), { 1: ['POWER'], 2: ['Power'], 3: ['Power'] })(1, 2)).toEqual([MAIN, MAIN]);
    expect(where(implementation([MAIN, DISPLAY], {}, sheets), { 1: ['Power'], 2: ['Screen'] })(1)).toEqual([null]);
    expect(where(implementation([MAIN, DISPLAY], {}, sheets), { 1: ['Power'], 2: ['Other'] })(1)).toEqual([null]);
    // A choice for one of the block comes before the sheets.
    expect(where(implementation([MAIN, DISPLAY], { 2: DISPLAY }, sheets), { 1: ['Power'], 2: ['Power'] })(1)).toEqual([DISPLAY]);
  });

  it('is no board that is gone', () => {
    expect(where(implementation([MAIN, DISPLAY], { 1: 999 }))(1)).toEqual([null]);
    expect(where(implementation([MAIN, DISPLAY], {}, { Power: 999 }), { 1: ['Power'], 2: ['Power'], 3: ['Power'] })(1)).toEqual([null]);
  });
});

describe('the copper when parts leave a board', () => {
  const pad = (handle: string, net: number, x: number, y: number) => ({ handle, net, x, y, w: 1, h: 1, round: false, polygon: [], layers: 1 });
  const track = (handle: string, net: number, points: number[], layer = 0) => ({ handle, net, layer, width: 0.25, points });
  const via = (handle: string, net: number, x: number, y: number) => ({ handle, net, x, y, diameter: 0.8, from: 0, to: 1 });
  const board = (over: Partial<DividedBoard>): DividedBoard => ({ pads: [], tracks: [], vias: [], zones: [], ...over });
  const every = () => true;
  const sorted = ({ along, gone }: ReturnType<typeof divideCopper>) => [[...along].sort().join(' '), [...gone].sort().join(' ')];

  // A row of four parts on one net: P at 0, Q at 10, R at 20 and S at 30, joined one to the next.
  const row = board({
    pads: [pad('P', 1, 0, 0), pad('Q', 1, 10, 0), pad('R', 1, 20, 0), pad('S', 1, 30, 0)],
    tracks: [track('pq', 1, [0, 0, 10, 0]), track('qr', 1, [10, 0, 20, 0]), track('rs', 1, [20, 0, 30, 0])],
  });

  it('goes along between the parts that go, stays between those that stay, and is gone in between', () => {
    expect(sorted(divideCopper(row, new Set(['R', 'S']), every))).toEqual(['rs', 'qr rs']);
    expect(sorted(divideCopper(row, new Set(['S']), every))).toEqual(['', 'rs']);
    expect(sorted(divideCopper(row, new Set(['P', 'Q', 'R', 'S']), every))).toEqual(['pq qr rs', 'pq qr rs']);
    expect(sorted(divideCopper(row, new Set(), every))).toEqual(['', '']);
  });

  it('is on both boards where both need the same run', () => {
    // P and S go: the run between them leads past Q and R, which keep their own piece of it.
    expect(sorted(divideCopper(row, new Set(['P', 'S']), every))).toEqual(['pq qr rs', 'pq rs']);
  });

  it('takes the vias between its tracks, and what leads nowhere goes with the part it is on', () => {
    const two = board({
      pads: [pad('P', 1, 0, 0), pad('Q', 1, 20, 0), pad('R', 1, 40, 0)],
      tracks: [track('a', 1, [0, 0, 10, 0]), track('b', 1, [10, 0, 20, 5], 1), track('stub', 1, [40, 0, 45, 5])],
      vias: [via('v', 1, 10, 0)],
    });
    // b ends on the other side, where Q has no pad: a, b and the via lead from P to nothing.
    expect(sorted(divideCopper(two, new Set(['R']), every))).toEqual(['', 'stub']);
    const through = { ...two, pads: two.pads.map((one) => (one.handle === 'Q' ? { ...one, y: 5, layers: 3 } : one)) };
    expect(sorted(divideCopper(through, new Set(['P', 'Q']), every))).toEqual(['a b v', 'a b v']);
    expect(sorted(divideCopper(through, new Set(['R']), every))).toEqual(['', 'stub']);
  });

  it('leaves a layer behind that the new board does not have', () => {
    const inner = board({ pads: [pad('P', 1, 0, 0), pad('Q', 1, 10, 0)].map((one) => ({ ...one, layers: 3 })), tracks: [track('top', 1, [0, 0, 10, 0]), track('inner', 1, [0, 0, 10, 0], 1)] });
    expect(sorted(divideCopper(inner, new Set(['P', 'Q']), (layer) => layer === 0))).toEqual(['top', 'inner top']);
  });

  it("takes a via in one of their own pads along, though no track leads to it", () => {
    const thermal = board({ pads: [pad('P', 1, 0, 0), pad('Q', 1, 50, 0)], vias: [via('inP', 1, 0.2, 0), via('inQ', 1, 50, 0), via('loose', 1, 20, 0)] });
    expect(sorted(divideCopper(thermal, new Set(['P']), every))).toEqual(['inP', 'inP']);
  });

  it('keeps a track to a pour for what stays, and takes none to it along', () => {
    const poured = board({
      pads: [pad('P', 1, 0, 0), pad('Q', 1, 50, 0)],
      tracks: [track('p', 1, [0, 0, 5, 0]), track('q', 1, [50, 0, 55, 0])],
      vias: [via('vp', 1, 5, 0), via('vq', 1, 55, 0)],
      zones: [{ net: 1, layer: 1, outline: [[-10, -10], [60, -10], [60, 10], [-10, 10]] }],
    });
    expect(sorted(divideCopper(poured, new Set(['P']), every))).toEqual(['', 'p vp']);
  });

  it('takes what leads to a pour along when the pours come too, and the vias that only join pours', () => {
    const outline: [number, number][] = [[-10, -10], [60, -10], [60, 10], [-10, 10]];
    const poured = board({
      pads: [pad('P', 1, 0, 0), pad('Q', 1, 50, 0)],
      tracks: [track('p', 1, [0, 0, 5, 0]), track('q', 1, [50, 0, 55, 0])],
      vias: [via('vp', 1, 5, 0), via('vq', 1, 55, 0), via('stitch', 1, 30, 5)],
      zones: [0, 1].map((layer) => ({ net: 1, layer, outline })),
    });
    // q is of a part that stays, and its via with it.
    expect([...divideCopper(poured, new Set(['P']), every, true).along].sort()).toEqual(['p', 'stitch', 'vp']);
    // A board without the second layer has no pour there, and no place for a via to it: they stay behind, and are counted.
    const first = divideCopper(poured, new Set(['P']), (layer) => layer === 0, true);
    expect([...first.along]).toEqual([]);
    expect([...first.missing].sort()).toEqual(['vp']);
  });

  it('leaves the other nets alone', () => {
    const nets = board({ pads: [...row.pads, pad('T', 2, 0, 5), pad('U', 2, 30, 5)], tracks: [...row.tracks, track('tu', 2, [0, 5, 30, 5])] });
    expect(divideCopper(nets, new Set(['R', 'S']), every).gone.has('tu')).toBe(false);
  });
});
