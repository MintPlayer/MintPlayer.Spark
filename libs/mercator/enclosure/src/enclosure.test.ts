import { BoardStand, CaseFastening, CaseModel, CaseOpening, CaseOutline, CaseSide, EnclosureCase } from '@mintplayer/mercator-cad';
import { meshBounds, meshDefects, transformPoint } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import type { CaseProblem } from './case';
import { enclosureSolid, lidForPrint, type EnclosureInput, type EnclosureSolid } from './enclosure';
import { circle } from './rings';
import { part, plate, rect, stands } from './testing';

// The case round the boards (docs/mercator_multi_board_PRD.md D20, D22, D24).

const settings = (change: Partial<EnclosureCase> = {}): EnclosureCase => Object.assign(new EnclosureCase(), change);
const solid = (change: Partial<EnclosureInput>): EnclosureSolid =>
  enclosureSolid({ settings: settings(), boards: [], stacks: [], shapes: [], lidShapes: [], floorShapes: [], ...change });
const closed = { open: 0, crowded: 0 };
const kinds = (problems: readonly CaseProblem[]): string[] => problems.map(({ kind, part: name }) => (name === undefined || name === '' ? kind : `${kind} ${name}`));
const here = [1, 0, 0, 1, 0, 0] as const;

/** A USB socket at the left edge, a chip, and a high capacitor. */
const usb = part('J1', rect(-1, 20, 6, 29), 1.65, 4.9);
const main = plate(80, 50, [usb, part('U1', rect(30, 20, 40, 30), 1.65, 3), part('C1', rect(50, 20, 58, 28), 1.65, 12)]);

describe('a case round a board', () => {
  const made = solid({ boards: [stands(1, main, here)] });

  it('is a closed box with a closed lid, as large as the board needs', () => {
    expect(meshDefects(made.case!)).toEqual(closed);
    expect(meshDefects(made.lid!)).toEqual(closed);
    expect(made.problems).toEqual([]);
    const { min, max } = meshBounds(made.case!)!;
    // Half a millimetre of air and two of wall; the two sides without a connector made room for the lid's screws.
    expect([min[0], max[0], min[2]]).toEqual([-2.5, 82.5, 0]);
    expect(max[1]).toBeGreaterThan(57);
    expect(min[1]).toBeCloseTo(50 - max[1], 3);
    // The board is 5.5 mm above the floor for its inserts, and a millimetre stays above the highest part.
    expect(made.made!.lidBottom).toBeCloseTo(2 + 5.5 + 12 + 1, 6);
  });

  it('has a post under each hole of the board, as high as the board, and one for each screw of the lid', () => {
    const posts = made.made!.posts;
    expect(posts.filter(({ board }) => board !== null).map(({ x, y, z1 }) => [x, y, z1])).toEqual([[4, 4, 7.5], [76, 4, 7.5], [76, 46, 7.5], [4, 46, 7.5]]);
    expect(posts.filter(({ board }) => board === null)).toHaveLength(4);
  });

  it('has an opening where the connector looks out, with a millimetre round it', () => {
    const [opening, ...others] = made.made!.openings;
    expect(others).toEqual([]);
    expect(opening).toMatchObject({ connector: 'J1', side: CaseSide.Left, found: true, width: 11, gap: -0.5 });
    expect(opening.height).toBeCloseTo(3.25 + 2, 6);
    expect(opening.z0).toBeCloseTo(7.5 + 1.65 - 1, 6);
  });

  it('is printed with the outside of the lid down', () => {
    const turned = lidForPrint(made.made!);
    expect(transformPoint(turned, [0, 0, made.made!.top])[2]).toBeCloseTo(0, 9);
    expect(transformPoint(turned, [0, 0, made.made!.lidBottom])[2]).toBeCloseTo(2, 9);
  });
});

describe('the numbers of a case', () => {
  const heightOf = (change: Partial<EnclosureCase>): number => solid({ settings: settings(change), boards: [stands(1, main, here)] }).made!.lidBottom;

  it('set the height, or leave it to the boards', () => {
    expect(heightOf({ height: 30 })).toBe(32);
    expect(heightOf({ fastening: CaseFastening.Screw })).toBeCloseTo(2 + 6.8 + 13, 6);
    expect(heightOf({ posts: false })).toBeCloseTo(2 + 0.5 + 13, 6);
  });

  it('can leave out the lid screws, and then the case is no wider than the boards', () => {
    const { case: body } = solid({ settings: settings({ lidScrews: 0 }), boards: [stands(1, main, here)] });
    expect(meshBounds(body!)!.max[1]).toBeCloseTo(52.5, 4);
  });

  it('put two lid screws in the middle of the ends', () => {
    const { made, problems } = solid({ settings: settings({ lidScrews: 2 }), boards: [stands(1, plate(80, 50), here)] });
    expect(problems).toEqual([]);
    expect(made!.posts.filter(({ board }) => board === null).map(({ y }) => Math.round(y * 1e3) / 1e3)).toEqual([25, 25]);
  });

  it('say when a board is too low for its inserts', () => {
    expect(kinds(solid({ boards: [stands(1, plate(80, 50), here, { height: 2 })] }).problems)).toEqual(['post-low']);
  });

  it('make an empty box of a drawn shape alone, and nothing without one', () => {
    expect(solid({}).made).toBeNull();
    const { case: body, shape } = solid({ settings: settings({ outline: CaseOutline.Outside }), shapes: [{ handle: 'A', ring: rect(0, 0, 60, 40) }] });
    expect(shape).toBe('A');
    expect(meshDefects(body!)).toEqual(closed);
  });
});

