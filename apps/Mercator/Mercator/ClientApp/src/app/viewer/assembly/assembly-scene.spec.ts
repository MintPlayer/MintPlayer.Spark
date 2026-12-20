import { box, mat4Multiply, mat4RotateX, mat4Translate } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import { caseRound } from './assembly-scene';
import type { AssembledBoard, AssembledCase, AssembledUnit, Assembly } from './assembly.protocol';

// The case round one board, for that board's own 3D window (docs/mercator_multi_board_PRD.md D23).

/** A board that lies upside down in its case: 10 to the right, 20 to the back, 30 up. */
const turned = mat4Multiply(mat4Translate(10, 20, 30), mat4RotateX(Math.PI));
const boardOf = (designKey: string, board: number, matrix = turned): AssembledBoard => ({ designKey, board, matrix: [...matrix] }) as unknown as AssembledBoard;
const enclosureOf = (over: Partial<AssembledCase> = {}): AssembledCase => ({ case: box([0, 0, 0], [100, 60, 25]), lid: box([0, 0, 25], [100, 60, 27]), ...over }) as unknown as AssembledCase;
const assemblyOf = (...units: Partial<AssembledUnit>[]): Assembly => ({ units: units.map((unit) => ({ key: 'u', name: 'U', box: [0, 0, 1, 1], enclosure: null, boards: [], problems: [], ...unit })), cables: [], looks: new Map() });

describe('caseRound', () => {
  it('has the case and its lid where they are for the board', () => {
    const found = caseRound(assemblyOf({ boards: [boardOf('amp', 2)] }, { enclosure: enclosureOf(), boards: [boardOf('psu', 2), boardOf('amp', 1)] }), 'amp', 1);
    expect(found.stands).toBe(true);
    expect(found.case!.children.map(({ name, color }) => [name, color[3] < 1])).toEqual([['case', true], ['lid', true]]);
    // Back from where the board lies, and turned over.
    const { min, max } = found.case!.worldBounds()!;
    [-10, -40, 3].forEach((value, axis) => expect(min[axis]).toBeCloseTo(value));
    [90, 20, 30].forEach((value, axis) => expect(max[axis]).toBeCloseTo(value));
  });

  it('takes the enclosure that has a case, and says when there is none', () => {
    const empty = { enclosure: enclosureOf({ case: null, lid: null }), boards: [boardOf('amp', 1)] };
    const open = { enclosure: enclosureOf({ lid: null }), boards: [boardOf('amp', 1)] };
    expect(caseRound(assemblyOf(empty, open), 'amp', 1).case!.children).toHaveLength(1);
    expect(caseRound(assemblyOf(empty), 'amp', 1)).toEqual({ stands: true, case: null });
    expect(caseRound(assemblyOf(open), 'amp', 2)).toEqual({ stands: false, case: null });
    expect(caseRound(assemblyOf({ boards: [boardOf('amp', 1)] }), 'amp', 1)).toEqual({ stands: false, case: null });
  });
});
