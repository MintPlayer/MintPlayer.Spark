import { describe, expect, it } from 'vitest';
import type { IndexedPoint } from './point-index';
import { planPointImport, pointConflicts, type ImportedPoint, type NumberedDrawing } from './point-import';
import { nextNumber } from './point-numbers';

// What an import does with the numbers the drawing has already (docs/mercator_surveying_PRD.md D12).

const point = (number: string, x: number, more: Partial<ImportedPoint> = {}): ImportedPoint => ({ number, code: '', height: null, x, y: 0, ...more });

function drawingOf(held: readonly ImportedPoint[], more: Partial<NumberedDrawing> = {}): NumberedDrawing {
  const points = held.map(({ number, code, height, x, y }, i): IndexedPoint => ({ handle: (0x100 + i).toString(16), cell: 'a', owner: '1F', x, y, number, code, height, layer: '11' }));
  return {
    held: (number) => points.filter((one) => one.number === number),
    has: (number) => points.some((one) => one.number === number),
    next: (taken) => nextNumber(points.at(-1)?.number ?? '', taken),
    editable: () => true,
    tolerance: 0.005,
    ...more,
  };
}
const numbers = (points: readonly ImportedPoint[]): string => points.map((one) => `${one.number}@${one.x}`).join(' ');

describe('pointConflicts', () => {
  it('names the numbers that stand elsewhere in the drawing, and those the file gives twice', () => {
    const drawing = drawingOf([point('1', 10), point('2', 20), point('3', 30)]);
    expect(pointConflicts([point('1', 10.004), point('2', 25), point('7', 1), point('7', 2), point('8', 1), point('8', 1)], drawing)).toEqual({ drawn: ['2'], twice: ['7'], same: ['1'] });
  });

  it('takes another height as another place, and points without a number as no conflict', () => {
    const drawing = drawingOf([point('1', 10, { height: 5 }), point('', 1)]);
    expect(pointConflicts([point('1', 10, { height: 5.2 }), point('', 1), point('', 2)], drawing)).toEqual({ drawn: ['1'], twice: [], same: [] });
  });
});

describe('planPointImport', () => {
  const held = [point('1', 10, { code: 'gb' }), point('2', 20)];

  it('adds the points whose numbers are free, in the order of the file', () => {
    const plan = planPointImport([point('9', 1), point('7', 2)], 'renumber', drawingOf(held));
    expect(numbers(plan.add)).toBe('9@1 7@2');
    expect([plan.move, plan.renumbered, plan.same, plan.skipped]).toEqual([[], [], [], []]);
  });

  it('gives a point whose number is taken the next one that neither the drawing nor the file has', () => {
    const plan = planPointImport([point('2', 99), point('3', 1), point('4', 2), point('3', 5)], 'renumber', drawingOf(held));
    expect(numbers(plan.add)).toBe('5@99 3@1 4@2 6@5');
    expect(plan.renumbered).toEqual([['2', '5'], ['3', '6']]);
  });

  it('gives a point without a number one', () => {
    expect(numbers(planPointImport([point('', 1), point('3', 2)], 'skip', drawingOf(held)).add)).toBe('4@1 3@2');
  });

  it('leaves the point out when that is chosen, the first one in the file counting', () => {
    const plan = planPointImport([point('2', 99), point('3', 1), point('3', 2)], 'skip', drawingOf(held));
    expect(numbers(plan.add)).toBe('3@1');
    expect(plan.skipped).toEqual(['2', '3']);
  });

  it('moves the point of the drawing when that is chosen, the last one in the file counting', () => {
    const plan = planPointImport([point('2', 98), point('2', 99), point('3', 1), point('3', 2)], 'move', drawingOf(held));
    expect(plan.move.map(({ point: { number, handle }, to }) => [number, handle, to.x])).toEqual([['2', '101', 99]]);
    expect(numbers(plan.add)).toBe('3@2');
  });

  it("doesn't move a point on a layer that can't be edited, nor one of two with that number", () => {
    const locked = planPointImport([point('2', 99)], 'move', drawingOf(held, { editable: () => false }));
    expect([locked.move, locked.skipped]).toEqual([[], ['2']]);
    const double = planPointImport([point('2', 99)], 'move', drawingOf([...held, point('2', 30)]));
    expect([double.move, double.skipped]).toEqual([[], ['2']]);
  });

  it('adds nothing twice: a list that grew can be imported again, whatever the choice', () => {
    for (const choice of ['renumber', 'skip', 'move'] as const) {
      const plan = planPointImport([point('1', 10, { code: 'gb' }), point('2', 20.001), point('3', 30)], choice, drawingOf(held));
      expect(numbers(plan.add)).toBe('3@30');
      expect([plan.move, plan.same]).toEqual([[], ['1', '2']]);
    }
  });

  it('takes over a code that was corrected, at the same place, when the point may be moved', () => {
    const plan = planPointImport([point('1', 10, { code: 'gbs' })], 'move', drawingOf(held));
    expect(plan.move.map(({ to }) => to.code)).toEqual(['gbs']);
  });
});