describe('an outline from the drawing', () => {
  const shapes = [
    { handle: 'A', ring: rect(-10, -10, 95, 65) },
    { handle: 'B', ring: rect(200, 200, 600, 600) },
    { handle: 'C', ring: circle(40, 25, 60) },
  ];
  const boards = [stands(1, plate(80, 50), here)];

  it('is the largest shape that holds the boards, or the one that was picked', () => {
    const own = solid({ settings: settings({ outline: CaseOutline.Outside }), boards, shapes });
    expect(own.shape).toBe('C');
    expect(solid({ settings: settings({ outline: CaseOutline.Outside, shape: 'A' }), boards, shapes }).shape).toBe('A');
    expect(meshDefects(own.case!)).toEqual(closed);
  });

  it.each([
    [CaseOutline.Outside, [-10, 95]],
    [CaseOutline.Inside, [-12, 97]],
    [CaseOutline.Edge, [-12.5, 97.5]],
  ] as const)('%i: the shape is the outside, the inside, or the edge of the board', (outline, [left, right]) => {
    const { min, max } = meshBounds(solid({ settings: settings({ outline, shape: 'A' }), boards, shapes }).case!)!;
    expect([min[0], max[0]].map((value) => Math.round(value * 1e3) / 1e3)).toEqual([left, right]);
  });

  it('says so when there is none, and makes a box round the boards', () => {
    const { problems, shape } = solid({ settings: settings({ outline: CaseOutline.Outside }), boards });
    expect([kinds(problems), shape]).toEqual([['shape'], null]);
  });

  it('that is too tight touches the board, and has no room for the screws', () => {
    const { problems } = solid({ settings: settings({ outline: CaseOutline.Outside }), boards, shapes: [{ handle: 'A', ring: rect(0, 0, 80, 50) }] });
    expect(kinds(problems)).toEqual(expect.arrayContaining(['lid-screw', 'touches-case']));
  });

  it('gets the holes that were drawn in the lid and in the floor', () => {
    const { lid, case: body } = solid({ boards, lidShapes: [rect(30, 20, 40, 30)], floorShapes: [circle(40, 25, 5)] });
    const plain = solid({ boards });
    expect(meshDefects(lid!)).toEqual(closed);
    expect(meshDefects(body!)).toEqual(closed);
    expect(lid!.indices.length).toBeGreaterThan(plain.lid!.indices.length);
    expect(body!.indices.length).toBeGreaterThan(plain.case!.indices.length);
  });
});

describe('openings', () => {
  const opening = (change: Partial<CaseOpening>): CaseOpening => Object.assign(new CaseOpening(), { design: 'drawings/a', board: 1, connector: 'J1' }, change);
  const withOpening = (change: Partial<CaseOpening>): EnclosureSolid => solid({ settings: settings({ openings: [opening(change)] }), boards: [stands(1, main, here)] });

  it('can be left out, made larger and moved', () => {
    expect(withOpening({ side: CaseSide.None }).made!.openings).toEqual([]);
    const [larger] = withOpening({ width: 20, height: 4, up: 1 }).made!.openings;
    expect(larger).toMatchObject({ width: 20, height: 4, side: CaseSide.Left });
    expect((larger.z0 + larger.z1) / 2).toBeCloseTo(7.5 + (1.65 + 4.9) / 2 + 1, 6);
  });

  it('can go to another wall, the lid or the floor, and say when the connector stays far behind it', () => {
    const right = withOpening({ side: CaseSide.Right });
    expect(right.made!.openings[0]).toMatchObject({ side: CaseSide.Right, found: false });
    expect(kinds(right.problems)).toEqual(['reach J1']);
    const lid = withOpening({ side: CaseSide.Lid });
    expect(lid.made!.openings[0]).toMatchObject({ side: CaseSide.Lid, z0: lid.made!.lidBottom });
    expect(meshDefects(lid.lid!)).toEqual(closed);
    expect(withOpening({ side: CaseSide.Floor }).made!.openings[0]).toMatchObject({ side: CaseSide.Floor, z0: 0, z1: 2 });
  });

  it('are none for a connector that stands further in, or that goes into another board', () => {
    const inner = part('J2', rect(30, 20, 40, 30), 1.65, 10);
    expect(solid({ boards: [stands(1, plate(80, 50, [inner]), here)] }).made!.openings).toEqual([]);
    expect(solid({ boards: [stands(1, plate(80, 50, [usb], ['J1']), here)] }).made!.openings).toEqual([]);
  });

  it('follow the edge of the board that a connector looks over, also when the board stands', () => {
    const on = (stand: BoardStand): CaseSide => solid({ boards: [stands(1, main, here, { stand })] }).made!.openings[0].side;
    expect([BoardStand.OnBottomEdge, BoardStand.OnTopEdge, BoardStand.OnRightEdge, BoardStand.OnLeftEdge].map(on)).toEqual([CaseSide.Left, CaseSide.Left, CaseSide.Lid, CaseSide.Floor]);
  });

  it('leave room in the case for a connector that does not come out, and for the leads of one that does', () => {
    const header = [part('J2', rect(30, 20, 40, 30), 1.65, 10), { ...part('J2', rect(34, 24, 35, 25), -1.5, 4), lead: true }];
    const socket = [usb, { ...part('J1', rect(2, 24, 3, 25), -1.5, 4), lead: true }];
    for (const parts of [header, socket]) {
      for (const stand of [BoardStand.Flat, BoardStand.OnBottomEdge, BoardStand.OnTopEdge]) {
        const { problems } = solid({ boards: [stands(1, plate(80, 50, parts), here, { stand })] });
        expect(kinds(problems).filter((kind) => kind.startsWith('touches'))).toEqual([]);
      }
    }
  });
});

