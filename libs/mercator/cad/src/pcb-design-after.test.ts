import { describe, expect, it } from 'vitest';
import type { Operation } from './edits';
import { PcbBoard, PcbDesign, PcbImplementation } from './generated/pcb/pcb';
import { designAfter } from './pcb-design-after';
import { designCommandAsRecords, splitDesignHead } from './pcb-records';
import { recordValueOf, type RecordObject } from './records';

// docs/mercator_multi_board_PRD.md D42: what follows a command reads the design as that command leaves it.

const design = (): PcbDesign =>
  Object.assign(new PcbDesign(), {
    kind: 'Design',
    nextId: 4,
    boards: [1, 2].map((id) => Object.assign(new PcbBoard(), { id, name: `Board ${id}` })),
    implementations: [Object.assign(new PcbImplementation(), { id: 3, boards: [1, 2] })],
  });
const recordsOf = (of: PcbDesign) => splitDesignHead({ $t: 'CadDocument', header: { $t: 'CadHeader', pcb: recordValueOf(of) } } as RecordObject)!;
const keyOf = (of: PcbDesign, piece: object): string => [...recordsOf(of).pieces].find(([, record]) => JSON.stringify(record) === JSON.stringify(recordValueOf(piece)))![0];

describe('the design as a command leaves it', () => {
  it('is the open one when the command states it whole, or says nothing of it', () => {
    const open = design();
    expect(designAfter(open, [{ op: 'header', set: { pcb: recordValueOf(open) }, unset: [] }])).toBe(open);
    expect(designAfter(open, [])).toBe(open);
    expect(designAfter(open, [{ op: 'remove', handle: '1F' }])).toBe(open);
  });

  it('is without a board that the command takes away, and has the new records', () => {
    const open = design();
    const [, second] = open.boards;
    const without = Object.assign(new PcbImplementation(), { id: 3, boards: [1] });
    const operations: Operation[] = [
      { op: 'remove', handle: keyOf(open, second) },
      { op: 'put', handle: keyOf(open, open.implementations[0]), record: recordValueOf(without) as RecordObject },
    ];
    const now = designAfter(open, operations);
    expect(now.boards.map(({ id }) => id)).toEqual([1]);
    expect(now.implementations[0].boards).toEqual([1]);
    expect(now.implementations[0]).toBeInstanceOf(PcbImplementation);
    expect(open.boards).toHaveLength(2);
    expect(open.implementations[0].boards).toEqual([1, 2]);
  });

  it('is saved once when what follows states it whole after its records', () => {
    const open = design();
    const stored = recordsOf(open);
    const removed: Operation = { op: 'remove', handle: keyOf(open, open.boards[1]) };
    const now = designAfter(open, [removed]);
    const base = (stored.document['header'] as RecordObject)['pcb'] as RecordObject;
    const command = { name: 'X', operations: [removed, { op: 'header' as const, set: { pcb: recordValueOf(now) }, unset: [] }], inverses: [] };
    const { operations, inverses } = designCommandAsRecords(command, { base, pieces: stored.pieces });
    expect(operations).toEqual([removed]);
    expect(inverses).toEqual([{ op: 'put', handle: removed.handle, record: stored.pieces.get(removed.handle) }]);
  });
});
