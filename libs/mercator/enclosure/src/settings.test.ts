import { BoardStand, CaseModel, CaseSide, EnclosureCase } from '@mintplayer/mercator-cad';
import { box, mat4Identity, mat4Translate, meshBounds } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import { bodiesOf, boughtCase, modelPlacement } from './bought';
import { caseOf, settingOfBoard, settingOfOpening, withBoard, withOpening } from './settings';

// What the user sets of a case (docs/mercator_multi_board_PRD.md D20-D22), and a case that was bought (D47).

const main = { design: 'drawings/a', board: 1, copy: null };
const front = { design: 'drawings/a', board: 2, copy: null };
const j1 = { ...main, connector: 'J1' };

describe('the numbers of a case', () => {
  // D33: four equal boards, each on its own side of the case.
  it('say something of each copy of a board', () => {
    const [left, right] = ['2A', '2B'].map((copy) => ({ ...main, copy }));
    const both = withBoard(withBoard(new EnclosureCase(), left, { stand: BoardStand.OnLeftEdge }), right, { stand: BoardStand.OnRightEdge });
    expect([left, right, main].map((name) => settingOfBoard(both, name).stand)).toEqual([BoardStand.OnLeftEdge, BoardStand.OnRightEdge, BoardStand.Flat]);
    expect(withBoard(both, left, { stand: BoardStand.Flat }).boards.map(({ copy }) => copy)).toEqual(['2B']);
  });

  it('say something of a board only while it differs from what it would be', () => {
    const before = new EnclosureCase();
    const raised = withBoard(withBoard(before, main, { height: 8 }), front, { stand: BoardStand.OnTopEdge });
    expect(before.boards).toEqual([]);
    expect(raised.boards.map(({ board, height, stand }) => [board, height, stand])).toEqual([[1, 8, BoardStand.Flat], [2, 0, BoardStand.OnTopEdge]]);
    expect(settingOfBoard(raised, main).height).toBe(8);
    expect(withBoard(raised, main, { apart: true }).boards.find(({ board }) => board === 1)).toMatchObject({ height: 8, apart: true });
    expect(withBoard(raised, main, { height: 0 }).boards.map(({ board }) => board)).toEqual([2]);
    expect(settingOfBoard(before, front)).toMatchObject({ design: 'drawings/a', board: 2, height: 0, stand: BoardStand.Flat, apart: false });
  });

  it('do the same of an opening, by its connector', () => {
    const wide = withOpening(new EnclosureCase(), j1, { width: 12 });
    expect(wide.openings).toHaveLength(1);
    expect(settingOfOpening(wide, { ...main, connector: 'J2' })).toMatchObject({ connector: 'J2', width: 0, side: CaseSide.Auto });
    const none = withOpening(wide, j1, { side: CaseSide.None });
    expect(none.openings).toMatchObject([{ width: 12, side: CaseSide.None }]);
    expect(withOpening(withOpening(none, j1, { width: 0 }), j1, { side: CaseSide.Auto }).openings).toEqual([]);
  });

  it('are the stored classes again after they came from a worker', () => {
    const sent = JSON.parse(JSON.stringify(Object.assign(withBoard(withOpening(new EnclosureCase(), j1, { up: 2 }), main, { height: 3 }), { model: Object.assign(new CaseModel(), { file: 'case.step' }) }))) as EnclosureCase;
    const back = caseOf(sent);
    expect([back instanceof EnclosureCase, back.model instanceof CaseModel, back.model!.file, back.boards[0].height, back.openings[0].up]).toEqual([true, true, 'case.step', 3, 2]);
    expect(caseOf(new EnclosureCase()).model).toBeNull();
  });
});

describe('a bought case', () => {
  const body = (name: string, z: number) => ({ name, mesh: box([0, 0, 0], [10, 20, 2]), matrix: z === 0 ? mat4Identity() : mat4Translate(0, 0, z) });
  const file = { nodes: [body('Bottom', 0), body('Top', 30), body('Screw', 30), body('Screw', 30), body('', 0)] } as unknown as Parameters<typeof boughtCase>[1];
  const model = (change: Partial<CaseModel>): CaseModel => Object.assign(new CaseModel(), change);

  it('is one body until the user says which is the lid', () => {
    expect(bodiesOf(file)).toEqual(['Bottom', 'Top', 'Screw']);
    const whole = boughtCase(model({}), file);
    expect([whole.lid, meshBounds(whole.case!)!.max]).toEqual([null, [10, 20, 32]]);
    const { case: rest, lid } = boughtCase(model({ lid: 'Top' }), file);
    expect([meshBounds(lid!)!.min[2], meshBounds(rest!)!.min[2]]).toEqual([30, 0]);
  });

  it('is turned, sized and put where the user says, in that order', () => {
    const { min, max } = meshBounds(boughtCase(model({ lid: 'Top', scale: 2, rotateX: 90, x: 100, z: 5 }), file).lid!)!;
    const rounded = [...min, ...max].map((value) => Math.round(value * 1000) / 1000 + 0);
    // Upright on its long side: what was up looks at the front, and its 20 mm, made 40, go up.
    expect(rounded).toEqual([100, -64, 5, 120, -60, 45]);
    // A scale of nothing is none.
    expect([...modelPlacement(model({ scale: 0 }))]).toEqual([...mat4Identity()]);
  });
});