describe('what is wrong', () => {
  it('names the part that touches the lid, and how deep', () => {
    const { problems } = solid({ settings: settings({ height: 15 }), boards: [stands(1, main, here)] });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: 'touches-lid', part: 'C1', board: { design: 'drawings/a', board: 1 } });
    expect(problems[0].amount).toBeCloseTo(7.5 + 12 - 17, 5);
  });

  it('names a post that stands under a part, and not the wall as well', () => {
    const { problems } = solid({ boards: [stands(1, plate(80, 50, [part('R1', rect(4, 6, 8, 8), -1, 0)]), here)] });
    expect(kinds(problems)).toEqual(['touches-post R1']);
  });

  it('finds two boards in each other once, with the deepest of their parts', () => {
    const [one, other] = [plate(80, 50, [part('U1', rect(70, 20, 78, 30), 1.6, 5)]), plate(60, 40)];
    const { problems } = solid({ boards: [stands(1, one, here), stands(2, other, [1, 0, 0, 1, 75, 0])] });
    expect(problems.filter(({ kind }) => kind === 'touches-board')).toEqual([expect.objectContaining({ board: { design: 'drawings/a', board: 1 }, other: { design: 'drawings/a', board: 2, part: '' } })]);
  });

  it('lets two plugs be in each other, and nothing else', () => {
    const socket = part('J2', rect(30, 20, 40, 30), 1.6, 10);
    const stacks = [{ design: 'drawings/a', boards: [{ board: 1, flipped: false, dx: 0, dy: 0, gap: 11 }, { board: 2, flipped: false, dx: 0, dy: 0, gap: 0 }] }];
    const pins = (name: string): CaseProblem[] => [
      ...solid({ stacks, boards: [stands(1, plate(80, 50, [socket], ['J2']), here), stands(2, plate(80, 50, [part(name, rect(30, 20, 40, 30), -6, 0)], ['J3']), null)] }).problems,
    ];
    expect(pins('J3')).toEqual([]);
    expect(kinds(pins('U9'))).toEqual(['touches-board J2']);
  });

  it('says the same depth of a bought case, however small its triangles are', () => {
    // A lid at 16.5 mm, 3 mm under the top of C1, as two triangles and as 5,000.
    const lidOf = (n: number) => {
      const at = (i: number, j: number): number => i * (n + 1) + j;
      const steps = Array.from({ length: n }, (_, i) => i);
      return {
        positions: Float32Array.from(Array.from({ length: (n + 1) ** 2 }, (_, k) => [-5 + (Math.floor(k / (n + 1)) * 90) / n, -5 + ((k % (n + 1)) * 60) / n, 16.5]).flat()),
        normals: new Float32Array(3 * (n + 1) ** 2),
        indices: Uint32Array.from(steps.flatMap((i) => steps.flatMap((j) => [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]))),
      };
    };
    const depths = [1, 50].map((n) => {
      const { problems } = solid({ settings: settings({ model: Object.assign(new CaseModel(), { floor: 7 }) }), boards: [stands(1, main, here)], bought: { case: lidOf(n), lid: null } });
      expect(kinds(problems)).toEqual(['touches-case C1']);
      return problems[0].amount!;
    });
    expect(depths[0]).toBeCloseTo(7.5 + 12 - 16.5, 5);
    expect(depths[1]).toBeCloseTo(depths[0], 5);
  });

  it('has nothing to say of a bought case but what its boards do to each other', () => {
    const bought = solid({ settings: settings({ model: Object.assign(new CaseModel(), { floor: 5 }) }), boards: [stands(1, main, here)] });
    expect([bought.made, bought.case, bought.problems]).toEqual([null, null, []]);
    expect(transformPoint(bought.boards[0].matrix, [0, 0, 0])[2]).toBe(5.5);
  });
});
